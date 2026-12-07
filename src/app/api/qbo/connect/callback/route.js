import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { QBO_CORE_ENTITY_TYPES, QBO_TRANSACTION_ENTITY_TYPES } from "@/lib/qbo/constants";
import { qboErrorMetadata } from "@/lib/qbo/errors";
import { exchangeQboAuthorizationCode } from "@/lib/qbo/oauth";
import { createQboSyncRuns, consumeQboOAuthState, getLatestQboConnection, recordQboAuditEvent, upsertQboConnectionFromToken } from "@/lib/qbo/store";

const QBO_INITIAL_IMPORT_ENTITY_TYPES = [
  ...QBO_TRANSACTION_ENTITY_TYPES,
  ...QBO_CORE_ENTITY_TYPES.filter((entityType) => !QBO_TRANSACTION_ENTITY_TYPES.includes(entityType)),
];

function dashboardRedirect(request, params = {}) {
  const url = new URL("/dashboard", request.nextUrl.origin);
  url.searchParams.set("tab", "accounting");
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  return NextResponse.redirect(url);
}

async function getHandler(request) {
  const code = String(request.nextUrl.searchParams.get("code") || "").trim();
  const realmId = String(request.nextUrl.searchParams.get("realmId") || "").trim();
  const state = String(request.nextUrl.searchParams.get("state") || "").trim();
  const error = String(request.nextUrl.searchParams.get("error") || "").trim();

  if (error) {
    await recordQboAuditEvent({ action: "qbo.connect_callback", result: "failed", metadata: { error } }).catch(() => null);
    return dashboardRedirect(request, { qbo: "error", reason: error });
  }

  let stateRow;
  try {
    stateRow = await consumeQboOAuthState(state);
  } catch (stateError) {
    return dashboardRedirect(request, {
      qbo: "error",
      reason: String(stateError?.message || "oauth_state_unavailable").includes("quota")
        ? "database_quota_exceeded"
        : "oauth_state_unavailable",
    });
  }
  if (!stateRow) {
    await recordQboAuditEvent({ action: "qbo.connect_callback", result: "failed", metadata: { reason: "invalid_state" } }).catch(() => null);
    return dashboardRedirect(request, { qbo: "error", reason: "invalid_state" });
  }

  if (stateRow.expected_realm_id && stateRow.expected_realm_id !== realmId) {
    return dashboardRedirect(request, { qbo: "error", reason: "company_mismatch" });
  }

  if (stateRow.already_consumed) {
    const existingConnection = await getLatestQboConnection();
    if (existingConnection?.status === "connected" && !existingConnection.disconnectedAt && existingConnection.realmId === realmId) {
      return dashboardRedirect(request, { qbo: "connected", qboSync: "in_progress" });
    }
    await recordQboAuditEvent({
      actorUserId: stateRow.requested_by_user_id,
      action: "qbo.connect_callback",
      realmId: realmId || null,
      result: "failed",
      metadata: { reason: "replayed_state_without_matching_connection" },
    }).catch(() => null);
    return dashboardRedirect(request, { qbo: "error", reason: "invalid_state" });
  }

  if (!code || !realmId) {
    await recordQboAuditEvent({
      actorUserId: stateRow.requested_by_user_id,
      action: "qbo.connect_callback",
      result: "failed",
      metadata: { reason: "missing_code_or_realm" },
    });
    return dashboardRedirect(request, { qbo: "error", reason: "missing_code_or_realm" });
  }

  try {
    const tokenResponse = await exchangeQboAuthorizationCode({ code });
    const connection = await upsertQboConnectionFromToken({
      realmId,
      environment: stateRow.environment,
      connectedByUserId: stateRow.requested_by_user_id,
      tokenResponse,
    });
    if (stateRow.expected_realm_id) {
      return dashboardRedirect(request, { qbo: "connected", qboSync: "reconnected" });
    }
    await createQboSyncRuns(QBO_INITIAL_IMPORT_ENTITY_TYPES.map((entityType, batchIndex) => ({
      realmId: connection.realmId,
      jobType: "qbo.initialImport",
      status: "pending",
      entityTypes: [entityType],
      requestedByUserId: stateRow.requested_by_user_id,
      source: "oauth_callback",
      metadata: {
        mode: "initial",
        queuedOnly: true,
        maxPages: 50,
        batchIndex,
        batchCount: QBO_INITIAL_IMPORT_ENTITY_TYPES.length,
      },
    })));
    return dashboardRedirect(request, {
      qbo: "connected",
      qboSync: "queued",
    });
  } catch (callbackError) {
    await recordQboAuditEvent({
      actorUserId: stateRow.requested_by_user_id,
      action: "qbo.connect_callback",
      result: "failed",
      metadata: qboErrorMetadata(callbackError, "QuickBooks callback failed."),
    }).catch(() => null);
    const reason = String(callbackError?.message || "").toLowerCase().includes("quota")
      ? "database_quota_exceeded"
      : String(callbackError?.code || "") === "QBO_TOKEN_REQUEST_FAILED"
        ? "token_exchange_failed"
        : "connection_or_queue_failed";
    return dashboardRedirect(request, { qbo: "error", reason });
  }
}

const aclOriginalGET = withApiMetrics("qbo_connect_callback_get", getHandler);

export const GET = withPageAcl("/api/qbo/connect/callback", "GET", aclOriginalGET);
