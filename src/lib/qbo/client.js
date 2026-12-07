import "server-only";
import {
  QBO_CORE_ENTITY_TYPES,
  QBO_CREATE_ENTITY_TYPES,
  QBO_CDC_ENTITY_TYPES,
  QBO_DASHBOARD_REPORT_TYPES,
  QBO_LIST_ENTITY_TYPES,
  QBO_REPORT_TYPES,
  QBO_SEND_ENTITY_TYPES,
  QBO_SIMPLIFIED_DELETE_ENTITY_TYPES,
  QBO_VOID_ENTITY_TYPES,
  qboApiUrl,
} from "@/lib/qbo/constants";
import { createQboRequestError, qboErrorMetadata } from "@/lib/qbo/errors";
import { summarizeQboReportPayload } from "@/lib/qbo/normalizers";
import { refreshQboTokens } from "@/lib/qbo/oauth";
import {
  acquireQboTokenRefreshLease,
  finishQboSyncRun,
  getQboApprovalAction,
  getLatestQboConnection,
  getQboRawEntity,
  getQboReceiptEvidence,
  markQboReceiptUploadedToQuickBooks,
  recordQboReportSnapshot,
  recordQboAuditEvent,
  releaseQboTokenRefreshLease,
  updateQboApprovalExecution,
  updateQboConnectionTokens,
  upsertQboEntityMirror,
} from "@/lib/qbo/store";

// Keep each provider response and serverless invocation bounded. Large, full-payload
// QBO pages multiply provider transfer, database writes, and database egress.
const DEFAULT_PAGE_SIZE = 1000;
const MAX_IMPORT_PAGES = 50;
const MAX_QBO_RECEIPT_BYTES = 15 * 1024 * 1024;
const QBO_CONFIGURATION_ENTITY_TYPES = ["CompanyInfo", "Preferences"];
const QBO_ACTIVE_LIST_ENTITY_TYPES = new Set([
  "Account",
  "Class",
  "Customer",
  "Department",
  "Employee",
  "Item",
  "PaymentMethod",
  "Term",
  "Vendor",
]);
const qboTokenRefreshPromises = new Map();

function waitForQboRefresh(delayMs = 150) {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function expiresSoon(value) {
  if (!value) return true;
  const expiresAt = new Date(value).getTime();
  if (Number.isNaN(expiresAt)) return true;
  return expiresAt - Date.now() < 5 * 60 * 1000;
}

function cleanEntityTypes(entityTypes, fallback) {
  const allowed = new Set(fallback);
  const requested = Array.isArray(entityTypes) ? entityTypes.map(String) : [];
  const clean = requested.filter((entityType) => allowed.has(entityType));
  return requested.length ? clean : fallback;
}

function importOrder(entityTypes) {
  const requested = [...entityTypes];
  return [
    ...QBO_CONFIGURATION_ENTITY_TYPES.filter((entityType) => requested.includes(entityType)),
    ...requested.filter((entityType) => !QBO_CONFIGURATION_ENTITY_TYPES.includes(entityType) && entityType !== "Attachable"),
    // Reconcile attachment references after their transactions are mirrored.
    ...requested.filter((entityType) => entityType === "Attachable"),
  ];
}

function cleanReportTypes(reportTypes, fallback = QBO_DASHBOARD_REPORT_TYPES) {
  const requested = Array.isArray(reportTypes) ? reportTypes.map(String) : [];
  const clean = requested.filter((reportName) => QBO_REPORT_TYPES.includes(reportName));
  return clean.length ? clean : fallback;
}

function cleanAccountingMethod(value) {
  const normalized = String(value || "Accrual").trim();
  return normalized.toLowerCase() === "cash" ? "Cash" : "Accrual";
}

function objectPayload(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function executionFailurePayload(error, fallbackMessage) {
  return {
    executionFailedAt: new Date().toISOString(),
    ...qboErrorMetadata(error, fallbackMessage),
  };
}

function qboEntityEndpoint(entityType) {
  return String(entityType || "").trim().toLowerCase();
}

function qboMutationRequestId(action, operation) {
  const approvalId = String(action?.id || "unknown").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24) || "unknown";
  const cleanOperation = String(operation || action?.actionType || "write")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 16) || "write";
  return `rebuildit-${cleanOperation}-${approvalId}`;
}

function cleanEmail(value) {
  const normalized = String(value || "").trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ? normalized.slice(0, 320) : "";
}

function approvedSendRecipient(action, raw) {
  const request = action?.requestPayload || {};
  const payload = raw?.payload || {};
  const email = cleanEmail(
    request.sendTo ||
    request.emailTo ||
    request.to ||
    payload.BillEmail?.Address ||
    payload.BillEmail?.address,
  );
  if (!email) {
    const error = new Error("Approved QuickBooks send action is missing a valid recipient email.");
    error.code = "QBO_APPROVAL_MISSING_SEND_TO";
    throw error;
  }
  return email;
}

async function mirroredEntityForAction(action) {
  if (!action?.realmId || !action?.entityType || !action?.qboId) {
    const error = new Error("Approved QuickBooks action is missing target metadata.");
    error.code = "QBO_APPROVAL_TARGET_MISSING";
    throw error;
  }
  const raw = await getQboRawEntity({
    realmId: action.realmId,
    entityType: action.entityType,
    qboId: action.qboId,
  });
  if (!raw) {
    const error = new Error("Mirrored QuickBooks entity was not found for approved action.");
    error.code = "QBO_RAW_ENTITY_NOT_FOUND";
    throw error;
  }
  return raw;
}

function approvedSyncToken(action, raw, proposed = {}) {
  const request = action?.requestPayload || {};
  const token = String(request.syncToken || request.before?.SyncToken || proposed.SyncToken || raw?.syncToken || "").trim();
  if (!token) {
    const error = new Error("Approved QuickBooks action is missing a SyncToken.");
    error.code = "QBO_APPROVAL_MISSING_SYNC_TOKEN";
    throw error;
  }
  if (raw?.syncToken && String(raw.syncToken) !== token) {
    const error = new Error("Mirrored QuickBooks entity changed after this action was approved.");
    error.code = "QBO_APPROVAL_STALE_SYNC_TOKEN";
    throw error;
  }
  return token;
}

export async function refreshAuthorizedQboConnection({ actorUserId = null, force = false } = {}) {
  const connection = await getLatestQboConnection({ includeDecryptedTokens: true });
  if (!connection || connection.status !== "connected" || !connection.refreshToken) {
    throw new Error("QuickBooks is not connected.");
  }

  if (!force && connection.accessToken && !expiresSoon(connection.accessTokenExpiresAt)) return connection;

  // Intuit rotates refresh tokens. Share an in-flight refresh across requests so
  // simultaneous syncs/viewers cannot try to spend the same token twice.
  const existingRefresh = qboTokenRefreshPromises.get(connection.id);
  if (existingRefresh) return existingRefresh;

  const refreshPromise = (async () => {
    // The connection may have been refreshed between the first read and this turn.
    const current = await getLatestQboConnection({ includeDecryptedTokens: true });
    if (!current || current.id !== connection.id || current.status !== "connected" || !current.refreshToken) {
      throw new Error("QuickBooks is not connected.");
    }
    if (current.refreshToken !== connection.refreshToken || (!force && current.accessToken && !expiresSoon(current.accessTokenExpiresAt))) {
      return current;
    }

    const leaseId = await acquireQboTokenRefreshLease({ connectionId: current.id });
    if (!leaseId) {
      // Another server instance owns the rotating token. Wait for its persisted
      // result instead of sending the same refresh token to Intuit again.
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await waitForQboRefresh();
        const shared = await getLatestQboConnection({ includeDecryptedTokens: true });
        if (shared?.refreshToken && shared.refreshToken !== current.refreshToken) return shared;
        if (shared?.accessToken && !expiresSoon(shared.accessTokenExpiresAt)) return shared;
      }
      throw new Error("QuickBooks token refresh is still in progress. Please retry shortly.");
    }

    try {
      // Re-read after winning the database lease: the prior owner might have
      // completed just before this request acquired an expired lease.
      const leased = await getLatestQboConnection({ includeDecryptedTokens: true });
      if (leased.refreshToken !== current.refreshToken || (!force && leased.accessToken && !expiresSoon(leased.accessTokenExpiresAt))) {
        return leased;
      }
      const tokenResponse = await refreshQboTokens({ refreshToken: leased.refreshToken });
      await updateQboConnectionTokens({
        connectionId: leased.id,
        tokenResponse,
        actorUserId,
      });
      return getLatestQboConnection({ includeDecryptedTokens: true });
    } finally {
      await releaseQboTokenRefreshLease({ connectionId: current.id, leaseId }).catch(() => null);
    }
  })();

  qboTokenRefreshPromises.set(connection.id, refreshPromise);
  try {
    return await refreshPromise;
  } finally {
    if (qboTokenRefreshPromises.get(connection.id) === refreshPromise) {
      qboTokenRefreshPromises.delete(connection.id);
    }
  }
}

async function getAuthorizedConnection({ actorUserId = null, expectedRealmId = null } = {}) {
  const connection = await refreshAuthorizedQboConnection({ actorUserId });
  if (expectedRealmId && String(connection.realmId) !== String(expectedRealmId)) {
    const error = new Error("QuickBooks company changed after this action was prepared.");
    error.code = "QBO_APPROVAL_REALM_CHANGED";
    throw error;
  }
  return connection;
}

export async function qboFetchJson(connection, { path, params = {}, method = "GET", body = null } = {}) {
  const url = qboApiUrl({
    environment: connection.environment,
    realmId: connection.realmId,
    path,
    params,
  });
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : null,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const fault = payload?.Fault?.Error?.[0];
    throw createQboRequestError({
      message: fault?.Detail || fault?.Message || payload?.error_description || "QuickBooks API request failed.",
      response,
      payload,
      endpoint: path,
      operation: method,
      code: "QBO_API_REQUEST_FAILED",
    });
  }
  return payload;
}

export async function qboQueryEntities(connection, entityType, { pageSize = DEFAULT_PAGE_SIZE, maxPages = 20 } = {}) {
  if (entityType === "CompanyInfo") {
    const payload = await qboFetchJson(connection, {
      path: `companyinfo/${encodeURIComponent(connection.realmId)}`,
    });
    return payload?.CompanyInfo ? [payload.CompanyInfo] : [];
  }
  if (entityType === "Preferences") {
    const payload = await qboFetchJson(connection, { path: "preferences" });
    return payload?.Preferences ? [payload.Preferences] : [];
  }

  const rows = [];
  let startPosition = 1;
  let pagesFetched = 0;
  let lastBatchSize = 0;
  const boundedPageSize = Math.max(1, Math.min(DEFAULT_PAGE_SIZE, Number(pageSize) || DEFAULT_PAGE_SIZE));
  const boundedMaxPages = Math.max(1, Math.min(MAX_IMPORT_PAGES, Number(maxPages) || 1));
  const activeFilter = QBO_ACTIVE_LIST_ENTITY_TYPES.has(entityType) ? " where Active in (true, false)" : "";
  for (let page = 0; page < boundedMaxPages; page += 1) {
    const query = `select * from ${entityType}${activeFilter} startposition ${startPosition} maxresults ${boundedPageSize}`;
    const payload = await qboFetchJson(connection, {
      path: "query",
      params: { query },
    });
    const batch = payload?.QueryResponse?.[entityType] || [];
    rows.push(...batch);
    pagesFetched += 1;
    lastBatchSize = batch.length;
    if (batch.length < boundedPageSize) break;
    startPosition += boundedPageSize;
  }
  Object.defineProperty(rows, "pagination", {
    configurable: false,
    enumerable: false,
    writable: false,
    value: {
      pageSize: boundedPageSize,
      pagesFetched,
      truncated: pagesFetched === boundedMaxPages && lastBatchSize === boundedPageSize,
    },
  });
  return rows;
}

export async function qboFetchReport(connection, reportName, {
  startDate = null,
  endDate = null,
  accountingMethod = "Accrual",
} = {}) {
  if (!QBO_REPORT_TYPES.includes(String(reportName || "").trim())) {
    throw new Error("Unsupported QuickBooks report type.");
  }
  return qboFetchJson(connection, {
    path: `reports/${reportName}`,
    params: {
      start_date: startDate,
      end_date: endDate,
      accounting_method: cleanAccountingMethod(accountingMethod),
    },
  });
}

export async function createQboReceiptAttachable(connection, receipt, { requestId = "" } = {}) {
  if (!receipt?.blobUrl || !receipt?.entityType || !receipt?.qboId) {
    throw new Error("Receipt evidence is missing QuickBooks attachment metadata.");
  }
  const sourceUrl = new URL(receipt.blobUrl);
  if (sourceUrl.protocol !== "https:") {
    const error = new Error("Receipt evidence must use a secure download URL.");
    error.code = "QBO_RECEIPT_INVALID_SOURCE_URL";
    throw error;
  }

  const sourceResponse = await fetch(sourceUrl, {
    headers: { Accept: receipt.contentType || "application/octet-stream" },
  });
  if (!sourceResponse.ok) {
    throw createQboRequestError({
      message: "Unable to download receipt evidence for QuickBooks.",
      response: sourceResponse,
      endpoint: sourceUrl.origin,
      operation: "GET",
      code: "QBO_RECEIPT_DOWNLOAD_FAILED",
    });
  }
  const contentLength = Number(sourceResponse.headers?.get?.("content-length") || 0);
  if (contentLength > MAX_QBO_RECEIPT_BYTES) {
    const error = new Error("Receipt file exceeds the 15MB limit.");
    error.code = "QBO_RECEIPT_TOO_LARGE";
    throw error;
  }
  const fileBytes = await sourceResponse.arrayBuffer();
  if (!fileBytes.byteLength || fileBytes.byteLength > MAX_QBO_RECEIPT_BYTES) {
    const error = new Error(fileBytes.byteLength ? "Receipt file exceeds the 15MB limit." : "Receipt file is empty.");
    error.code = fileBytes.byteLength ? "QBO_RECEIPT_TOO_LARGE" : "QBO_RECEIPT_EMPTY";
    throw error;
  }

  const fileName = String(receipt.fileName || "receipt").replace(/[\r\n"]/g, "_");
  const contentType = String(receipt.contentType || "application/octet-stream").trim().toLowerCase();
  const metadata = {
    AttachableRef: [
      {
        EntityRef: {
          type: receipt.entityType,
          value: receipt.qboId,
        },
        IncludeOnSend: false,
      },
    ],
    FileName: fileName,
    ContentType: contentType,
    Note: "Receipt evidence uploaded from REBUILDIT.",
  };
  const formData = new FormData();
  formData.append(
    "file_metadata_01",
    new Blob([JSON.stringify(metadata)], { type: "application/json; charset=UTF-8" }),
    "attachment.json",
  );
  formData.append(
    "file_content_01",
    new Blob([fileBytes], { type: contentType }),
    fileName,
  );

  const uploadUrl = qboApiUrl({
    environment: connection.environment,
    realmId: connection.realmId,
    path: "upload",
    params: { requestid: requestId },
  });
  const response = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
      Accept: "application/json",
    },
    body: formData,
  });
  const payload = await response.json().catch(() => ({}));
  const uploadResult = Array.isArray(payload?.AttachableResponse) ? payload.AttachableResponse[0] : null;
  if (!response.ok || uploadResult?.Fault) {
    const fault = uploadResult?.Fault?.Error?.[0] || payload?.Fault?.Error?.[0];
    throw createQboRequestError({
      message: fault?.Detail || fault?.Message || "QuickBooks receipt upload failed.",
      response,
      payload,
      endpoint: "upload",
      operation: "POST",
      code: "QBO_RECEIPT_UPLOAD_FAILED",
    });
  }
  const attachable = uploadResult?.Attachable || payload?.Attachable || payload;
  const attachableId = String(attachable?.Id || attachable?.id || "").trim();
  if (!attachableId) {
    throw new Error("QuickBooks did not return an attachable id.");
  }
  return { attachableId, payload };
}

async function executeQboSparseUpdateAction({ action, actorUserId = null } = {}) {
  if (!QBO_CORE_ENTITY_TYPES.includes(action.entityType)) {
    const error = new Error("Unsupported QuickBooks entity type for sparse update.");
    error.code = "QBO_APPROVAL_UNSUPPORTED_ENTITY";
    throw error;
  }

  const request = action.requestPayload || {};
  const proposed = objectPayload(request.proposed) ||
    objectPayload(request.proposedPayload) ||
    objectPayload(request.patch) ||
    objectPayload(request.update);
  if (!proposed || !Object.keys(proposed).length) {
    const error = new Error("Approved QuickBooks update is missing a proposed patch.");
    error.code = "QBO_APPROVAL_INVALID_UPDATE";
    throw error;
  }
  if (proposed.Id && String(proposed.Id) !== String(action.qboId)) {
    const error = new Error("Approved QuickBooks update target id does not match the action.");
    error.code = "QBO_APPROVAL_TARGET_MISMATCH";
    throw error;
  }

  const raw = await mirroredEntityForAction(action);
  const expectedSyncToken = approvedSyncToken(action, raw, proposed);

  await updateQboApprovalExecution({
    id: action.id,
    status: "executing",
    reviewedByUserId: actorUserId,
    resultPayload: { executionStartedAt: new Date().toISOString(), syncToken: expectedSyncToken },
  });

  const connection = await getAuthorizedConnection({ actorUserId, expectedRealmId: action.realmId });
  const body = {
    ...proposed,
    Id: action.qboId,
    SyncToken: expectedSyncToken,
    sparse: true,
  };
  const payload = await qboFetchJson(connection, {
    path: qboEntityEndpoint(action.entityType),
    params: { requestid: qboMutationRequestId(action, "update") },
    method: "POST",
    body,
  });
  const updatedEntity = payload?.[action.entityType] || payload?.QueryResponse?.[action.entityType]?.[0] || payload;
  if (!updatedEntity?.Id) {
    const error = new Error("QuickBooks did not return the updated entity.");
    error.code = "QBO_APPROVAL_UPDATE_EMPTY_RESPONSE";
    throw error;
  }
  await upsertQboEntityMirror({
    realmId: action.realmId,
    entityType: action.entityType,
    payload: updatedEntity,
    source: "writeback",
  });
  const executedAction = await updateQboApprovalExecution({
    id: action.id,
    status: "executed",
    reviewedByUserId: actorUserId,
    resultPayload: {
      executedAt: new Date().toISOString(),
      qboId: updatedEntity.Id,
      syncToken: updatedEntity.SyncToken || null,
      sparse: true,
    },
  });
  await recordQboAuditEvent({
    actorUserId,
    action: "qbo.writeback_execute",
    realmId: action.realmId,
    entityType: action.entityType,
    qboId: action.qboId,
    metadata: {
      approvalId: action.id,
      actionType: action.actionType,
      sparse: true,
      syncToken: updatedEntity.SyncToken || null,
    },
  });
  return { action: executedAction, updatedEntity, quickBooksPayload: payload };
}

async function executeQboDeleteAction({ action, actorUserId = null } = {}) {
  if (!QBO_CORE_ENTITY_TYPES.includes(action.entityType)) {
    const error = new Error("Unsupported QuickBooks entity type for delete.");
    error.code = "QBO_APPROVAL_UNSUPPORTED_DELETE";
    throw error;
  }

  const raw = await mirroredEntityForAction(action);
  const syncToken = approvedSyncToken(action, raw);
  const listSoftDelete = QBO_LIST_ENTITY_TYPES.includes(action.entityType);
  const transactionHardDelete = QBO_SIMPLIFIED_DELETE_ENTITY_TYPES.includes(action.entityType);
  if (!listSoftDelete && !transactionHardDelete) {
    const error = new Error("This QuickBooks entity type does not support guarded delete execution.");
    error.code = "QBO_APPROVAL_UNSUPPORTED_DELETE";
    throw error;
  }

  await updateQboApprovalExecution({
    id: action.id,
    status: "executing",
    reviewedByUserId: actorUserId,
    resultPayload: {
      executionStartedAt: new Date().toISOString(),
      syncToken,
      deleteMode: listSoftDelete ? "soft" : "hard",
    },
  });

  const connection = await getAuthorizedConnection({ actorUserId, expectedRealmId: action.realmId });
  const entityPayload = listSoftDelete
    ? { Id: action.qboId, SyncToken: syncToken, Active: false, sparse: true }
    : { Id: action.qboId, SyncToken: syncToken };
  const payload = await qboFetchJson(connection, {
    path: qboEntityEndpoint(action.entityType),
    params: {
      ...(transactionHardDelete ? { operation: "delete" } : {}),
      requestid: qboMutationRequestId(action, "delete"),
    },
    method: "POST",
    body: entityPayload,
  });
  const deletedEntity = payload?.[action.entityType] || payload;
  if (!deletedEntity?.Id) {
    const error = new Error("QuickBooks did not return the deleted entity.");
    error.code = "QBO_APPROVAL_DELETE_EMPTY_RESPONSE";
    throw error;
  }
  await upsertQboEntityMirror({
    realmId: action.realmId,
    entityType: action.entityType,
    payload: deletedEntity,
    source: listSoftDelete ? "writeback_soft_delete" : "writeback_delete",
  });
  const executedAction = await updateQboApprovalExecution({
    id: action.id,
    status: "executed",
    reviewedByUserId: actorUserId,
    resultPayload: {
      executedAt: new Date().toISOString(),
      qboId: deletedEntity.Id,
      syncToken: deletedEntity.SyncToken || null,
      deleteMode: listSoftDelete ? "soft" : "hard",
    },
  });
  await recordQboAuditEvent({
    actorUserId,
    action: "qbo.writeback_execute",
    realmId: action.realmId,
    entityType: action.entityType,
    qboId: action.qboId,
    metadata: {
      approvalId: action.id,
      actionType: action.actionType,
      deleteMode: listSoftDelete ? "soft" : "hard",
      syncToken: deletedEntity.SyncToken || null,
    },
  });
  return {
    action: executedAction,
    deletedEntity,
    deleteMode: listSoftDelete ? "soft" : "hard",
    quickBooksPayload: payload,
  };
}

async function executeQboVoidAction({ action, actorUserId = null } = {}) {
  if (!QBO_VOID_ENTITY_TYPES.includes(action.entityType)) {
    const error = new Error("This QuickBooks entity type does not support guarded void execution.");
    error.code = "QBO_APPROVAL_UNSUPPORTED_VOID";
    throw error;
  }

  const raw = await mirroredEntityForAction(action);
  const syncToken = approvedSyncToken(action, raw);
  await updateQboApprovalExecution({
    id: action.id,
    status: "executing",
    reviewedByUserId: actorUserId,
    resultPayload: {
      executionStartedAt: new Date().toISOString(),
      syncToken,
      voidMode: "transaction",
    },
  });

  const connection = await getAuthorizedConnection({ actorUserId, expectedRealmId: action.realmId });
  const payload = await qboFetchJson(connection, {
    path: qboEntityEndpoint(action.entityType),
    params: { operation: "void", requestid: qboMutationRequestId(action, "void") },
    method: "POST",
    body: {
      Id: action.qboId,
      SyncToken: syncToken,
    },
  });
  const voidedEntity = payload?.[action.entityType] || payload;
  if (!voidedEntity?.Id) {
    const error = new Error("QuickBooks did not return the voided entity.");
    error.code = "QBO_APPROVAL_VOID_EMPTY_RESPONSE";
    throw error;
  }
  await upsertQboEntityMirror({
    realmId: action.realmId,
    entityType: action.entityType,
    payload: voidedEntity,
    source: "writeback_void",
  });
  const executedAction = await updateQboApprovalExecution({
    id: action.id,
    status: "executed",
    reviewedByUserId: actorUserId,
    resultPayload: {
      executedAt: new Date().toISOString(),
      qboId: voidedEntity.Id,
      syncToken: voidedEntity.SyncToken || null,
      voidMode: "transaction",
    },
  });
  await recordQboAuditEvent({
    actorUserId,
    action: "qbo.writeback_execute",
    realmId: action.realmId,
    entityType: action.entityType,
    qboId: action.qboId,
    metadata: {
      approvalId: action.id,
      actionType: action.actionType,
      voidMode: "transaction",
      syncToken: voidedEntity.SyncToken || null,
    },
  });
  return {
    action: executedAction,
    voidedEntity,
    voidMode: "transaction",
    quickBooksPayload: payload,
  };
}

async function executeQboSendAction({ action, actorUserId = null } = {}) {
  if (!QBO_SEND_ENTITY_TYPES.includes(action.entityType)) {
    const error = new Error("This QuickBooks entity type does not support guarded send execution.");
    error.code = "QBO_APPROVAL_UNSUPPORTED_SEND";
    throw error;
  }

  const raw = await mirroredEntityForAction(action);
  if (action.requestPayload?.syncToken || action.requestPayload?.before?.SyncToken) {
    approvedSyncToken(action, raw);
  }
  const sendTo = approvedSendRecipient(action, raw);
  await updateQboApprovalExecution({
    id: action.id,
    status: "executing",
    reviewedByUserId: actorUserId,
    resultPayload: {
      executionStartedAt: new Date().toISOString(),
      sendTo,
    },
  });

  const connection = await getAuthorizedConnection({ actorUserId, expectedRealmId: action.realmId });
  const payload = await qboFetchJson(connection, {
    path: `${qboEntityEndpoint(action.entityType)}/${encodeURIComponent(action.qboId)}/send`,
    params: { sendTo, requestid: qboMutationRequestId(action, "send") },
    method: "POST",
  });
  const sentEntity = payload?.[action.entityType] || payload;
  if (sentEntity?.Id) {
    await upsertQboEntityMirror({
      realmId: action.realmId,
      entityType: action.entityType,
      payload: sentEntity,
      source: "writeback_send",
    });
  }
  const executedAction = await updateQboApprovalExecution({
    id: action.id,
    status: "executed",
    reviewedByUserId: actorUserId,
    resultPayload: {
      executedAt: new Date().toISOString(),
      qboId: sentEntity?.Id || action.qboId,
      syncToken: sentEntity?.SyncToken || null,
      sendTo,
    },
  });
  await recordQboAuditEvent({
    actorUserId,
    action: "qbo.writeback_execute",
    realmId: action.realmId,
    entityType: action.entityType,
    qboId: action.qboId,
    metadata: {
      approvalId: action.id,
      actionType: action.actionType,
      sendTo,
      syncToken: sentEntity?.SyncToken || null,
    },
  });
  return {
    action: executedAction,
    sentEntity: sentEntity?.Id ? sentEntity : null,
    sendTo,
    quickBooksPayload: payload,
  };
}

async function executeQboCreateAction({ action, actorUserId = null } = {}) {
  if (!QBO_CREATE_ENTITY_TYPES.includes(action.entityType)) {
    const error = new Error("This QuickBooks entity type does not support guarded create execution.");
    error.code = "QBO_APPROVAL_UNSUPPORTED_CREATE";
    throw error;
  }
  const request = action.requestPayload || {};
  const proposed = objectPayload(request.proposed) ||
    objectPayload(request.proposedPayload) ||
    objectPayload(request.create) ||
    objectPayload(request.payload);
  if (!proposed || !Object.keys(proposed).length) {
    const error = new Error("Approved QuickBooks create action is missing a payload.");
    error.code = "QBO_APPROVAL_INVALID_CREATE";
    throw error;
  }
  if (proposed.Id || proposed.SyncToken) {
    const error = new Error("Approved QuickBooks create payload must not include Id or SyncToken.");
    error.code = "QBO_APPROVAL_INVALID_CREATE";
    throw error;
  }

  await updateQboApprovalExecution({
    id: action.id,
    status: "executing",
    reviewedByUserId: actorUserId,
    resultPayload: { executionStartedAt: new Date().toISOString() },
  });

  const connection = await getAuthorizedConnection({ actorUserId, expectedRealmId: action.realmId });
  const payload = await qboFetchJson(connection, {
    path: qboEntityEndpoint(action.entityType),
    params: { requestid: qboMutationRequestId(action, "create") },
    method: "POST",
    body: proposed,
  });
  const createdEntity = payload?.[action.entityType] || payload;
  if (!createdEntity?.Id) {
    const error = new Error("QuickBooks did not return the created entity.");
    error.code = "QBO_APPROVAL_CREATE_EMPTY_RESPONSE";
    throw error;
  }
  await upsertQboEntityMirror({
    realmId: action.realmId,
    entityType: action.entityType,
    payload: createdEntity,
    source: "writeback_create",
  });
  const executedAction = await updateQboApprovalExecution({
    id: action.id,
    status: "executed",
    reviewedByUserId: actorUserId,
    resultPayload: {
      executedAt: new Date().toISOString(),
      qboId: createdEntity.Id,
      syncToken: createdEntity.SyncToken || null,
    },
  });
  await recordQboAuditEvent({
    actorUserId,
    action: "qbo.writeback_execute",
    realmId: action.realmId,
    entityType: action.entityType,
    qboId: createdEntity.Id,
    metadata: {
      approvalId: action.id,
      actionType: action.actionType,
      syncToken: createdEntity.SyncToken || null,
    },
  });
  return {
    action: executedAction,
    createdEntity,
    quickBooksPayload: payload,
  };
}

export async function executeQboApprovedAction({ approvalId, actorUserId = null } = {}) {
  const action = await getQboApprovalAction({ id: approvalId });
  if (!action) {
    const error = new Error("QuickBooks approval action not found.");
    error.code = "QBO_APPROVAL_NOT_FOUND";
    throw error;
  }
  if (action.status !== "approved") {
    const error = new Error("QuickBooks action must be approved before execution.");
    error.code = "QBO_APPROVAL_NOT_APPROVED";
    throw error;
  }
  if (action.actionType === "update") {
    try {
      return await executeQboSparseUpdateAction({ action, actorUserId });
    } catch (error) {
      const code = String(error?.code || "");
      const validationCodes = new Set([
        "QBO_APPROVAL_INVALID_UPDATE",
        "QBO_APPROVAL_UNSUPPORTED_ENTITY",
        "QBO_APPROVAL_TARGET_MISMATCH",
        "QBO_RAW_ENTITY_NOT_FOUND",
        "QBO_APPROVAL_MISSING_SYNC_TOKEN",
        "QBO_APPROVAL_STALE_SYNC_TOKEN",
      ]);
      if (!validationCodes.has(code) && code !== "QBO_APPROVAL_ALREADY_CLAIMED") {
        await updateQboApprovalExecution({
          id: action.id,
          status: "failed",
          reviewedByUserId: actorUserId,
          resultPayload: executionFailurePayload(error, "QuickBooks sparse update failed."),
        });
        await recordQboAuditEvent({
          actorUserId,
          action: "qbo.writeback_execute",
          realmId: action.realmId,
          entityType: action.entityType,
          qboId: action.qboId,
          result: "failed",
          metadata: {
            approvalId: action.id,
            actionType: action.actionType,
            ...qboErrorMetadata(error, "QuickBooks sparse update failed."),
          },
        });
      }
      throw error;
    }
  }
  if (action.actionType === "create") {
    try {
      return await executeQboCreateAction({ action, actorUserId });
    } catch (error) {
      const code = String(error?.code || "");
      const validationCodes = new Set([
        "QBO_APPROVAL_UNSUPPORTED_CREATE",
        "QBO_APPROVAL_INVALID_CREATE",
      ]);
      if (!validationCodes.has(code) && code !== "QBO_APPROVAL_ALREADY_CLAIMED") {
        await updateQboApprovalExecution({
          id: action.id,
          status: "failed",
          reviewedByUserId: actorUserId,
          resultPayload: executionFailurePayload(error, "QuickBooks create failed."),
        });
        await recordQboAuditEvent({
          actorUserId,
          action: "qbo.writeback_execute",
          realmId: action.realmId,
          entityType: action.entityType,
          qboId: action.qboId,
          result: "failed",
          metadata: {
            approvalId: action.id,
            actionType: action.actionType,
            ...qboErrorMetadata(error, "QuickBooks create failed."),
          },
        });
      }
      throw error;
    }
  }
  if (action.actionType === "delete") {
    try {
      return await executeQboDeleteAction({ action, actorUserId });
    } catch (error) {
      const code = String(error?.code || "");
      const validationCodes = new Set([
        "QBO_APPROVAL_TARGET_MISSING",
        "QBO_APPROVAL_UNSUPPORTED_DELETE",
        "QBO_RAW_ENTITY_NOT_FOUND",
        "QBO_APPROVAL_MISSING_SYNC_TOKEN",
        "QBO_APPROVAL_STALE_SYNC_TOKEN",
      ]);
      if (!validationCodes.has(code) && code !== "QBO_APPROVAL_ALREADY_CLAIMED") {
        await updateQboApprovalExecution({
          id: action.id,
          status: "failed",
          reviewedByUserId: actorUserId,
          resultPayload: executionFailurePayload(error, "QuickBooks delete failed."),
        });
        await recordQboAuditEvent({
          actorUserId,
          action: "qbo.writeback_execute",
          realmId: action.realmId,
          entityType: action.entityType,
          qboId: action.qboId,
          result: "failed",
          metadata: {
            approvalId: action.id,
            actionType: action.actionType,
            ...qboErrorMetadata(error, "QuickBooks delete failed."),
          },
        });
      }
      throw error;
    }
  }
  if (action.actionType === "void") {
    try {
      return await executeQboVoidAction({ action, actorUserId });
    } catch (error) {
      const code = String(error?.code || "");
      const validationCodes = new Set([
        "QBO_APPROVAL_TARGET_MISSING",
        "QBO_APPROVAL_UNSUPPORTED_VOID",
        "QBO_RAW_ENTITY_NOT_FOUND",
        "QBO_APPROVAL_MISSING_SYNC_TOKEN",
        "QBO_APPROVAL_STALE_SYNC_TOKEN",
      ]);
      if (!validationCodes.has(code) && code !== "QBO_APPROVAL_ALREADY_CLAIMED") {
        await updateQboApprovalExecution({
          id: action.id,
          status: "failed",
          reviewedByUserId: actorUserId,
          resultPayload: executionFailurePayload(error, "QuickBooks void failed."),
        });
        await recordQboAuditEvent({
          actorUserId,
          action: "qbo.writeback_execute",
          realmId: action.realmId,
          entityType: action.entityType,
          qboId: action.qboId,
          result: "failed",
          metadata: {
            approvalId: action.id,
            actionType: action.actionType,
            ...qboErrorMetadata(error, "QuickBooks void failed."),
          },
        });
      }
      throw error;
    }
  }
  if (action.actionType === "send" || action.actionType === "email") {
    try {
      return await executeQboSendAction({ action, actorUserId });
    } catch (error) {
      const code = String(error?.code || "");
      const validationCodes = new Set([
        "QBO_APPROVAL_TARGET_MISSING",
        "QBO_APPROVAL_UNSUPPORTED_SEND",
        "QBO_RAW_ENTITY_NOT_FOUND",
        "QBO_APPROVAL_MISSING_SEND_TO",
        "QBO_APPROVAL_STALE_SYNC_TOKEN",
      ]);
      if (!validationCodes.has(code) && code !== "QBO_APPROVAL_ALREADY_CLAIMED") {
        await updateQboApprovalExecution({
          id: action.id,
          status: "failed",
          reviewedByUserId: actorUserId,
          resultPayload: executionFailurePayload(error, "QuickBooks send failed."),
        });
        await recordQboAuditEvent({
          actorUserId,
          action: "qbo.writeback_execute",
          realmId: action.realmId,
          entityType: action.entityType,
          qboId: action.qboId,
          result: "failed",
          metadata: {
            approvalId: action.id,
            actionType: action.actionType,
            ...qboErrorMetadata(error, "QuickBooks send failed."),
          },
        });
      }
      throw error;
    }
  }
  if (action.actionType !== "attach_receipt") {
    const error = new Error("Only approved receipt attachment actions can be executed.");
    error.code = "QBO_APPROVAL_UNSUPPORTED_ACTION";
    throw error;
  }

  const receiptEvidenceId = action.requestPayload?.receiptEvidenceId;
  const receipt = await getQboReceiptEvidence({ id: receiptEvidenceId });
  if (!receipt) {
    const error = new Error("QuickBooks receipt evidence not found.");
    error.code = "QBO_RECEIPT_NOT_FOUND";
    throw error;
  }
  if (receipt.realmId !== action.realmId || receipt.entityType !== action.entityType || receipt.qboId !== action.qboId) {
    const error = new Error("Receipt evidence does not match the approved QuickBooks action.");
    error.code = "QBO_APPROVAL_RECEIPT_MISMATCH";
    throw error;
  }

  if (receipt.qboAttachableId && receipt.uploadToQuickBooksStatus === "uploaded") {
    const executedAction = await updateQboApprovalExecution({
      id: action.id,
      status: "executed",
      reviewedByUserId: actorUserId,
      resultPayload: {
        qboAttachableId: receipt.qboAttachableId,
        alreadyUploaded: true,
        executedAt: new Date().toISOString(),
      },
    });
    return { action: executedAction, receipt, qboAttachableId: receipt.qboAttachableId };
  }

  await updateQboApprovalExecution({
    id: action.id,
    status: "executing",
    reviewedByUserId: actorUserId,
    resultPayload: { executionStartedAt: new Date().toISOString() },
  });

  const connection = await getAuthorizedConnection({ actorUserId, expectedRealmId: action.realmId });
  try {
    const attachable = await createQboReceiptAttachable(connection, receipt, {
      requestId: qboMutationRequestId(action, "attach"),
    });
    const uploadedReceipt = await markQboReceiptUploadedToQuickBooks({
      id: receipt.id,
      qboAttachableId: attachable.attachableId,
      actorUserId,
    });
    const executedAction = await updateQboApprovalExecution({
      id: action.id,
      status: "executed",
      reviewedByUserId: actorUserId,
      resultPayload: {
        qboAttachableId: attachable.attachableId,
        executedAt: new Date().toISOString(),
      },
    });
    await recordQboAuditEvent({
      actorUserId,
      action: "qbo.writeback_execute",
      realmId: action.realmId,
      entityType: action.entityType,
      qboId: action.qboId,
      metadata: {
        approvalId: action.id,
        actionType: action.actionType,
        receiptEvidenceId: receipt.id,
        qboAttachableId: attachable.attachableId,
      },
    });
    return {
      action: executedAction,
      receipt: uploadedReceipt,
      qboAttachableId: attachable.attachableId,
      quickBooksPayload: attachable.payload,
    };
  } catch (error) {
    await updateQboApprovalExecution({
      id: action.id,
      status: "failed",
      reviewedByUserId: actorUserId,
      resultPayload: executionFailurePayload(error, "QuickBooks writeback failed."),
    });
    await recordQboAuditEvent({
      actorUserId,
      action: "qbo.writeback_execute",
      realmId: action.realmId,
      entityType: action.entityType,
      qboId: action.qboId,
      result: "failed",
      metadata: {
        approvalId: action.id,
        actionType: action.actionType,
        ...qboErrorMetadata(error, "QuickBooks writeback failed."),
      },
    });
    throw error;
  }
}

export async function refreshQboReports({
  runId,
  actorUserId = null,
  reportTypes = QBO_DASHBOARD_REPORT_TYPES,
  startDate = null,
  endDate = null,
  accountingMethod = "Accrual",
  source = "manual",
} = {}) {
  const connection = await getAuthorizedConnection({ actorUserId });
  const cleanTypes = cleanReportTypes(reportTypes);
  const snapshots = [];
  const refreshedByType = {};

  try {
    for (const reportName of cleanTypes) {
      const payload = await qboFetchReport(connection, reportName, {
        startDate,
        endDate,
        accountingMethod,
      });
      const summary = summarizeQboReportPayload(reportName, payload);
      const snapshot = await recordQboReportSnapshot({
        realmId: connection.realmId,
        reportName,
        startDate: startDate || summary.startDate,
        endDate: endDate || summary.endDate,
        accountingMethod: cleanAccountingMethod(accountingMethod),
        currency: summary.currency,
        payload,
        summary,
        source,
        requestedByUserId: actorUserId,
      });
      snapshots.push(snapshot);
      refreshedByType[reportName] = summary.rowCount || 0;
    }

    const run = runId
      ? await finishQboSyncRun({
          id: runId,
          status: "completed",
          objectCount: snapshots.length,
          metadata: { refreshedByType, startDate, endDate, accountingMethod: cleanAccountingMethod(accountingMethod) },
        })
      : null;
    await recordQboAuditEvent({
      actorUserId,
      action: "qbo.report_refresh",
      realmId: connection.realmId,
      metadata: { reportTypes: cleanTypes, startDate, endDate, accountingMethod: cleanAccountingMethod(accountingMethod) },
    });
    return { run, snapshots, refreshedByType };
  } catch (error) {
    if (runId) {
      await finishQboSyncRun({
        id: runId,
        status: "failed",
        objectCount: snapshots.length,
        errorMessage: String(error?.message || "QuickBooks report refresh failed.").slice(0, 1000),
        metadata: {
          refreshedByType,
          startDate,
          endDate,
          accountingMethod: cleanAccountingMethod(accountingMethod),
          ...qboErrorMetadata(error, "QuickBooks report refresh failed."),
        },
      });
    }
    await recordQboAuditEvent({
      actorUserId,
      action: "qbo.report_refresh",
      realmId: connection.realmId,
      result: "failed",
      metadata: qboErrorMetadata(error, "QuickBooks report refresh failed."),
    });
    throw error;
  }
}

export async function importQboEntities({
  runId,
  actorUserId = null,
  expectedRealmId = null,
  entityTypes = QBO_CORE_ENTITY_TYPES,
  source = "manual",
  maxPages = 20,
  targets = null,
} = {}) {
  const connection = await getAuthorizedConnection({ actorUserId, expectedRealmId });
  const cleanTypes = importOrder(cleanEntityTypes(entityTypes, QBO_CORE_ENTITY_TYPES));
  let objectCount = 0;
  const importedByType = {};
  const receivedByType = {};
  const errorsByType = {};

  try {
    for (const entityType of cleanTypes) {
      try {
        const changes = Array.isArray(targets) ? targets.filter(target => target[0] === entityType) : [];
        const ids = [...new Set(changes.map(target => target[1]))];
        const targeted = ids.length > 0 && ids.length <= 20 &&
          changes.every(([, id, operation]) => id && /^(create|update|created|updated)$/i.test(operation));
        let entities;
        if (targeted) {
          entities = [];
          for (const id of ids) {
            const response = await qboFetchJson(connection, {
              path: qboEntityEndpoint(entityType) + "/" + encodeURIComponent(id),
            });
            if (String(response?.[entityType]?.Id) !== String(id)) throw Error("QuickBooks returned an unexpected record.");
            entities.push(response[entityType]);
          }
        } else {
          entities = await qboQueryEntities(connection, entityType, { maxPages });
        }
        receivedByType[entityType] = entities.length;
        importedByType[entityType] = 0;
        const persistenceErrors = [];
        for (const entity of entities) {
          try {
            await upsertQboEntityMirror({
              realmId: connection.realmId,
              entityType,
              payload: entity,
              source,
            });
            importedByType[entityType] += 1;
            objectCount += 1;
          } catch (persistenceError) {
            persistenceErrors.push({
              qboId: String(entity?.Id || entity?.id || "unknown"),
              ...qboErrorMetadata(persistenceError, `QuickBooks ${entityType} entity could not be persisted.`),
            });
          }
        }
        if (entities.pagination?.truncated) {
          errorsByType[entityType] = {
            code: "QBO_ENTITY_IMPORT_TRUNCATED",
            message: `${entityType} reached the ${entities.pagination.pagesFetched * entities.pagination.pageSize} record import boundary and may be incomplete.`,
            importedCount: importedByType[entityType],
            pageSize: entities.pagination.pageSize,
            pagesFetched: entities.pagination.pagesFetched,
          };
        }
        if (persistenceErrors.length) {
          errorsByType[entityType] = {
            code: "QBO_ENTITY_PERSISTENCE_PARTIAL",
            message: `${persistenceErrors.length} of ${entities.length} ${entityType} records could not be persisted.`,
            failedCount: persistenceErrors.length,
            examples: persistenceErrors.slice(0, 5),
          };
        }
      } catch (error) {
        errorsByType[entityType] = qboErrorMetadata(error, `QuickBooks ${entityType} import failed.`);
      }
    }
    const failedEntityCount = Object.keys(errorsByType).length;
    const successfulEntityCount = Object.keys(importedByType).length;
    if (!successfulEntityCount && failedEntityCount) {
      const error = new Error("QuickBooks import failed for every requested entity type.");
      error.code = "QBO_IMPORT_ALL_ENTITIES_FAILED";
      error.errorsByType = errorsByType;
      throw error;
    }
    const partial = failedEntityCount > 0;
    const run = runId
      ? await finishQboSyncRun({
          id: runId,
          status: partial ? "partial" : "completed",
          objectCount,
          errorMessage: partial ? `${failedEntityCount} QuickBooks entity type(s) failed to import.` : null,
          metadata: { receivedByType, importedByType, errorsByType, failedEntityCount, successfulEntityCount },
        })
      : null;
    await recordQboAuditEvent({
      actorUserId,
      action: "qbo.import_execute",
      realmId: connection.realmId,
      result: partial ? "partial" : "success",
      metadata: { receivedByType, importedByType, errorsByType, objectCount, failedEntityCount, successfulEntityCount },
    });
    return { run, objectCount, receivedByType, importedByType, errorsByType, failedEntityCount, successfulEntityCount };
  } catch (error) {
    if (runId) {
      await finishQboSyncRun({
        id: runId,
        status: "failed",
        objectCount,
        errorMessage: String(error?.message || "QuickBooks import failed.").slice(0, 1000),
        metadata: { importedByType, errorsByType, ...qboErrorMetadata(error, "QuickBooks import failed.") },
      });
    }
    await recordQboAuditEvent({
      actorUserId,
      action: "qbo.import_execute",
      realmId: connection.realmId,
      result: "failed",
      metadata: qboErrorMetadata(error, "QuickBooks import failed."),
    });
    throw error;
  }
}

export async function runQboCdcSweep({
  runId,
  actorUserId = null,
  expectedRealmId = null,
  entityTypes = QBO_CDC_ENTITY_TYPES,
  changedSince,
} = {}) {
  const connection = await getAuthorizedConnection({ actorUserId, expectedRealmId });
  const cleanTypes = cleanEntityTypes(entityTypes, QBO_CDC_ENTITY_TYPES);
  if (!cleanTypes.length) {
    const error = new Error("No supported QuickBooks CDC entity types were requested.");
    error.code = "QBO_CDC_UNSUPPORTED_ENTITIES";
    throw error;
  }
  const since = changedSince || new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  let objectCount = 0;
  const importedByType = {};
  const truncatedEntityTypes = [];

  try {
    // Intuit caps a CDC response at 1,000 objects across all requested types.
    // Query one type at a time so a busy type cannot crowd unrelated changes
    // out of the response without any pagination signal.
    for (const entityType of cleanTypes) {
      const payload = await qboFetchJson(connection, {
        path: "cdc",
        params: {
          entities: entityType,
          changedSince: since,
        },
      });
      const responses = Array.isArray(payload?.CDCResponse) ? payload.CDCResponse : [];
      let receivedForType = 0;
      for (const response of responses) {
        const queryResponses = Array.isArray(response?.QueryResponse) ? response.QueryResponse : [];
        for (const queryResponse of queryResponses) {
          const entities = Array.isArray(queryResponse?.[entityType]) ? queryResponse[entityType] : [];
          importedByType[entityType] = (importedByType[entityType] || 0) + entities.length;
          receivedForType += entities.length;
          for (const entity of entities) {
            await upsertQboEntityMirror({
              realmId: connection.realmId,
              entityType,
              payload: entity,
              source: "CDC",
            });
          }
          objectCount += entities.length;
        }
      }
      if (receivedForType >= 1000) truncatedEntityTypes.push(entityType);
    }
    const partial = truncatedEntityTypes.length > 0;
    const run = runId
      ? await finishQboSyncRun({
          id: runId,
          status: partial ? "partial" : "completed",
          objectCount,
          errorMessage: partial
            ? `QuickBooks CDC reached its 1,000-object response limit for: ${truncatedEntityTypes.join(", ")}.`
            : null,
          metadata: { importedByType, truncatedEntityTypes, changedSince: since },
        })
      : null;
    await recordQboAuditEvent({
      actorUserId,
      action: "qbo.cdc_execute",
      realmId: connection.realmId,
      result: partial ? "partial" : "success",
      metadata: { importedByType, truncatedEntityTypes, changedSince: since, objectCount },
    });
    return { run, objectCount, importedByType, truncatedEntityTypes, changedSince: since };
  } catch (error) {
    if (runId) {
      await finishQboSyncRun({
        id: runId,
        status: "failed",
        objectCount,
        errorMessage: String(error?.message || "QuickBooks CDC failed.").slice(0, 1000),
        metadata: { importedByType, changedSince: since, ...qboErrorMetadata(error, "QuickBooks CDC failed.") },
      });
    }
    throw error;
  }
}
