import {portalDatabaseUrl} from '@/lib/portal/database';
import { playgroundContext } from "@/lib/playground/context";
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { neon } from "@/lib/database";
import { timedSqlClient } from "@/lib/mobile/timing";
import { ensureRealtimeSchema, flushRealtimeEvents } from "@/lib/realtime/server";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";
import {
  QBO_CORE_ENTITY_TYPES,
  QBO_CDC_ENTITY_TYPES,
  QBO_LIST_ENTITY_TYPES,
  QBO_MINOR_VERSION,
  QBO_ORG_ID,
  QBO_REPORT_TYPES,
  QBO_TRANSACTION_ENTITY_TYPES,
  normalizeQboEnvironment,
} from "@/lib/qbo/constants";
import { decryptQboSecret, encryptQboSecret, isQboTokenEncryptionConfigured } from "@/lib/qbo/crypto";
import {
  normalizeQboAttachableReferences,
  normalizeQboListEntity,
  summarizeQboReportPayload,
  normalizeQboTransaction,
  normalizeQboTransactionLines,
  qboTransactionPostingDirection,
} from "@/lib/qbo/normalizers";
import { getQboOAuthConfig, qboConfigWarnings, tokenExpiryFromNow } from "@/lib/qbo/oauth";

const QBO_SCHEMA_LOCK_KEY = 94827516;
// Bump whenever this function's DDL changes.
const QBO_SCHEMA_VERSION = 9;
const RECEIPT_STATUS_SET = new Set(["unknown", "not_required", "attached", "missing", "required", "waived"]);
const APPROVAL_STATUS_SET = new Set(["none", "pending", "required", "approved", "rejected"]);
const SUSPICIOUS_STATUS_SET = new Set(["not_reviewed", "not_flagged", "needs_review", "flagged", "cleared"]);
const MISSING_DATA_STATUS_SET = new Set(["not_reviewed", "complete", "needs_review", "missing", "cleared"]);

let sqlClient = null;
let schemaReady = false;
let schemaReadyPromise = null;
const dashboardSnapshotPromises = new Map();
const dashboardSnapshotCache = new Map();

function getSqlClient() {
  if (sqlClient) return sqlClient;
  const databaseUrl = portalDatabaseUrl();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
  }
  sqlClient = timedSqlClient(neon(databaseUrl));
  return sqlClient;
}

function safeJson(value) {
  if (value === undefined) return null;
  // PostgreSQL json/jsonb rejects the NUL character even when it arrived in a
  // valid JSON string. QuickBooks descriptions and private notes occasionally
  // contain control characters copied from bank feeds, so scrub only the
  // characters PostgreSQL cannot store while preserving the source payload.
  return JSON.stringify(value, (_key, nestedValue) => (
    typeof nestedValue === "string" ? nestedValue.replace(/\u0000/g, "") : nestedValue
  ));
}

function asNumber(value) {
  if (value === null || value === undefined || value === "") return 0;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

export function asDateOnly(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const match = String(value).match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : null;
}

function normalizedStatus(value, fallback = "pending") {
  const normalized = String(value || "").trim().toLowerCase();
  return normalized || fallback;
}

function normalizeSetValue(value, allowedSet, fallback = null) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return fallback;
  return allowedSet.has(normalized) ? normalized : fallback;
}

function csvCell(value) {
  const stringValue = String(value ?? "");
  if (!/[",\n\r]/.test(stringValue)) return stringValue;
  return `"${stringValue.replace(/"/g, '""')}"`;
}

function csvRows(rows) {
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

function payloadHash(payload) {
  return createHash("sha256").update(JSON.stringify(payload ?? null)).digest("hex");
}

function mapConnection(row, { includeDecryptedTokens = false } = {}) {
  if (!row) return null;
  const connection = {
    id: String(row.id),
    orgId: row.org_id,
    realmId: row.realm_id,
    companyName: row.company_name,
    environment: row.environment,
    connectedByUserId: row.connected_by_user_id ? String(row.connected_by_user_id) : null,
    accountingScopeGranted: Boolean(row.accounting_scope_granted),
    openidScopeGranted: Boolean(row.openid_scope_granted),
    accessTokenExpiresAt: row.access_token_expires_at,
    refreshTokenRollingExpiresAt: row.refresh_token_rolling_expires_at,
    refreshTokenHardExpiresAt: row.refresh_token_hard_expires_at,
    lastRefreshAt: row.last_refresh_at,
    lastSuccessfulSync: row.last_successful_sync,
    lastWebhookReceivedAt: row.last_webhook_received_at,
    lastCdcRunAt: row.last_cdc_run_at,
    disconnectedAt: row.disconnected_at,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  if (includeDecryptedTokens) {
    connection.accessToken = row.access_token_encrypted ? decryptQboSecret(row.access_token_encrypted) : "";
    connection.refreshToken = row.refresh_token_encrypted ? decryptQboSecret(row.refresh_token_encrypted) : "";
  }
  return connection;
}

function mapSyncRun(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    orgId: row.org_id,
    realmId: row.realm_id,
    jobType: row.job_type,
    status: row.status,
    entityTypes: row.entity_types || [],
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    requestedByUserId: row.requested_by_user_id ? String(row.requested_by_user_id) : null,
    source: row.source,
    objectCount: asNumber(row.object_count),
    errorMessage: row.error_message,
    metadata: row.metadata_json || {},
    createdAt: row.created_at,
  };
}

function mapTransaction(row) {
  if (!row) return null;
  const postingDirection = qboTransactionPostingDirection(row.entity_type, row.total_amount);
  return {
    id: String(row.id),
    realmId: row.realm_id,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    txnDate: asDateOnly(row.txn_date),
    currency: row.currency,
    dueDate: asDateOnly(row.due_date),
    docNumber: row.doc_number,
    vendorId: row.vendor_id,
    vendorName: row.vendor_name || null,
    customerId: row.customer_id,
    customerName: row.customer_name || null,
    accountId: row.account_id,
    totalAmount: asNumber(row.total_amount),
    openBalance: asNumber(row.open_balance),
    paidStatus: row.paid_status,
    postingStatus: row.posting_status,
    arApSide: row.ar_ap_side,
    cashImpactSide: row.cash_impact_side,
    postingSide: postingDirection.side,
    postingAccount: postingDirection.account,
    localProjectId: row.local_project_id,
    receiptStatus: row.receipt_status,
    approvalStatus: row.approval_status,
    suspiciousStatus: row.suspicious_status,
    missingDataStatus: row.missing_data_status,
    source: row.mirror_source || row.source || null,
    privateNote: row.private_note || null,
    memo: row.memo || null,
    lastUpdatedTime: row.last_updated_time,
  };
}

function mapAttentionItem(row) {
  if (!row) return null;
  return {
    id: `${row.kind}:${row.source_id}`,
    kind: row.kind,
    priority: asNumber(row.priority),
    title: row.title,
    detail: row.detail,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    transactionId: row.transaction_id ? String(row.transaction_id) : null,
    approvalId: row.approval_id ? String(row.approval_id) : null,
    amount: asNumber(row.amount),
    dueDate: row.due_date,
    status: row.status,
    createdAt: row.created_at,
  };
}

function mapListEntity(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    realmId: row.realm_id,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    displayName: row.display_name,
    name: row.name,
    fullyQualifiedName: row.fully_qualified_name,
    active: Boolean(row.active),
    type: row.entity_subtype || row.entity_type_label,
    email: row.email,
    phone: row.phone,
    balance: asNumber(row.balance),
    taxable: row.taxable === null || row.taxable === undefined ? null : Boolean(row.taxable),
    parentRefId: row.parent_ref_id,
    currency: row.currency,
    lastUpdatedTime: row.last_updated_time,
  };
}

function mapAccountInsight(row) {
  if (!row) return null;
  const mapping = row.mapping_id
    ? {
        id: String(row.mapping_id),
        localCategory: row.local_category,
        jobCostRelevant: Boolean(row.job_cost_relevant),
        requiresReceipt: Boolean(row.requires_receipt),
        requiresJobAssignment: Boolean(row.requires_job_assignment),
        suspiciousIfUncategorized: Boolean(row.suspicious_if_uncategorized),
        updatedAt: row.mapping_updated_at,
      }
    : null;
  const transactionCount = asNumber(row.header_transaction_count) + asNumber(row.line_transaction_count);
  const lineCount = asNumber(row.line_count);
  const missingReceipts = asNumber(row.missing_receipts);
  const unassignedJobs = asNumber(row.unassigned_jobs);
  const suspiciousCount = asNumber(row.suspicious_count);
  const missingLineCustomer = asNumber(row.missing_line_customer);
  const missingLineClass = asNumber(row.missing_line_class);
  const missingLineDepartment = asNumber(row.missing_line_department);
  const needsMapping = ["Expense", "Cost of Goods Sold", "Other Expense", "Income"].includes(row.account_type || "") && !mapping?.localCategory;
  const usageWarnings = [
    !row.active ? "inactive" : null,
    missingReceipts ? "missing_receipts" : null,
    unassignedJobs ? "unassigned_jobs" : null,
    suspiciousCount ? "suspicious_usage" : null,
    missingLineCustomer ? "missing_line_job" : null,
    (missingLineClass || missingLineDepartment) ? "missing_line_tracking" : null,
    needsMapping ? "missing_local_category" : null,
    mapping?.suspiciousIfUncategorized && !mapping?.localCategory ? "uncategorized_watch" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    qboId: row.qbo_id,
    displayName: row.display_name,
    name: row.name,
    fullyQualifiedName: row.fully_qualified_name,
    active: Boolean(row.active),
    accountType: row.account_type || null,
    accountSubType: row.account_subtype || null,
    balance: asNumber(row.balance),
    currency: row.currency,
    lastUpdatedTime: row.last_updated_time,
    localCategory: mapping?.localCategory || null,
    mapping,
    usage: {
      transactionCount,
      headerTransactionCount: asNumber(row.header_transaction_count),
      lineTransactionCount: asNumber(row.line_transaction_count),
      lineCount,
      transactionAmount: asNumber(row.header_amount),
      lineAmount: asNumber(row.line_amount),
      missingReceipts,
      unassignedJobs,
      suspiciousCount,
      missingLineCustomer,
      missingLineClass,
      missingLineDepartment,
    },
    controls: {
      jobCostRelevant: Boolean(mapping?.jobCostRelevant),
      requiresReceipt: Boolean(mapping?.requiresReceipt),
      requiresJobAssignment: Boolean(mapping?.requiresJobAssignment),
      suspiciousIfUncategorized: Boolean(mapping?.suspiciousIfUncategorized),
      needsMapping,
      usageWarnings,
    },
  };
}

function mapCustomerProjectInsight(row) {
  if (!row) return null;
  const revenue = asNumber(row.revenue_amount);
  const lineCostCount = asNumber(row.line_cost_count);
  const costs = lineCostCount ? asNumber(row.line_cost_amount) : asNumber(row.cost_amount);
  const margin = revenue - costs;
  const localJobs = Array.isArray(row.local_jobs) ? row.local_jobs : [];
  const openInvoices = asNumber(row.open_invoice_count);
  const overdueInvoices = asNumber(row.overdue_invoice_count);
  const estimates = asNumber(row.estimate_count);
  const expenses = lineCostCount || asNumber(row.expense_count);
  const missingJobLinks = asNumber(row.missing_job_link_count);
  const missingReceipts = asNumber(row.missing_receipt_count);
  const suspiciousCount = asNumber(row.suspicious_count);
  const usageWarnings = [
    !row.active ? "inactive" : null,
    overdueInvoices ? "overdue_invoices" : null,
    openInvoices ? "open_invoices" : null,
    margin < 0 ? "negative_margin" : null,
    missingJobLinks ? "missing_job_links" : null,
    missingReceipts ? "missing_receipts" : null,
    suspiciousCount ? "suspicious_activity" : null,
    !localJobs.length && (revenue || costs || estimates || expenses) ? "no_local_job_mapping" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    qboId: row.qbo_id,
    displayName: row.display_name,
    name: row.name,
    fullyQualifiedName: row.fully_qualified_name,
    active: Boolean(row.active),
    balance: asNumber(row.balance),
    email: row.email,
    phone: row.phone,
    parentRefId: row.parent_ref_id,
    currency: row.currency,
    lastUpdatedTime: row.last_updated_time,
    localJobs,
    metrics: {
      transactionCount: asNumber(row.transaction_count) + asNumber(row.line_transaction_count),
      revenue,
      costs,
      margin,
      openInvoices,
      openInvoiceBalance: asNumber(row.open_invoice_balance),
      overdueInvoices,
      payments: asNumber(row.payment_count),
      paymentAmount: asNumber(row.payment_amount),
      estimates,
      estimateAmount: asNumber(row.estimate_amount),
      expenses,
      expenseAmount: asNumber(row.cost_amount),
      lineCostAmount: asNumber(row.line_cost_amount),
      receiptEvidenceCount: asNumber(row.receipt_evidence_count),
      missingReceipts,
      missingJobLinks,
      suspiciousCount,
      lineCount: asNumber(row.line_count),
      lastActivityAt: row.last_activity_at || null,
    },
    controls: {
      hasLocalJobMapping: localJobs.length > 0,
      needsJobLink: missingJobLinks > 0 || (!localJobs.length && (revenue || costs || estimates || expenses)),
      usageWarnings,
    },
  };
}

function mapVendorPayablesInsight(row) {
  if (!row) return null;
  const openBills = asNumber(row.open_bill_count);
  const overdueBills = asNumber(row.overdue_bill_count);
  const billsDueSoon = asNumber(row.bills_due_soon_count);
  const missingReceipts = asNumber(row.missing_receipt_count);
  const unassignedJobs = asNumber(row.unassigned_job_count);
  const suspiciousCount = asNumber(row.suspicious_count);
  const duplicateCandidates = asNumber(row.duplicate_candidate_count);
  const openCredits = asNumber(row.open_vendor_credit_count);
  const prior30Spend = asNumber(row.prior_30_spend);
  const last30Spend = asNumber(row.last_30_spend);
  const spendTrendAmount = last30Spend - prior30Spend;
  const usageWarnings = [
    !row.active ? "inactive" : null,
    overdueBills ? "overdue_bills" : null,
    billsDueSoon ? "bills_due_soon" : null,
    openBills ? "open_bills" : null,
    openCredits ? "open_credits" : null,
    missingReceipts ? "missing_receipts" : null,
    unassignedJobs ? "unassigned_jobs" : null,
    suspiciousCount ? "suspicious_activity" : null,
    duplicateCandidates ? "duplicate_candidates" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    qboId: row.qbo_id,
    displayName: row.display_name,
    name: row.name,
    fullyQualifiedName: row.fully_qualified_name,
    active: Boolean(row.active),
    balance: asNumber(row.balance),
    email: row.email,
    phone: row.phone,
    currency: row.currency,
    lastUpdatedTime: row.last_updated_time,
    metrics: {
      transactionCount: asNumber(row.transaction_count),
      totalSpend: asNumber(row.total_spend),
      last30Spend,
      prior30Spend,
      spendTrendAmount,
      openBills,
      openBillBalance: asNumber(row.open_bill_balance),
      overdueBills,
      billsDueSoon,
      billCount: asNumber(row.bill_count),
      purchaseCount: asNumber(row.purchase_count),
      purchaseAmount: asNumber(row.purchase_amount),
      purchaseOrderCount: asNumber(row.purchase_order_count),
      purchaseOrderAmount: asNumber(row.purchase_order_amount),
      paymentCount: asNumber(row.payment_count),
      paymentAmount: asNumber(row.payment_amount),
      vendorCreditCount: asNumber(row.vendor_credit_count),
      vendorCreditAmount: asNumber(row.vendor_credit_amount),
      openCredits,
      missingReceipts,
      receiptEvidenceCount: asNumber(row.receipt_evidence_count),
      unassignedJobs,
      localJobCount: asNumber(row.local_job_count),
      suspiciousCount,
      duplicateCandidates,
      lastActivityAt: row.last_activity_at || null,
    },
    controls: {
      hasJobUsage: asNumber(row.local_job_count) > 0,
      needsReceiptCleanup: missingReceipts > 0,
      needsJobAssignment: unassignedJobs > 0,
      needsPayablesReview: openBills > 0 || overdueBills > 0 || billsDueSoon > 0 || openCredits > 0,
      usageWarnings,
    },
  };
}

function mapSalesReceivableInsight(row) {
  if (!row) return null;
  const entityType = row.entity_type;
  const openBalance = asNumber(row.open_balance);
  const totalAmount = asNumber(row.total_amount);
  const lineCount = asNumber(row.line_count);
  const missingLineCustomer = asNumber(row.missing_line_customer);
  const missingLineItem = asNumber(row.missing_line_item);
  const missingLineClass = asNumber(row.missing_line_class);
  const missingLineDepartment = asNumber(row.missing_line_department);
  const missingJobLink = ["Invoice", "Estimate"].includes(entityType) && !row.local_project_id;
  const overdue = entityType === "Invoice" && row.paid_status === "open" && row.due_date && new Date(row.due_date) < new Date(new Date().toISOString().slice(0, 10));
  const unappliedPayment = entityType === "Payment" && openBalance !== 0;
  const openCredit = ["CreditMemo", "RefundReceipt"].includes(entityType) && openBalance !== 0;
  const usageWarnings = [
    overdue ? "overdue_invoice" : null,
    entityType === "Invoice" && row.paid_status === "open" ? "open_invoice" : null,
    entityType === "Estimate" && row.paid_status !== "closed" && row.paid_status !== "accepted" ? "open_estimate" : null,
    unappliedPayment ? "unapplied_payment" : null,
    openCredit ? "open_credit" : null,
    !row.customer_id ? "missing_customer" : null,
    missingJobLink ? "missing_job_link" : null,
    missingLineCustomer ? "line_missing_customer" : null,
    missingLineItem ? "line_missing_item" : null,
    (missingLineClass || missingLineDepartment) ? "line_missing_tracking" : null,
    row.suspicious_status === "flagged" || row.suspicious_status === "needs_review" ? "suspicious" : null,
    row.approval_status === "pending" || row.approval_status === "required" ? "approval_pending" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    entityType,
    qboId: row.qbo_id,
    docNumber: row.doc_number,
    txnDate: row.txn_date,
    dueDate: row.due_date,
    customerId: row.customer_id,
    customerName: row.customer_name || null,
    localProjectId: row.local_project_id,
    totalAmount,
    openBalance,
    paidStatus: row.paid_status,
    postingStatus: row.posting_status,
    approvalStatus: row.approval_status,
    suspiciousStatus: row.suspicious_status,
    missingDataStatus: row.missing_data_status,
    paymentMethodId: row.payment_method_id,
    memo: row.memo || row.private_note || null,
    lastUpdatedTime: row.last_updated_time,
    lines: {
      count: lineCount,
      amount: asNumber(row.line_amount),
      missingCustomer: missingLineCustomer,
      missingItem: missingLineItem,
      missingClass: missingLineClass,
      missingDepartment: missingLineDepartment,
    },
    controls: {
      overdue,
      openInvoice: entityType === "Invoice" && row.paid_status === "open",
      openEstimate: entityType === "Estimate" && row.paid_status !== "closed" && row.paid_status !== "accepted",
      unappliedPayment,
      openCredit,
      missingJobLink,
      usageWarnings,
    },
  };
}

function mapApOperationInsight(row) {
  if (!row) return null;
  const entityType = row.entity_type;
  const openBalance = asNumber(row.open_balance);
  const totalAmount = asNumber(row.total_amount);
  const lineCount = asNumber(row.line_count);
  const missingLineAccount = asNumber(row.missing_line_account);
  const missingLineCustomer = asNumber(row.missing_line_customer);
  const missingLineItem = asNumber(row.missing_line_item);
  const missingLineClass = asNumber(row.missing_line_class);
  const missingLineDepartment = asNumber(row.missing_line_department);
  const duplicateCandidate = asNumber(row.duplicate_count) > 1;
  const overdue = entityType === "Bill" && row.paid_status === "open" && row.due_date && new Date(row.due_date) < new Date(new Date().toISOString().slice(0, 10));
  const dueSoon = entityType === "Bill" && row.paid_status === "open" && row.due_date && !overdue && new Date(row.due_date) <= new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const openPurchaseOrder = entityType === "PurchaseOrder" && row.paid_status !== "closed" && row.paid_status !== "paid";
  const openVendorCredit = entityType === "VendorCredit" && openBalance !== 0;
  const highAmount = Math.abs(totalAmount) >= 1000;
  const roundAmount = Math.abs(totalAmount) >= 100 && Math.abs(totalAmount) % 100 === 0;
  const usageWarnings = [
    overdue ? "overdue_bill" : null,
    dueSoon ? "due_soon" : null,
    entityType === "Bill" && row.paid_status === "open" ? "open_bill" : null,
    openPurchaseOrder ? "open_purchase_order" : null,
    openVendorCredit ? "open_vendor_credit" : null,
    !row.vendor_id && ["Bill", "Purchase", "PurchaseOrder", "VendorCredit", "BillPayment"].includes(entityType) ? "missing_vendor" : null,
    row.receipt_status === "missing" || row.receipt_status === "required" ? "missing_receipt" : null,
    !row.local_project_id && ["Bill", "Purchase", "PurchaseOrder"].includes(entityType) ? "missing_job_link" : null,
    missingLineAccount ? "line_missing_account" : null,
    missingLineCustomer ? "line_missing_job" : null,
    missingLineItem ? "line_missing_item" : null,
    (missingLineClass || missingLineDepartment) ? "line_missing_tracking" : null,
    duplicateCandidate ? "duplicate_candidate" : null,
    row.suspicious_status === "flagged" || row.suspicious_status === "needs_review" ? "suspicious" : null,
    row.approval_status === "pending" || row.approval_status === "required" ? "approval_pending" : null,
    highAmount ? "high_amount" : null,
    roundAmount ? "round_amount" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    entityType,
    qboId: row.qbo_id,
    docNumber: row.doc_number,
    txnDate: row.txn_date,
    dueDate: row.due_date,
    vendorId: row.vendor_id,
    vendorName: row.vendor_name || null,
    customerId: row.customer_id,
    customerName: row.customer_name || null,
    accountId: row.account_id,
    accountName: row.account_name || null,
    paymentMethodId: row.payment_method_id,
    localProjectId: row.local_project_id,
    totalAmount,
    openBalance,
    paidStatus: row.paid_status,
    receiptStatus: row.receipt_status,
    approvalStatus: row.approval_status,
    suspiciousStatus: row.suspicious_status,
    missingDataStatus: row.missing_data_status,
    cashImpactSide: row.cash_impact_side,
    memo: row.memo || row.private_note || null,
    lastUpdatedTime: row.last_updated_time,
    lines: {
      count: lineCount,
      amount: asNumber(row.line_amount),
      missingAccount: missingLineAccount,
      missingCustomer: missingLineCustomer,
      missingItem: missingLineItem,
      missingClass: missingLineClass,
      missingDepartment: missingLineDepartment,
    },
    controls: {
      overdue,
      dueSoon,
      openBill: entityType === "Bill" && row.paid_status === "open",
      openPurchaseOrder,
      openVendorCredit,
      duplicateCandidate,
      highAmount,
      roundAmount,
      usageWarnings,
    },
  };
}

function nestedPayloadRef(payload = {}, paths = []) {
  for (const path of paths) {
    const value = path.split(".").reduce((current, key) => current?.[key], payload);
    if (value?.value) return String(value.value);
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function countLinkedTransactions(payload = {}) {
  const lines = Array.isArray(payload.Line) ? payload.Line : [];
  return lines.reduce((count, line) => count + (Array.isArray(line.LinkedTxn) ? line.LinkedTxn.length : 0), 0);
}

function mapCashMovementInsight(row) {
  if (!row) return null;
  const entityType = row.entity_type;
  const payload = row.payload_json || {};
  const totalAmount = asNumber(row.total_amount);
  const lineCount = asNumber(row.line_count);
  const missingLineAccount = asNumber(row.missing_line_account);
  const missingLineCustomer = asNumber(row.missing_line_customer);
  const missingLineItem = asNumber(row.missing_line_item);
  const missingLineClass = asNumber(row.missing_line_class);
  const missingLineDepartment = asNumber(row.missing_line_department);
  const duplicateCandidate = asNumber(row.duplicate_count) > 1;
  const linkedTransactionCount = countLinkedTransactions(payload);
  const sourceAccountId = row.account_id || row.source_account_id || nestedPayloadRef(payload, [
    "AccountRef",
    "FromAccountRef",
    "CheckPayment.BankAccountRef",
    "CreditCardPayment.CCAccountRef",
  ]);
  const destinationAccountId = row.destination_account_id || nestedPayloadRef(payload, [
    "DepositToAccountRef",
    "ToAccountRef",
    "CreditCardPayment.BankAccountRef",
  ]);
  const cashImpactSide = entityType === "Transfer" ? "internal" : row.cash_impact_side;
  const missingBankAccount = !sourceAccountId && !destinationAccountId;
  const highAmount = Math.abs(totalAmount) >= 1000;
  const roundAmount = Math.abs(totalAmount) >= 100 && Math.abs(totalAmount) % 100 === 0;
  const unmatchedDeposit = entityType === "Deposit" && linkedTransactionCount === 0;
  const usageWarnings = [
    entityType === "Transfer" ? "internal_transfer" : null,
    unmatchedDeposit ? "unmatched_deposit" : null,
    missingBankAccount ? "missing_bank_account" : null,
    entityType === "Payment" && !row.customer_id ? "missing_customer" : null,
    ["BillPayment", "Purchase", "RefundReceipt"].includes(entityType) && !row.vendor_id ? "missing_vendor" : null,
    ["Purchase", "RefundReceipt"].includes(entityType) && (row.receipt_status === "missing" || row.receipt_status === "required") ? "missing_receipt" : null,
    missingLineAccount ? "line_missing_account" : null,
    missingLineCustomer ? "line_missing_job" : null,
    missingLineItem ? "line_missing_item" : null,
    (missingLineClass || missingLineDepartment) ? "line_missing_tracking" : null,
    duplicateCandidate ? "duplicate_candidate" : null,
    row.suspicious_status === "flagged" || row.suspicious_status === "needs_review" ? "suspicious" : null,
    row.approval_status === "pending" || row.approval_status === "required" ? "approval_pending" : null,
    highAmount ? "high_amount" : null,
    roundAmount ? "round_amount" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    entityType,
    qboId: row.qbo_id,
    docNumber: row.doc_number,
    txnDate: row.txn_date,
    vendorId: row.vendor_id,
    vendorName: row.vendor_name || null,
    customerId: row.customer_id,
    customerName: row.customer_name || null,
    accountId: row.account_id,
    accountName: row.account_name || null,
    sourceAccountId,
    destinationAccountId,
    paymentMethodId: row.payment_method_id,
    totalAmount,
    openBalance: asNumber(row.open_balance),
    paidStatus: row.paid_status,
    receiptStatus: row.receipt_status,
    approvalStatus: row.approval_status,
    suspiciousStatus: row.suspicious_status,
    missingDataStatus: row.missing_data_status,
    cashImpactSide,
    memo: row.memo || row.private_note || null,
    lastUpdatedTime: row.last_updated_time,
    lines: {
      count: lineCount,
      amount: asNumber(row.line_amount),
      missingAccount: missingLineAccount,
      missingCustomer: missingLineCustomer,
      missingItem: missingLineItem,
      missingClass: missingLineClass,
      missingDepartment: missingLineDepartment,
      linkedTransactionCount,
    },
    controls: {
      inflow: cashImpactSide === "inflow",
      outflow: cashImpactSide === "outflow",
      internalTransfer: entityType === "Transfer" || cashImpactSide === "internal",
      unmatchedDeposit,
      missingBankAccount,
      duplicateCandidate,
      highAmount,
      roundAmount,
      usageWarnings,
    },
  };
}

function itemPayloadNumber(payload = {}, keys = [], fallback = 0) {
  for (const key of keys) {
    const value = payload?.[key];
    if (value !== undefined && value !== null && value !== "") return asNumber(value);
  }
  return fallback;
}

function itemPayloadRef(payload = {}, keys = []) {
  for (const key of keys) {
    const value = payload?.[key];
    if (value?.value) return String(value.value);
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function mapItemServiceInsight(row) {
  if (!row) return null;
  const payload = row.raw_json || {};
  const salesPrice = itemPayloadNumber(payload, ["UnitPrice"], null);
  const purchaseCost = itemPayloadNumber(payload, ["PurchaseCost"], null);
  const quantityOnHand = itemPayloadNumber(payload, ["QtyOnHand"], null);
  const incomeAccountId = itemPayloadRef(payload, ["IncomeAccountRef"]);
  const expenseAccountId = itemPayloadRef(payload, ["ExpenseAccountRef", "COGSAccountRef"]);
  const assetAccountId = itemPayloadRef(payload, ["AssetAccountRef"]);
  const salesLineCount = asNumber(row.sales_line_count);
  const purchaseLineCount = asNumber(row.purchase_line_count);
  const totalLineCount = asNumber(row.line_count);
  const missingCustomer = asNumber(row.missing_customer);
  const missingClass = asNumber(row.missing_class);
  const missingDepartment = asNumber(row.missing_department);
  const missingBillable = asNumber(row.missing_billable);
  const revenueAmount = asNumber(row.revenue_amount);
  const costAmount = asNumber(row.cost_amount);
  const margin = revenueAmount - costAmount;
  const itemType = row.item_type || row.item_subtype || null;
  const isInventory = itemType === "Inventory" || payload.Type === "Inventory" || payload.TrackQtyOnHand === true;
  const usageWarnings = [
    !row.active ? "inactive" : null,
    !incomeAccountId && salesLineCount ? "missing_income_account" : null,
    !expenseAccountId && purchaseLineCount ? "missing_expense_account" : null,
    isInventory && !assetAccountId ? "missing_asset_account" : null,
    purchaseLineCount && !purchaseCost ? "missing_cost" : null,
    salesLineCount && !salesPrice ? "missing_sales_price" : null,
    missingCustomer ? "line_missing_job" : null,
    (missingClass || missingDepartment) ? "line_missing_tracking" : null,
    missingBillable ? "line_missing_billable" : null,
    margin < 0 ? "negative_margin" : null,
    isInventory && quantityOnHand !== null && quantityOnHand <= 0 ? "inventory_zero_or_negative" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    qboId: row.qbo_id,
    displayName: row.display_name,
    name: row.name,
    fullyQualifiedName: row.fully_qualified_name,
    active: Boolean(row.active),
    description: payload.Description || null,
    category: payload.ParentRef?.name || null,
    sku: payload.Sku || null,
    itemType,
    itemSubType: row.item_subtype || null,
    taxable: row.taxable === null || row.taxable === undefined ? null : Boolean(row.taxable),
    parentRefId: row.parent_ref_id,
    lastUpdatedTime: row.last_updated_time,
    accounts: {
      incomeAccountId,
      expenseAccountId,
      assetAccountId,
    },
    pricing: {
      salesPrice,
      purchaseCost,
      quantityOnHand,
      inventoryStartDate: payload.InvStartDate || null,
    },
    usage: {
      lineCount: totalLineCount,
      transactionCount: asNumber(row.transaction_count),
      salesLineCount,
      purchaseLineCount,
      estimateLineCount: asNumber(row.estimate_line_count),
      invoiceLineCount: asNumber(row.invoice_line_count),
      billLineCount: asNumber(row.bill_line_count),
      purchaseOrderLineCount: asNumber(row.purchase_order_line_count),
      quantity: asNumber(row.quantity),
      revenueAmount,
      costAmount,
      margin,
      missingCustomer,
      missingClass,
      missingDepartment,
      missingBillable,
      localJobCount: asNumber(row.local_job_count),
    },
    controls: {
      inventory: isInventory,
      usedInSales: salesLineCount > 0,
      usedInPurchasing: purchaseLineCount > 0,
      missingAccountMapping: (!incomeAccountId && salesLineCount > 0) || (!expenseAccountId && purchaseLineCount > 0) || (isInventory && !assetAccountId),
      missingCost: purchaseLineCount > 0 && !purchaseCost,
      usageWarnings,
    },
  };
}

function timeActivityHours(payload = {}) {
  const hours = itemPayloadNumber(payload, ["Hours"]);
  const minutes = itemPayloadNumber(payload, ["Minutes"]);
  if (hours || minutes) return hours + (minutes / 60);
  const duration = itemPayloadNumber(payload, ["Duration"]);
  return duration > 0 ? duration / 3600 : 0;
}

function mapEmployeeLaborInsight(row) {
  if (!row) return null;
  const payload = row.raw_json || {};
  const timeCount = asNumber(row.time_count);
  const transactionCount = asNumber(row.transaction_count);
  const timeHours = asNumber(row.time_hours);
  const missingJob = asNumber(row.missing_job);
  const missingItem = asNumber(row.missing_item);
  const unbilled = asNumber(row.unbilled_count);
  const laborAmount = asNumber(row.labor_amount);
  const usageWarnings = [
    !row.active ? "inactive" : null,
    timeCount === 0 ? "no_time_activity" : null,
    !row.local_employee_count ? "missing_internal_mapping" : null,
    missingJob ? "time_missing_job" : null,
    missingItem ? "time_missing_service_item" : null,
    unbilled ? "time_not_billed" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    qboId: row.qbo_id,
    displayName: row.display_name,
    name: row.name,
    active: Boolean(row.active),
    email: row.email,
    phone: row.phone,
    employeeNumber: payload.EmployeeNumber || payload.EmployeeNo || null,
    title: payload.Title || payload.JobTitle || null,
    lastUpdatedTime: row.last_updated_time,
    time: {
      count: timeCount,
      hours: timeHours,
      billable: asNumber(row.billable_count),
      nonBillable: asNumber(row.non_billable_count),
      unbilled,
      missingJob,
      missingItem,
      customerCount: asNumber(row.customer_count),
      itemCount: asNumber(row.item_count),
      laborAmount,
    },
    transactions: {
      count: transactionCount,
      totalAmount: asNumber(row.transaction_amount),
      localEmployeeMappings: asNumber(row.local_employee_count),
    },
    controls: {
      hasTimeActivity: timeCount > 0,
      missingInternalMapping: !row.local_employee_count,
      needsCleanup: Boolean(missingJob || missingItem || unbilled || !row.local_employee_count),
      usageWarnings,
    },
  };
}

function mapTimeLaborInsight(row) {
  if (!row) return null;
  const payload = row.payload_json || {};
  const employeeRefId = itemPayloadRef(payload, ["EmployeeRef"]);
  const vendorRefId = itemPayloadRef(payload, ["VendorRef"]);
  const customerRefId = itemPayloadRef(payload, ["CustomerRef"]);
  const itemRefId = itemPayloadRef(payload, ["ItemRef"]);
  const classRefId = itemPayloadRef(payload, ["ClassRef"]);
  const departmentRefId = itemPayloadRef(payload, ["DepartmentRef"]);
  const billableStatus = payload.BillableStatus || payload.Billable || row.status || null;
  const hours = asNumber(row.time_hours) || timeActivityHours(payload);
  const hourlyRate = itemPayloadNumber(payload, ["HourlyRate", "Rate"]);
  const laborAmount = asNumber(row.labor_amount) || (hours * hourlyRate);
  const missingEmployee = !employeeRefId && !vendorRefId;
  const missingJob = !customerRefId;
  const missingItem = !itemRefId;
  const unbilled = billableStatus === "Billable";
  const usageWarnings = [
    row.deleted ? "deleted" : null,
    missingEmployee ? "missing_employee_or_vendor" : null,
    missingJob ? "missing_job" : null,
    missingItem ? "missing_service_item" : null,
    !billableStatus ? "missing_billable_status" : null,
    unbilled ? "not_billed" : null,
    laborAmount === 0 && hours > 0 ? "missing_cost_rate" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    qboId: row.qbo_id,
    txnDate: row.txn_date || payload.TxnDate || null,
    displayName: row.display_name || payload.Description || `TimeActivity ${row.qbo_id}`,
    employeeRefId,
    employeeName: row.employee_name || itemPayloadRef(payload, ["EmployeeRef"]) || null,
    vendorRefId,
    vendorName: row.vendor_name || itemPayloadRef(payload, ["VendorRef"]) || null,
    customerRefId,
    customerName: row.customer_name || itemPayloadRef(payload, ["CustomerRef"]) || null,
    itemRefId,
    itemName: row.item_name || itemPayloadRef(payload, ["ItemRef"]) || null,
    classRefId,
    className: row.class_name || null,
    departmentRefId,
    departmentName: row.department_name || null,
    description: payload.Description || row.display_name || "",
    billableStatus,
    taxable: payload.Taxable === undefined ? null : Boolean(payload.Taxable),
    hours,
    hourlyRate,
    laborAmount,
    deleted: Boolean(row.deleted),
    lastUpdatedTime: row.last_updated_time,
    lastSyncedAt: row.last_synced_at,
    controls: {
      missingEmployee,
      missingJob,
      missingItem,
      unbilled,
      usageWarnings,
    },
  };
}

function mapJournalEntryInsight(row) {
  if (!row) return null;
  const totalAmount = asNumber(row.total_amount);
  const absoluteLineAmount = asNumber(row.absolute_line_amount);
  const lineCount = asNumber(row.line_count);
  const missingLineAccount = asNumber(row.missing_line_account);
  const missingLineCustomer = asNumber(row.missing_line_customer);
  const missingLineClass = asNumber(row.missing_line_class);
  const missingLineDepartment = asNumber(row.missing_line_department);
  const revenueLineCount = asNumber(row.revenue_line_count);
  const jobCostLineCount = asNumber(row.job_cost_line_count);
  const highAmount = Math.max(Math.abs(totalAmount), absoluteLineAmount) >= 1000;
  const oldPeriod = row.txn_date && new Date(row.txn_date) < new Date(new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
  const usageWarnings = [
    highAmount ? "large_manual_adjustment" : null,
    oldPeriod ? "old_period_adjustment" : null,
    revenueLineCount ? "revenue_impact" : null,
    jobCostLineCount ? "job_cost_impact" : null,
    !row.memo && !row.private_note ? "missing_memo" : null,
    missingLineAccount ? "line_missing_account" : null,
    missingLineCustomer ? "line_missing_job" : null,
    (missingLineClass || missingLineDepartment) ? "line_missing_tracking" : null,
    row.suspicious_status === "flagged" || row.suspicious_status === "needs_review" ? "suspicious" : null,
    row.approval_status === "pending" || row.approval_status === "required" ? "approval_pending" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    qboId: row.qbo_id,
    docNumber: row.doc_number,
    txnDate: row.txn_date,
    totalAmount,
    memo: row.memo || row.private_note || null,
    postingStatus: row.posting_status,
    approvalStatus: row.approval_status,
    suspiciousStatus: row.suspicious_status,
    missingDataStatus: row.missing_data_status,
    lastUpdatedTime: row.last_updated_time,
    lines: {
      count: lineCount,
      absoluteAmount: absoluteLineAmount,
      accountCount: asNumber(row.account_count),
      revenueLineCount,
      jobCostLineCount,
      missingAccount: missingLineAccount,
      missingCustomer: missingLineCustomer,
      missingClass: missingLineClass,
      missingDepartment: missingLineDepartment,
    },
    controls: {
      accountantReviewRequired: true,
      highAmount,
      oldPeriod,
      revenueImpact: revenueLineCount > 0,
      jobCostImpact: jobCostLineCount > 0,
      lineGaps: Boolean(missingLineAccount || missingLineCustomer || missingLineClass || missingLineDepartment),
      usageWarnings,
    },
  };
}

function firstPayloadValue(payload = {}, keys = []) {
  for (const key of keys) {
    const value = key.split(".").reduce((current, part) => current?.[part], payload);
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return null;
}

function mapBudgetInsight(row) {
  if (!row) return null;
  const payload = row.payload_json || {};
  const budgetAmount = asNumber(row.budget_amount);
  const actualAmount = asNumber(row.actual_amount);
  const varianceAmount = budgetAmount && actualAmount ? budgetAmount - actualAmount : 0;
  const detailCount = asNumber(row.detail_count);
  const accountCount = asNumber(row.account_count);
  const customerCount = asNumber(row.customer_count);
  const classCount = asNumber(row.class_count);
  const departmentCount = asNumber(row.department_count);
  const overBudget = Boolean(budgetAmount && actualAmount && actualAmount > budgetAmount);
  const usageWarnings = [
    row.deleted ? "deleted" : null,
    !row.start_date || !row.end_date ? "missing_budget_period" : null,
    detailCount === 0 ? "missing_budget_detail" : null,
    overBudget ? "over_budget" : null,
    actualAmount === 0 ? "missing_actual_report_context" : null,
    !accountCount ? "missing_account_detail" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    qboId: row.qbo_id,
    displayName: row.display_name || payload.Name || payload.BudgetName || `Budget ${row.qbo_id}`,
    budgetType: payload.BudgetType || payload.BudgetEntryType || row.status || null,
    startDate: row.start_date || payload.StartDate || payload.BudgetStartDate || null,
    endDate: row.end_date || payload.EndDate || payload.BudgetEndDate || null,
    active: row.active === null || row.active === undefined ? null : Boolean(row.active),
    deleted: Boolean(row.deleted),
    lastUpdatedTime: row.last_updated_time,
    lastSyncedAt: row.last_synced_at,
    metrics: {
      budgetAmount,
      actualAmount,
      varianceAmount,
      detailCount,
      accountCount,
      customerCount,
      classCount,
      departmentCount,
      reportName: row.report_name || null,
      reportCreatedAt: row.report_created_at || null,
    },
    controls: {
      overBudget,
      hasClassOrDepartmentBudget: Boolean(classCount || departmentCount),
      hasCustomerBudget: customerCount > 0,
      usageWarnings,
    },
  };
}

function mapRecurringTemplateInsight(row) {
  if (!row) return null;
  const payload = row.payload_json || {};
  const templateAmount = asNumber(row.template_amount);
  const duplicateCandidate = asNumber(row.duplicate_count) > 1;
  const active = row.active === null || row.active === undefined ? payload.Active !== false : Boolean(row.active);
  const nextDate = firstPayloadValue(payload, ["NextDate", "ScheduleInfo.NextDate", "RecurData.NextDate"]);
  const previousDate = firstPayloadValue(payload, ["PreviousDate", "ScheduleInfo.PreviousDate", "RecurData.PreviousDate"]);
  const intervalType = firstPayloadValue(payload, ["IntervalType", "ScheduleInfo.IntervalType", "RecurData.IntervalType"]);
  const interval = firstPayloadValue(payload, ["Interval", "ScheduleInfo.Interval", "RecurData.Interval"]);
  const txnType = payload.TxnType || payload.TransactionType || payload.Type || row.status || null;
  const staleTemplate = active && nextDate && new Date(nextDate) < new Date(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
  const usageWarnings = [
    row.deleted ? "deleted" : null,
    !active ? "inactive" : null,
    duplicateCandidate ? "duplicate_subscription_candidate" : null,
    staleTemplate ? "stale_next_occurrence" : null,
    !nextDate ? "missing_next_occurrence" : null,
    !templateAmount ? "missing_amount" : null,
    !row.vendor_id && ["Bill", "Purchase", "Expense"].includes(String(txnType || "")) ? "missing_vendor" : null,
    !row.customer_id && ["Invoice", "SalesReceipt", "Estimate"].includes(String(txnType || "")) ? "missing_customer" : null,
    row.receipt_required ? "receipt_requirement_review" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    qboId: row.qbo_id,
    displayName: row.display_name || payload.Name || payload.TemplateName || `Recurring ${row.qbo_id}`,
    txnType,
    scheduleType: payload.ScheduleType || payload.RecurringType || null,
    active,
    deleted: Boolean(row.deleted),
    vendorId: row.vendor_id,
    vendorName: row.vendor_name || null,
    customerId: row.customer_id,
    customerName: row.customer_name || null,
    accountId: row.account_id,
    accountName: row.account_name || null,
    lastUpdatedTime: row.last_updated_time,
    lastSyncedAt: row.last_synced_at,
    schedule: {
      nextDate,
      previousDate,
      intervalType,
      interval,
    },
    metrics: {
      amount: templateAmount,
      lineCount: asNumber(row.line_count),
      duplicateCount: asNumber(row.duplicate_count),
    },
    controls: {
      duplicateCandidate,
      staleTemplate,
      receiptRequirementReview: Boolean(row.receipt_required),
      usageWarnings,
    },
  };
}

function mapTrackingDimensionInsight(row) {
  if (!row) return null;
  const lineCount = asNumber(row.line_count);
  const missingCustomer = asNumber(row.missing_customer);
  const missingItem = asNumber(row.missing_item);
  const missingTaxCode = asNumber(row.missing_tax_code);
  const revenueAmount = asNumber(row.revenue_amount);
  const costAmount = asNumber(row.cost_amount);
  const usageWarnings = [
    !row.active ? "inactive" : null,
    !lineCount ? "unused" : null,
    missingCustomer ? "lines_missing_job" : null,
    missingItem ? "lines_missing_item" : null,
    missingTaxCode ? "lines_missing_tax_code" : null,
    row.entity_type === "Class" && !row.local_mapping_count ? "missing_internal_mapping" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    displayName: row.display_name,
    name: row.name,
    fullyQualifiedName: row.fully_qualified_name,
    active: Boolean(row.active),
    parentRefId: row.parent_ref_id,
    lastUpdatedTime: row.last_updated_time,
    usage: {
      lineCount,
      transactionCount: asNumber(row.transaction_count),
      amount: asNumber(row.line_amount),
      revenueAmount,
      costAmount,
      margin: revenueAmount - costAmount,
      missingCustomer,
      missingItem,
      missingTaxCode,
      localMappingCount: asNumber(row.local_mapping_count),
    },
    controls: {
      used: lineCount > 0,
      hasInternalMapping: asNumber(row.local_mapping_count) > 0,
      needsCleanup: Boolean(missingCustomer || missingItem || missingTaxCode || (row.entity_type === "Class" && !row.local_mapping_count)),
      usageWarnings,
    },
  };
}

function mapTaxReferenceInsight(row) {
  if (!row) return null;
  const payload = row.raw_json || {};
  const lineCount = asNumber(row.line_count);
  const salesLineCount = asNumber(row.sales_line_count);
  const purchaseLineCount = asNumber(row.purchase_line_count);
  const usageWarnings = [
    !row.active ? "inactive" : null,
    row.entity_type === "TaxCode" && !lineCount ? "unused_tax_code" : null,
    asNumber(row.missing_customer) ? "tax_lines_missing_customer" : null,
    asNumber(row.missing_item) ? "tax_lines_missing_item" : null,
  ].filter(Boolean);

  return {
    id: String(row.id),
    realmId: row.realm_id,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    displayName: row.display_name,
    name: row.name,
    active: Boolean(row.active),
    type: row.entity_type_label || null,
    subType: row.entity_subtype || null,
    taxable: row.taxable === null || row.taxable === undefined ? null : Boolean(row.taxable),
    parentRefId: row.parent_ref_id,
    lastUpdatedTime: row.last_updated_time,
    tax: {
      rateValue: payload.RateValue ?? payload.RateValueSpecified ?? payload.TaxRateValue ?? null,
      agencyRefId: itemPayloadRef(payload, ["TaxAgencyRef", "AgencyRef"]),
      description: payload.Description || payload.Desc || null,
    },
    usage: {
      lineCount,
      transactionCount: asNumber(row.transaction_count),
      salesLineCount,
      purchaseLineCount,
      amount: asNumber(row.line_amount),
      missingCustomer: asNumber(row.missing_customer),
      missingItem: asNumber(row.missing_item),
    },
    controls: {
      used: lineCount > 0,
      humanReviewOnly: true,
      usageWarnings,
    },
  };
}

function mapRawEntity(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    realmId: row.realm_id,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    syncToken: row.sync_token,
    displayName: row.display_name,
    txnDate: row.txn_date,
    docNumber: row.doc_number,
    totalAmount: asNumber(row.total_amount),
    balance: asNumber(row.balance),
    active: row.active === null || row.active === undefined ? null : Boolean(row.active),
    status: row.status,
    deleted: Boolean(row.deleted),
    sparse: Boolean(row.sparse),
    source: row.source,
    createTime: row.create_time,
    lastUpdatedTime: row.last_updated_time,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    lastSyncedAt: row.last_synced_at,
    payload: row.payload_json || {},
  };
}

function mapReportSnapshot(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    orgId: row.org_id,
    realmId: row.realm_id,
    reportName: row.report_name,
    startDate: row.start_date,
    endDate: row.end_date,
    accountingMethod: row.accounting_method,
    currency: row.currency,
    stale: Boolean(row.stale),
    generatedAt: row.generated_at,
    summary: row.summary_json || {},
    source: row.source,
    requestedByUserId: row.requested_by_user_id ? String(row.requested_by_user_id) : null,
    createdAt: row.created_at,
  };
}

function cashPositionFromReports(reportSnapshots = []) {
  const byName = new Map(reportSnapshots.map((snapshot) => [snapshot.reportName, snapshot]));
  const balanceSheet = byName.get("BalanceSheet")?.summary?.metrics || {};
  const cashFlow = byName.get("CashFlow")?.summary?.metrics || {};
  const receivables = byName.get("AgedReceivables")?.summary?.metrics || {};
  const payables = byName.get("AgedPayables")?.summary?.metrics || {};
  return {
    cashAndBank: asNumber(balanceSheet.cashAndBank ?? cashFlow.cashAtEnd),
    cashAtEnd: asNumber(cashFlow.cashAtEnd),
    netCashChange: asNumber(cashFlow.netCashChange),
    totalReceivables: asNumber(receivables.totalReceivables),
    totalPayables: asNumber(payables.totalPayables),
    totalAssets: asNumber(balanceSheet.totalAssets),
    totalLiabilities: asNumber(balanceSheet.totalLiabilities),
    refreshedAt: reportSnapshots[0]?.createdAt || null,
  };
}

function companyProfileFromRaw(row) {
  if (!row) {
    return {
      synced: false,
      companyName: null,
      warnings: ["CompanyInfo has not been mirrored yet."],
    };
  }
  const payload = row?.payload_json || {};
  const address = payload.CompanyAddr || payload.CustomerCommunicationAddr || {};
  return {
    synced: true,
    qboId: payload.Id || row?.qbo_id || null,
    companyName: payload.CompanyName || payload.LegalName || row?.display_name || null,
    legalName: payload.LegalName || null,
    country: payload.Country || address.Country || null,
    email: payload.Email?.Address || payload.CompanyEmailAddr?.Address || null,
    phone: payload.PrimaryPhone?.FreeFormNumber || null,
    website: payload.WebAddr?.URI || null,
    fiscalYearStartMonth: payload.FiscalYearStartMonth || null,
    address: [address.Line1, address.Line2, address.City, address.CountrySubDivisionCode, address.PostalCode]
      .filter(Boolean)
      .join(", "),
    lastUpdatedTime: payload.MetaData?.LastUpdatedTime || row?.last_updated_time || null,
    lastSyncedAt: row?.last_synced_at || null,
  };
}

function booksConfigurationFromRaw(row) {
  if (!row) {
    return {
      synced: false,
      classesEnabled: null,
      locationsEnabled: null,
      itemsEnabled: null,
      inventoryEnabled: null,
      warnings: ["Preferences have not been mirrored yet."],
    };
  }
  const payload = row?.payload_json || {};
  const accounting = payload.AccountingInfoPrefs || {};
  const sales = payload.SalesFormsPrefs || {};
  const purchases = payload.VendorAndPurchasesPrefs || {};
  const products = payload.ProductAndServicesPrefs || {};
  const classesEnabled = Boolean(accounting.ClassTrackingPerTxn || accounting.ClassTrackingPerTxnLine);
  const locationsEnabled = Boolean(accounting.TrackDepartments);
  const itemsEnabled = Boolean(products.ForSales || products.ForPurchase);
  const inventoryEnabled = Boolean(products.QuantityOnHand);
  const warnings = [
    classesEnabled ? null : "Class tracking is not enabled, so job-cost attribution may be less precise.",
    locationsEnabled ? null : "Department/location tracking is not enabled, so branch-level reporting may be limited.",
    itemsEnabled ? null : "Product/service item tracking is not enabled, limiting line-item cost detail.",
  ].filter(Boolean);

  return {
    synced: true,
    qboId: payload.Id || row?.qbo_id || null,
    firstMonthOfFiscalYear: accounting.FirstMonthOfFiscalYear || null,
    customerTerminology: accounting.CustomerTerminology || null,
    classesEnabled,
    locationsEnabled,
    itemsEnabled,
    inventoryEnabled,
    purchaseOrdersEnabled: purchases.PurchaseOrderEnabled === undefined ? null : Boolean(purchases.PurchaseOrderEnabled),
    estimatesEnabled: sales.EstimateMessage === undefined && sales.AllowEstimates === undefined ? null : Boolean(sales.AllowEstimates ?? true),
    warnings,
    lastUpdatedTime: payload.MetaData?.LastUpdatedTime || row?.last_updated_time || null,
    lastSyncedAt: row?.last_synced_at || null,
  };
}

function qboFeatureAvailability({ books = {}, rawEntityCounts = {}, listEntityCounts = {}, reportSnapshots = [], lineCoverage = {} } = {}) {
  const reportNames = new Set(reportSnapshots.map((snapshot) => snapshot.reportName));
  const feature = ({ id, label, status, detail, source, count = 0 }) => ({
    id,
    label,
    status,
    detail,
    source,
    count: asNumber(count),
  });
  return [
    feature({
      id: "classes",
      label: "Classes",
      status: books.classesEnabled ? (asNumber(listEntityCounts.Class) ? "ready" : "needs_sync") : "disabled",
      detail: books.classesEnabled ? "Class tracking is enabled for job-cost attribution." : "Class tracking is disabled in QuickBooks Preferences.",
      source: "Preferences.AccountingInfoPrefs",
      count: listEntityCounts.Class,
    }),
    feature({
      id: "departments",
      label: "Departments / locations",
      status: books.locationsEnabled ? (asNumber(listEntityCounts.Department) ? "ready" : "needs_sync") : "disabled",
      detail: books.locationsEnabled ? "Department/location tracking is enabled for branch or division reporting." : "Department/location tracking is disabled in QuickBooks Preferences.",
      source: "Preferences.AccountingInfoPrefs",
      count: listEntityCounts.Department,
    }),
    feature({
      id: "items",
      label: "Products and services",
      status: books.itemsEnabled ? (asNumber(listEntityCounts.Item) ? "ready" : "needs_sync") : "disabled",
      detail: books.itemsEnabled ? "Item tracking can support line-level job costing." : "Product/service tracking is disabled or unavailable in Preferences.",
      source: "Preferences.ProductAndServicesPrefs",
      count: listEntityCounts.Item,
    }),
    feature({
      id: "inventory",
      label: "Inventory quantities",
      status: books.inventoryEnabled ? (asNumber(rawEntityCounts.Item) ? "ready" : "needs_sync") : "disabled",
      detail: books.inventoryEnabled ? "Inventory quantity features are enabled." : "Inventory quantity tracking is disabled in QuickBooks Preferences.",
      source: "Preferences.ProductAndServicesPrefs",
      count: rawEntityCounts.Item,
    }),
    feature({
      id: "purchase_orders",
      label: "Purchase orders",
      status: books.purchaseOrdersEnabled === true ? "ready" : books.purchaseOrdersEnabled === false ? "disabled" : "unknown",
      detail: books.purchaseOrdersEnabled === true ? "Purchase orders are enabled for procurement review." : "Purchase order availability was not confirmed from Preferences.",
      source: "Preferences.VendorAndPurchasesPrefs",
      count: rawEntityCounts.PurchaseOrder,
    }),
    feature({
      id: "estimates",
      label: "Estimates",
      status: books.estimatesEnabled === false ? "disabled" : asNumber(rawEntityCounts.Estimate) ? "ready" : "needs_sync",
      detail: books.estimatesEnabled === false ? "Estimates appear disabled in QuickBooks Preferences." : "Estimates can support forecast, conversion, and not-invoiced review.",
      source: "Preferences.SalesFormsPrefs",
      count: rawEntityCounts.Estimate,
    }),
    feature({
      id: "tax",
      label: "Tax codes and rates",
      status: asNumber(listEntityCounts.TaxCode) || asNumber(listEntityCounts.TaxRate) ? (asNumber(lineCoverage.missing_tax_code) ? "limited" : "ready") : "needs_sync",
      detail: "TaxCode and TaxRate mirror coverage supports tax cleanup and line-level tax review.",
      source: "TaxCode/TaxRate mirror",
      count: asNumber(listEntityCounts.TaxCode) + asNumber(listEntityCounts.TaxRate),
    }),
    feature({
      id: "core_reports",
      label: "Core close reports",
      status: ["ProfitAndLoss", "BalanceSheet", "CashFlow", "AgedReceivables", "AgedPayables"].every((name) => reportNames.has(name)) ? "ready" : "needs_refresh",
      detail: "Close readiness expects P&L, balance sheet, cash flow, AR aging, and AP aging snapshots.",
      source: "Report snapshots",
      count: reportNames.size,
    }),
    feature({
      id: "job_costing",
      label: "Job costing",
      status: books.classesEnabled || books.locationsEnabled || asNumber(listEntityCounts.Customer) ? "ready" : "limited",
      detail: "Job costing improves when customers/projects, classes, departments, and line items are mirrored and mapped.",
      source: "Customers/classes/departments/items",
      count: asNumber(listEntityCounts.Customer) + asNumber(listEntityCounts.Class) + asNumber(listEntityCounts.Department),
    }),
  ];
}

function mapApprovalAction(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    orgId: row.org_id,
    aiProposalId: row.ai_proposal_id || null,
    realmId: row.realm_id,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    actionType: row.action_type,
    status: row.status,
    riskLevel: row.risk_level,
    summary: row.summary,
    requestedByUserId: row.requested_by_user_id ? String(row.requested_by_user_id) : null,
    reviewedByUserId: row.reviewed_by_user_id ? String(row.reviewed_by_user_id) : null,
    reviewedAt: row.reviewed_at,
    requestPayload: row.request_payload_json || {},
    resultPayload: row.result_payload_json || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAuditEvent(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    orgId: row.org_id,
    actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
    action: row.action,
    realmId: row.realm_id,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    result: row.result,
    metadata: row.metadata_json || {},
    createdAt: row.created_at,
  };
}

function hoursSince(value) {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return null;
  return (Date.now() - timestamp) / (60 * 60 * 1000);
}

function qboSyncHealthWarnings({ connection, recentSyncRuns = [], recentWebhookEvents = [], configWarnings = [] } = {}) {
  const warnings = [...(configWarnings || [])];
  if (!connection || connection.status !== "connected" || connection.disconnectedAt) {
    warnings.push("QuickBooks is not connected.");
    return warnings;
  }

  if (!connection.lastSuccessfulSync) {
    warnings.push("No successful QuickBooks import or CDC run has completed yet.");
  }
  const cdcAgeHours = hoursSince(connection.lastCdcRunAt);
  if (cdcAgeHours === null) {
    warnings.push("CDC fallback has not completed yet.");
  } else if (cdcAgeHours > 30) {
    warnings.push("CDC fallback has not completed in the last 30 hours.");
  }
  if (!connection.lastWebhookReceivedAt) {
    warnings.push("No QuickBooks webhook notifications have been received yet.");
  }
  if (recentSyncRuns.some((run) => run.status === "failed" || run.status === "blocked")) {
    warnings.push("Recent QuickBooks sync runs failed or were blocked.");
  }
  if (recentWebhookEvents.some((event) => event.signature_valid === false)) {
    warnings.push("Recent QuickBooks webhook events failed signature validation.");
  }
  return [...new Set(warnings)];
}

function mapReceiptEvidence(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    transactionIndexId: row.transaction_index_id ? String(row.transaction_index_id) : null,
    realmId: row.realm_id,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    docNumber: row.doc_number || null,
    txnDate: row.txn_date || null,
    totalAmount: asNumber(row.total_amount),
    vendorName: row.vendor_name || null,
    customerName: row.customer_name || null,
    fileName: row.file_name,
    contentType: row.content_type,
    sizeBytes: asNumber(row.size_bytes),
    blobUrl: row.blob_url,
    blobPathname: row.blob_pathname,
    qboAttachableId: row.qbo_attachable_id,
    uploadToQuickBooksStatus: row.upload_to_quickbooks_status,
    uploadedByUserId: row.uploaded_by_user_id ? String(row.uploaded_by_user_id) : null,
    uploadedAt: row.uploaded_at,
  };
}

function mapTransactionLine(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    transactionIndexId: row.transaction_index_id ? String(row.transaction_index_id) : null,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    qboLineId: row.qbo_line_id,
    lineNum: asNumber(row.line_num),
    description: row.description,
    amount: asNumber(row.amount),
    detailType: row.detail_type,
    postingType: row.posting_type || null,
    accountRefId: row.account_ref_id,
    accountName: row.account_name || null,
    itemRefId: row.item_ref_id,
    itemName: row.item_name || null,
    customerRefId: row.customer_ref_id,
    customerName: row.customer_name || null,
    classRefId: row.class_ref_id,
    className: row.class_name || null,
    departmentRefId: row.department_ref_id,
    departmentName: row.department_name || null,
    projectRefId: row.project_ref_id,
    billableStatus: row.billable_status,
    taxCodeRefId: row.tax_code_ref_id,
    quantity: asNumber(row.quantity),
    unitPrice: asNumber(row.unit_price),
    serviceDate: row.service_date,
    rawLine: row.raw_line_json || {},
  };
}

function mapTransactionNote(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    transactionIndexId: row.transaction_index_id ? String(row.transaction_index_id) : null,
    realmId: row.realm_id,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    noteType: row.note_type,
    body: row.deleted_at ? "This update was deleted." : row.body,
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: row.created_at,
  };
}

function mapClosePeriod(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    periodStart: row.period_start,
    periodEnd: row.period_end,
    status: row.status,
    closedByUserId: row.closed_by_user_id ? String(row.closed_by_user_id) : null,
    closedAt: row.closed_at,
    exceptionsRemaining: asNumber(row.exceptions_remaining),
    notes: row.notes || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapExceptionRule(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    name: row.name,
    description: row.description || "",
    entityTypes: row.entity_types || [],
    condition: row.condition_json || {},
    severity: row.severity,
    action: row.action,
    enabled: Boolean(row.enabled),
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapExceptionMatch(row) {
  if (!row) return null;
  return {
    id: `${row.rule_id}:${row.transaction_id}`,
    ruleId: String(row.rule_id),
    transactionId: String(row.transaction_id),
    ruleName: row.rule_name,
    description: row.description || "",
    severity: row.severity,
    action: row.action,
    signal: row.signal || "",
    status: row.review_status || "pending",
    note: row.review_note || "",
    reviewedByUserId: row.reviewed_by_user_id ? String(row.reviewed_by_user_id) : null,
    reviewedAt: row.reviewed_at,
    entityType: row.entity_type,
    qboId: row.qbo_id,
    docNumber: row.doc_number,
    txnDate: row.txn_date,
    dueDate: row.due_date,
    totalAmount: asNumber(row.total_amount),
    openBalance: asNumber(row.open_balance),
    vendorId: row.vendor_id,
    vendorName: row.vendor_name || null,
    customerId: row.customer_id,
    customerName: row.customer_name || null,
    receiptStatus: row.receipt_status,
    missingDataStatus: row.missing_data_status,
    suspiciousStatus: row.suspicious_status,
    approvalStatus: row.approval_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function ensureQboSchema() {
  if (schemaReady) return;
  if (schemaReadyPromise) {
    await schemaReadyPromise;
    return;
  }

  schemaReadyPromise = (async () => {
    const sql = getSqlClient();
    if (await isRuntimeSchemaCurrent(sql, "qbo", QBO_SCHEMA_VERSION)) {
      schemaReady = true;
      return;
    }
    await sql.transaction((txn) => [
      txn`SELECT pg_advisory_xact_lock(${QBO_SCHEMA_LOCK_KEY})`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_connections (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          realm_id TEXT NOT NULL,
          company_name TEXT NULL,
          environment TEXT NOT NULL DEFAULT 'sandbox',
          connected_by_user_id BIGINT NULL,
          accounting_scope_granted BOOLEAN NOT NULL DEFAULT FALSE,
          openid_scope_granted BOOLEAN NOT NULL DEFAULT FALSE,
          access_token_encrypted TEXT NULL,
          refresh_token_encrypted TEXT NULL,
          access_token_expires_at TIMESTAMPTZ NULL,
          refresh_token_rolling_expires_at TIMESTAMPTZ NULL,
          refresh_token_hard_expires_at TIMESTAMPTZ NULL,
          refresh_lease_id UUID NULL,
          refresh_lease_acquired_at TIMESTAMPTZ NULL,
          last_refresh_at TIMESTAMPTZ NULL,
          last_successful_sync TIMESTAMPTZ NULL,
          last_webhook_received_at TIMESTAMPTZ NULL,
          last_cdc_run_at TIMESTAMPTZ NULL,
          disconnected_at TIMESTAMPTZ NULL,
          status TEXT NOT NULL DEFAULT 'connected',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`ALTER TABLE qbo_connections ADD COLUMN IF NOT EXISTS refresh_lease_id UUID NULL`,
      txn`ALTER TABLE qbo_connections ADD COLUMN IF NOT EXISTS refresh_lease_acquired_at TIMESTAMPTZ NULL`,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS qbo_connections_org_realm_idx ON qbo_connections(org_id, realm_id)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_oauth_states (
          state TEXT PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          environment TEXT NOT NULL DEFAULT 'sandbox',
          requested_by_user_id BIGINT NULL,
          return_to TEXT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          consumed_at TIMESTAMPTZ NULL
        )
      `,
      txn`ALTER TABLE qbo_oauth_states ADD COLUMN IF NOT EXISTS expected_realm_id TEXT`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_raw_entities (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          realm_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          qbo_id TEXT NOT NULL,
          sync_token TEXT NULL,
          display_name TEXT NULL,
          txn_date DATE NULL,
          doc_number TEXT NULL,
          total_amount NUMERIC(14,2) NULL,
          balance NUMERIC(14,2) NULL,
          active BOOLEAN NULL,
          status TEXT NULL,
          last_updated_time TIMESTAMPTZ NULL,
          create_time TIMESTAMPTZ NULL,
          deleted BOOLEAN NOT NULL DEFAULT FALSE,
          sparse BOOLEAN NOT NULL DEFAULT FALSE,
          payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          payload_hash TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'QuickBooks',
          first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS qbo_raw_entities_unique_idx ON qbo_raw_entities(org_id, realm_id, entity_type, qbo_id)`,
      txn`CREATE INDEX IF NOT EXISTS qbo_raw_entities_lookup_idx ON qbo_raw_entities(org_id, realm_id, entity_type, last_updated_time DESC)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_list_entity_index (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          realm_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          qbo_id TEXT NOT NULL,
          sync_token TEXT NULL,
          display_name TEXT NULL,
          name TEXT NULL,
          fully_qualified_name TEXT NULL,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          entity_type_label TEXT NULL,
          entity_subtype TEXT NULL,
          email TEXT NULL,
          phone TEXT NULL,
          balance NUMERIC(14,2) NULL,
          taxable BOOLEAN NULL,
          parent_ref_id TEXT NULL,
          currency TEXT NULL,
          last_updated_time TIMESTAMPTZ NULL,
          raw_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS qbo_list_entity_index_unique_idx ON qbo_list_entity_index(org_id, realm_id, entity_type, qbo_id)`,
      txn`CREATE INDEX IF NOT EXISTS qbo_list_entity_index_lookup_idx ON qbo_list_entity_index(org_id, entity_type, active, display_name)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_transaction_index (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          realm_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          qbo_id TEXT NOT NULL,
          qbo_sync_token TEXT NULL,
          txn_date DATE NULL,
          due_date DATE NULL,
          doc_number TEXT NULL,
          private_note TEXT NULL,
          memo TEXT NULL,
          vendor_id TEXT NULL,
          customer_id TEXT NULL,
          employee_id TEXT NULL,
          account_id TEXT NULL,
          payment_method_id TEXT NULL,
          currency TEXT NULL,
          total_amount NUMERIC(14,2) NULL,
          open_balance NUMERIC(14,2) NULL,
          paid_status TEXT NULL,
          posting_status TEXT NULL,
          ar_ap_side TEXT NULL,
          cash_impact_side TEXT NULL,
          job_id TEXT NULL,
          local_project_id TEXT NULL,
          local_customer_id TEXT NULL,
          local_employee_id TEXT NULL,
          receipt_status TEXT NOT NULL DEFAULT 'unknown',
          approval_status TEXT NOT NULL DEFAULT 'none',
          suspicious_status TEXT NOT NULL DEFAULT 'not_reviewed',
          missing_data_status TEXT NOT NULL DEFAULT 'not_reviewed',
          last_updated_time TIMESTAMPTZ NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS qbo_transaction_index_unique_idx ON qbo_transaction_index(org_id, realm_id, entity_type, qbo_id)`,
      txn`CREATE INDEX IF NOT EXISTS qbo_transaction_index_attention_idx ON qbo_transaction_index(org_id, approval_status, receipt_status, missing_data_status, suspicious_status)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_transaction_notes (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          transaction_index_id BIGINT REFERENCES qbo_transaction_index(id) ON DELETE CASCADE,
          realm_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          qbo_id TEXT NOT NULL,
          note_type TEXT NOT NULL DEFAULT 'review',
          body TEXT NOT NULL,
          created_by_user_id BIGINT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`ALTER TABLE qbo_transaction_notes ADD COLUMN IF NOT EXISTS parent_note_id BIGINT REFERENCES qbo_transaction_notes(id), ADD COLUMN IF NOT EXISTS author_label TEXT`,
      txn`ALTER TABLE qbo_transaction_notes ADD COLUMN IF NOT EXISTS mentions JSONB NOT NULL DEFAULT '[]', ADD COLUMN IF NOT EXISTS attachment_ids JSONB NOT NULL DEFAULT '[]', ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1, ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ`,
      txn`CREATE TABLE IF NOT EXISTS qbo_discussion_states (
        org_id TEXT NOT NULL, realm_id TEXT NOT NULL, entity_type TEXT NOT NULL, qbo_id TEXT NOT NULL,
        resolved BOOLEAN NOT NULL, PRIMARY KEY(org_id,realm_id,entity_type,qbo_id))`,
      txn`CREATE TABLE IF NOT EXISTS qbo_note_reactions (
        note_id BIGINT REFERENCES qbo_transaction_notes(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL, reaction TEXT NOT NULL, PRIMARY KEY(note_id,user_id,reaction))`,
      txn`CREATE TABLE IF NOT EXISTS qbo_discussion_files (
        id BIGSERIAL PRIMARY KEY, org_id TEXT NOT NULL, realm_id TEXT NOT NULL, entity_type TEXT NOT NULL,
        qbo_id TEXT NOT NULL, pathname TEXT UNIQUE NOT NULL, filename TEXT NOT NULL,
        content_type TEXT NOT NULL, size_bytes BIGINT NOT NULL, author TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
      txn`CREATE INDEX IF NOT EXISTS qbo_discussion_files_record_idx ON qbo_discussion_files(org_id,realm_id,entity_type,qbo_id)`,
      txn`CREATE INDEX IF NOT EXISTS qbo_notes_record_idx ON qbo_transaction_notes(org_id, realm_id, entity_type, qbo_id, id)`,
      txn`CREATE INDEX IF NOT EXISTS qbo_transaction_notes_txn_idx ON qbo_transaction_notes(transaction_index_id, created_at DESC)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_transaction_lines (
          id BIGSERIAL PRIMARY KEY,
          transaction_index_id BIGINT REFERENCES qbo_transaction_index(id) ON DELETE CASCADE,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          realm_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          qbo_id TEXT NOT NULL,
          qbo_line_id TEXT NULL,
          line_num INTEGER NULL,
          description TEXT NULL,
          amount NUMERIC(14,2) NULL,
          detail_type TEXT NULL,
          posting_type TEXT NULL,
          account_ref_id TEXT NULL,
          item_ref_id TEXT NULL,
          customer_ref_id TEXT NULL,
          class_ref_id TEXT NULL,
          department_ref_id TEXT NULL,
          project_ref_id TEXT NULL,
          billable_status TEXT NULL,
          tax_code_ref_id TEXT NULL,
          quantity NUMERIC(14,4) NULL,
          unit_price NUMERIC(14,4) NULL,
          service_date DATE NULL,
          raw_line_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`ALTER TABLE qbo_transaction_lines ADD COLUMN IF NOT EXISTS posting_type TEXT NULL`,
      txn`CREATE INDEX IF NOT EXISTS qbo_transaction_lines_txn_idx ON qbo_transaction_lines(transaction_index_id)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_receipt_evidence (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          transaction_index_id BIGINT REFERENCES qbo_transaction_index(id) ON DELETE SET NULL,
          realm_id TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          qbo_id TEXT NOT NULL,
          file_name TEXT NOT NULL,
          content_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL DEFAULT 0,
          blob_url TEXT NOT NULL,
          blob_pathname TEXT NULL,
          qbo_attachable_id TEXT NULL,
          upload_to_quickbooks_status TEXT NOT NULL DEFAULT 'not_requested',
          uploaded_by_user_id BIGINT NULL,
          uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE INDEX IF NOT EXISTS qbo_receipt_evidence_txn_idx ON qbo_receipt_evidence(transaction_index_id, uploaded_at DESC)`,
      txn`CREATE INDEX IF NOT EXISTS qbo_receipt_evidence_entity_idx ON qbo_receipt_evidence(org_id, realm_id, entity_type, qbo_id)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_sync_runs (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          realm_id TEXT NULL,
          job_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          entity_types TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
          started_at TIMESTAMPTZ NULL,
          finished_at TIMESTAMPTZ NULL,
          requested_by_user_id BIGINT NULL,
          source TEXT NOT NULL DEFAULT 'manual',
          object_count INTEGER NOT NULL DEFAULT 0,
          error_message TEXT NULL,
          metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS qbo_pending_cloud_batch_idx
        ON qbo_sync_runs(org_id, realm_id, job_type)
        WHERE status='pending' AND metadata_json->>'cloudBatch'='1'`,
      txn`CREATE INDEX IF NOT EXISTS qbo_sync_runs_recent_idx ON qbo_sync_runs(org_id, created_at DESC)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_report_snapshots (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          realm_id TEXT NOT NULL,
          report_name TEXT NOT NULL,
          start_date DATE NULL,
          end_date DATE NULL,
          accounting_method TEXT NULL,
          currency TEXT NULL,
          generated_at TIMESTAMPTZ NULL,
          payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          source TEXT NOT NULL DEFAULT 'manual',
          requested_by_user_id BIGINT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE INDEX IF NOT EXISTS qbo_report_snapshots_latest_idx ON qbo_report_snapshots(org_id, report_name, created_at DESC)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_webhook_events (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          realm_id TEXT NULL,
          intuit_event_id TEXT NULL,
          intuit_entity_id TEXT NULL,
          entity_type TEXT NULL,
          event_type TEXT NULL,
          event_time TIMESTAMPTZ NULL,
          raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
          received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          processed_at TIMESTAMPTZ NULL,
          processing_status TEXT NOT NULL DEFAULT 'pending',
          error_message TEXT NULL
        )
      `,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS qbo_cloud_event_unique ON qbo_webhook_events(org_id, realm_id, intuit_event_id) WHERE raw_payload ? 'specversion'`,
      txn`CREATE INDEX IF NOT EXISTS qbo_webhook_events_recent_idx ON qbo_webhook_events(org_id, received_at DESC)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_approval_actions (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          realm_id TEXT NULL,
          entity_type TEXT NULL,
          qbo_id TEXT NULL,
          action_type TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          risk_level TEXT NOT NULL DEFAULT 'normal',
          summary TEXT NOT NULL,
          requested_by_user_id BIGINT NULL,
          reviewed_by_user_id BIGINT NULL,
          reviewed_at TIMESTAMPTZ NULL,
          request_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          result_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE INDEX IF NOT EXISTS qbo_approval_actions_queue_idx ON qbo_approval_actions(org_id, status, created_at DESC)`,
      txn`ALTER TABLE qbo_approval_actions ADD COLUMN IF NOT EXISTS ai_proposal_id UUID NULL`,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS qbo_approval_actions_ai_proposal_idx ON qbo_approval_actions(org_id, ai_proposal_id) WHERE ai_proposal_id IS NOT NULL`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_close_periods (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          period_start DATE NOT NULL,
          period_end DATE NOT NULL,
          status TEXT NOT NULL DEFAULT 'closed',
          closed_by_user_id BIGINT NULL,
          closed_at TIMESTAMPTZ NULL,
          exceptions_remaining INTEGER NOT NULL DEFAULT 0,
          report_snapshot_ids BIGINT[] NOT NULL DEFAULT ARRAY[]::BIGINT[],
          notes TEXT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS qbo_close_periods_period_idx ON qbo_close_periods(org_id, period_start, period_end)`,
      txn`CREATE INDEX IF NOT EXISTS qbo_close_periods_status_idx ON qbo_close_periods(org_id, status, period_end DESC)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_exception_rules (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          name TEXT NOT NULL,
          description TEXT NULL,
          entity_types TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
          condition_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          severity TEXT NOT NULL DEFAULT 'medium',
          action TEXT NOT NULL DEFAULT 'review',
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          created_by_user_id BIGINT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE INDEX IF NOT EXISTS qbo_exception_rules_lookup_idx ON qbo_exception_rules(org_id, enabled, severity, updated_at DESC)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_exception_reviews (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          rule_id BIGINT REFERENCES qbo_exception_rules(id) ON DELETE CASCADE,
          transaction_index_id BIGINT REFERENCES qbo_transaction_index(id) ON DELETE CASCADE,
          status TEXT NOT NULL DEFAULT 'pending',
          reviewed_by_user_id BIGINT NULL,
          reviewed_at TIMESTAMPTZ NULL,
          note TEXT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS qbo_exception_reviews_unique_idx ON qbo_exception_reviews(org_id, rule_id, transaction_index_id)`,
      txn`CREATE INDEX IF NOT EXISTS qbo_exception_reviews_status_idx ON qbo_exception_reviews(org_id, status, updated_at DESC)`,
      txn`
        CREATE TABLE IF NOT EXISTS usatii_job_qbo_links (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          local_job_id TEXT NOT NULL,
          qbo_customer_id TEXT NULL,
          qbo_project_ref_id TEXT NULL,
          qbo_class_id TEXT NULL,
          qbo_department_id TEXT NULL,
          mapping_confidence NUMERIC(5,2) NULL,
          mapped_by_user_id BIGINT NULL,
          mapped_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS usatii_job_qbo_links_job_idx ON usatii_job_qbo_links(org_id, local_job_id)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_account_category_mappings (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          qbo_account_id TEXT NOT NULL,
          local_category TEXT NULL,
          job_cost_relevant BOOLEAN NOT NULL DEFAULT FALSE,
          requires_receipt BOOLEAN NOT NULL DEFAULT FALSE,
          requires_job_assignment BOOLEAN NOT NULL DEFAULT FALSE,
          suspicious_if_uncategorized BOOLEAN NOT NULL DEFAULT FALSE,
          updated_by_user_id BIGINT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS qbo_account_category_mappings_account_idx ON qbo_account_category_mappings(org_id, qbo_account_id)`,
      txn`
        CREATE TABLE IF NOT EXISTS qbo_audit_events (
          id BIGSERIAL PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          actor_user_id BIGINT NULL,
          action TEXT NOT NULL,
          realm_id TEXT NULL,
          entity_type TEXT NULL,
          qbo_id TEXT NULL,
          result TEXT NOT NULL DEFAULT 'success',
          metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE INDEX IF NOT EXISTS qbo_audit_events_recent_idx ON qbo_audit_events(org_id, created_at DESC)`,
    ]);
    await markRuntimeSchemaCurrent(sql, "qbo", QBO_SCHEMA_VERSION);
    schemaReady = true;
  })();

  await schemaReadyPromise;
}

export async function recordQboAuditEvent({
  orgId = QBO_ORG_ID,
  actorUserId = null,
  action,
  realmId = null,
  entityType = null,
  qboId = null,
  result = "success",
  metadata = {},
} = {}) {
  try {
    await ensureQboSchema();
    const sql = getSqlClient();
    await sql`
      INSERT INTO qbo_audit_events (
        org_id, actor_user_id, action, realm_id, entity_type, qbo_id, result, metadata_json
      )
      VALUES (
        ${orgId}, ${actorUserId || null}, ${String(action || "unknown").slice(0, 128)},
        ${realmId || null}, ${entityType || null}, ${qboId || null},
        ${String(result || "success").slice(0, 64)}, ${safeJson(metadata)}
      )
    `;
  } catch {
    // Audit failures must not break the primary accounting workflow.
  }
}

export async function getLatestQboConnection({ orgId = QBO_ORG_ID, includeDecryptedTokens = false } = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT *
    FROM qbo_connections
    WHERE org_id = ${orgId}
    ORDER BY
      CASE WHEN status = 'connected' AND disconnected_at IS NULL THEN 0 ELSE 1 END,
      updated_at DESC
    LIMIT 1
  `;
  return mapConnection(rows[0], { includeDecryptedTokens });
}

export async function acquireQboTokenRefreshLease({ connectionId, leaseId = randomUUID() } = {}) {
  if (!connectionId) throw new Error("QuickBooks connection id is required.");
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE qbo_connections
    SET refresh_lease_id = ${leaseId}, refresh_lease_acquired_at = NOW(), updated_at = NOW()
    WHERE id = ${connectionId}
      AND status = 'connected'
      AND (
        refresh_lease_id IS NULL
        OR refresh_lease_acquired_at < NOW() - INTERVAL '2 minutes'
      )
    RETURNING id
  `;
  return rows[0] ? leaseId : null;
}

export async function releaseQboTokenRefreshLease({ connectionId, leaseId } = {}) {
  if (!connectionId || !leaseId) return false;
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE qbo_connections
    SET refresh_lease_id = NULL, refresh_lease_acquired_at = NULL, updated_at = NOW()
    WHERE id = ${connectionId} AND refresh_lease_id = ${leaseId}
    RETURNING id
  `;
  return Boolean(rows[0]);
}

export async function createQboOAuthState({
  orgId = QBO_ORG_ID,
  environment = "sandbox",
  requestedByUserId = null,
  expectedRealmId = null,
  returnTo = "/dashboard?tab=accounting",
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const state = randomUUID();
  await sql`
    INSERT INTO qbo_oauth_states (state, org_id, environment, requested_by_user_id, return_to, expected_realm_id)
    VALUES (${state}, ${orgId}, ${normalizeQboEnvironment(environment)}, ${requestedByUserId || null}, ${returnTo}, ${expectedRealmId})
  `;
  return state;
}

export async function consumeQboOAuthState(state) {
  const normalizedState = String(state || "").trim();
  if (!normalizedState) return null;
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE qbo_oauth_states
    SET consumed_at = NOW()
    WHERE state = ${normalizedState}
      AND consumed_at IS NULL
      AND created_at >= NOW() - INTERVAL '20 minutes'
    RETURNING *
  `;
  if (rows[0]) return { ...rows[0], already_consumed: false };
  const existing = await sql`
    SELECT *
    FROM qbo_oauth_states
    WHERE state = ${normalizedState}
      AND consumed_at IS NOT NULL
      AND created_at >= NOW() - INTERVAL '20 minutes'
    LIMIT 1
  `;
  return existing[0] ? { ...existing[0], already_consumed: true } : null;
}

export async function upsertQboConnectionFromToken({
  orgId = QBO_ORG_ID,
  realmId,
  companyName = null,
  environment = "sandbox",
  connectedByUserId = null,
  tokenResponse,
} = {}) {
  const cleanRealmId = String(realmId || "").trim();
  if (!cleanRealmId) throw new Error("QuickBooks realmId is required.");
  const accessToken = String(tokenResponse?.access_token || "").trim();
  const refreshToken = String(tokenResponse?.refresh_token || "").trim();
  if (!accessToken || !refreshToken) {
    throw new Error("QuickBooks access and refresh tokens are required.");
  }

  await ensureQboSchema();
  const scope = String(tokenResponse?.scope || "");
  const accessExpiresAt = tokenExpiryFromNow(tokenResponse?.expires_in || 3600);
  const refreshRollingExpiresAt = tokenExpiryFromNow(tokenResponse?.x_refresh_token_expires_in || 100 * 24 * 60 * 60);
  const refreshHardExpiresAt = tokenExpiryFromNow(
    tokenResponse?.x_refresh_token_hard_expires_in || 5 * 365 * 24 * 60 * 60,
  );
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO qbo_connections (
      org_id, realm_id, company_name, environment, connected_by_user_id,
      accounting_scope_granted, openid_scope_granted,
      access_token_encrypted, refresh_token_encrypted,
      access_token_expires_at, refresh_token_rolling_expires_at, refresh_token_hard_expires_at,
      last_refresh_at, disconnected_at, status
    )
    VALUES (
      ${orgId}, ${cleanRealmId}, ${companyName || null}, ${normalizeQboEnvironment(environment)}, ${connectedByUserId || null},
      ${scope.includes("com.intuit.quickbooks.accounting")}, ${scope.includes("openid")},
      ${encryptQboSecret(accessToken)}, ${encryptQboSecret(refreshToken)},
      ${accessExpiresAt}, ${refreshRollingExpiresAt}, ${refreshHardExpiresAt},
      NOW(), NULL, 'connected'
    )
    ON CONFLICT (org_id, realm_id)
    DO UPDATE SET
      company_name = EXCLUDED.company_name,
      environment = EXCLUDED.environment,
      connected_by_user_id = EXCLUDED.connected_by_user_id,
      accounting_scope_granted = EXCLUDED.accounting_scope_granted,
      openid_scope_granted = EXCLUDED.openid_scope_granted,
      access_token_encrypted = EXCLUDED.access_token_encrypted,
      refresh_token_encrypted = EXCLUDED.refresh_token_encrypted,
      access_token_expires_at = EXCLUDED.access_token_expires_at,
      refresh_token_rolling_expires_at = EXCLUDED.refresh_token_rolling_expires_at,
      refresh_token_hard_expires_at = EXCLUDED.refresh_token_hard_expires_at,
      last_refresh_at = NOW(),
      disconnected_at = NULL,
      status = 'connected',
      updated_at = NOW()
    RETURNING *
  `;
  await recordQboAuditEvent({
    orgId,
    actorUserId: connectedByUserId,
    action: "qbo.connect",
    realmId: cleanRealmId,
    metadata: { environment: normalizeQboEnvironment(environment), companyName },
  });
  return mapConnection(rows[0]);
}

export async function updateQboConnectionTokens({ connectionId, tokenResponse, actorUserId = null } = {}) {
  const accessToken = String(tokenResponse?.access_token || "").trim();
  const refreshToken = String(tokenResponse?.refresh_token || "").trim();
  if (!connectionId || !accessToken || !refreshToken) {
    throw new Error("Connection id and rotated QuickBooks tokens are required.");
  }

  await ensureQboSchema();
  const sql = getSqlClient();
  const refreshHardExpiresAt = Number(tokenResponse?.x_refresh_token_hard_expires_in) > 0
    ? tokenExpiryFromNow(tokenResponse.x_refresh_token_hard_expires_in)
    : null;
  const rows = await sql`
    UPDATE qbo_connections
    SET
      access_token_encrypted = ${encryptQboSecret(accessToken)},
      refresh_token_encrypted = ${encryptQboSecret(refreshToken)},
      access_token_expires_at = ${tokenExpiryFromNow(tokenResponse?.expires_in || 3600)},
      refresh_token_rolling_expires_at = ${tokenExpiryFromNow(tokenResponse?.x_refresh_token_expires_in || 100 * 24 * 60 * 60)},
      refresh_token_hard_expires_at = COALESCE(${refreshHardExpiresAt}, refresh_token_hard_expires_at),
      last_refresh_at = NOW(),
      status = 'connected',
      updated_at = NOW()
    WHERE id = ${connectionId}
    RETURNING *
  `;
  await recordQboAuditEvent({
    actorUserId,
    action: "qbo.token_refresh",
    realmId: rows[0]?.realm_id || null,
  });
  return mapConnection(rows[0]);
}

export async function markQboConnectionDisconnected({ connectionId, actorUserId = null, reason = "manual" } = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE qbo_connections
    SET disconnected_at = NOW(), status = 'disconnected', updated_at = NOW()
    WHERE id = ${connectionId}
    RETURNING *
  `;
  await recordQboAuditEvent({
    actorUserId,
    action: "qbo.disconnect",
    realmId: rows[0]?.realm_id || null,
    metadata: { reason },
  });
  return mapConnection(rows[0]);
}

export async function createQboSyncRun({
  orgId = QBO_ORG_ID,
  realmId = null,
  jobType,
  status = "pending",
  entityTypes = [],
  requestedByUserId = null,
  source = "manual",
  metadata = {},
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  if (jobType === "qbo.reportRefresh" && metadata.reportKey) {
    const [, rows] = await sql.transaction(txn => [
      txn`SELECT pg_advisory_xact_lock(hashtextextended(${orgId + ":" + realmId + ":" + metadata.reportKey}, 0))`,
      txn`WITH existing AS (
        SELECT * FROM qbo_sync_runs WHERE org_id=${orgId} AND realm_id=${realmId}
          AND job_type='qbo.reportRefresh' AND metadata_json->>'reportKey'=${metadata.reportKey}
          AND (status='pending' OR (status='running' AND started_at > now()-interval '30 minutes'))
        ORDER BY created_at DESC LIMIT 1
      ), inserted AS (
        INSERT INTO qbo_sync_runs (org_id,realm_id,job_type,status,entity_types,requested_by_user_id,source,metadata_json,started_at)
        SELECT ${orgId},${realmId},'qbo.reportRefresh',${status},${entityTypes}::text[],${requestedByUserId},
          ${source},${safeJson(metadata)}::jsonb,CASE WHEN ${status}='running' THEN now() END
        WHERE NOT EXISTS (SELECT 1 FROM existing) RETURNING *
      ) SELECT *, false AS reused FROM inserted UNION ALL SELECT *, true AS reused FROM existing`,
    ]);
    return { ...mapSyncRun(rows[0]), reused: rows[0].reused };
  }
  const rows = await sql`
    INSERT INTO qbo_sync_runs (
      org_id, realm_id, job_type, status, entity_types, requested_by_user_id, source, metadata_json,
      started_at, finished_at
    )
    VALUES (
      ${orgId}, ${realmId || null}, ${String(jobType || "qbo.manual").slice(0, 96)},
      ${normalizedStatus(status)}, ${entityTypes.map(String)}, ${requestedByUserId || null},
      ${String(source || "manual").slice(0, 64)}, ${safeJson(metadata)},
      ${status === "running" ? new Date().toISOString() : null},
      ${["completed", "failed", "blocked"].includes(status) ? new Date().toISOString() : null}
    )
    RETURNING *
  `;
  return mapSyncRun(rows[0]);
}

export async function createQboSyncRuns(runs = []) {
  const normalizedRuns = (Array.isArray(runs) ? runs : [])
    .filter((run) => run && typeof run === "object")
    .slice(0, 100);
  if (!normalizedRuns.length) return [];

  await ensureQboSchema();
  const sql = getSqlClient();
  const results = await sql.transaction((txn) => normalizedRuns.map((run) => txn`
    INSERT INTO qbo_sync_runs (
      org_id, realm_id, job_type, status, entity_types, requested_by_user_id, source, metadata_json,
      started_at, finished_at
    )
    VALUES (
      ${run.orgId || QBO_ORG_ID}, ${run.realmId || null}, ${String(run.jobType || "qbo.manual").slice(0, 96)},
      ${normalizedStatus(run.status || "pending")}, ${(run.entityTypes || []).map(String)},
      ${run.requestedByUserId || null}, ${String(run.source || "manual").slice(0, 64)},
      ${safeJson(run.metadata || {})},
      ${run.status === "running" ? new Date().toISOString() : null},
      ${["completed", "failed", "blocked"].includes(run.status) ? new Date().toISOString() : null}
    )
    RETURNING *
  `));
  return results.map((rows) => rows[0] ? mapSyncRun(rows[0]) : null).filter(Boolean);
}

export async function claimNextQboSyncRun({
  orgId = QBO_ORG_ID,
  jobTypes = [],
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const cleanJobTypes = Array.isArray(jobTypes)
    ? jobTypes.map((jobType) => String(jobType || "").trim()).filter(Boolean).slice(0, 20)
    : [];
  const rows = cleanJobTypes.length
    ? await sql`
        UPDATE qbo_sync_runs
        SET
          status = 'running',
          started_at = COALESCE(started_at, NOW()),
          metadata_json = COALESCE(metadata_json, '{}'::jsonb) || ${safeJson({ claimedAt: new Date().toISOString() })}::jsonb
        WHERE id = (
          SELECT id
          FROM qbo_sync_runs
          WHERE org_id = ${orgId}
            AND status = 'pending'
            AND job_type = ANY(${cleanJobTypes})
          ORDER BY created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        RETURNING *
      `
    : await sql`
        UPDATE qbo_sync_runs
        SET
          status = 'running',
          started_at = COALESCE(started_at, NOW()),
          metadata_json = COALESCE(metadata_json, '{}'::jsonb) || ${safeJson({ claimedAt: new Date().toISOString() })}::jsonb
        WHERE id = (
          SELECT id
          FROM qbo_sync_runs
          WHERE org_id = ${orgId}
            AND status = 'pending'
          ORDER BY created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        RETURNING *
      `;
  return rows[0] ? mapSyncRun(rows[0]) : null;
}

export async function queueScheduledQboCdcRun({
  orgId = QBO_ORG_ID,
  realmId,
  intervalMinutes = 1440,
  overlapMinutes = 120,
  entityTypes = QBO_CDC_ENTITY_TYPES,
} = {}) {
  const cleanRealmId = String(realmId || "").trim();
  if (!cleanRealmId) return null;
  await ensureQboSchema();
  const sql = getSqlClient();
  const cleanInterval = Math.max(15, Math.min(24 * 60, Number(intervalMinutes) || 1440));
  const cleanOverlap = Math.max(cleanInterval, Math.min(7 * 24 * 60, Number(overlapMinutes) || 120));

  const rows = await sql`
    INSERT INTO qbo_sync_runs (
      org_id, realm_id, job_type, status, entity_types, requested_by_user_id, source, metadata_json
    )
    SELECT
      ${orgId}, ${cleanRealmId}, 'qbo.cdcSweep', 'pending', ${entityTypes.map(String)}, NULL,
      'scheduled', jsonb_build_object('changedSince', COALESCE((
        SELECT min_boundary.created_at - interval '1 minute' FROM qbo_sync_runs min_boundary
        WHERE min_boundary.org_id=${orgId} AND min_boundary.realm_id=${cleanRealmId}
          AND min_boundary.job_type='qbo.cdcSweep' AND min_boundary.status='completed'
          AND min_boundary.entity_types @> ${entityTypes}::text[]
        ORDER BY min_boundary.created_at DESC LIMIT 1
      ), NOW() - (${cleanOverlap} * interval '1 minute')), 'queuedOnly', true)
    WHERE EXISTS (
      SELECT 1 FROM qbo_connections connection
      WHERE connection.org_id = ${orgId}
        AND connection.realm_id = ${cleanRealmId}
        AND connection.status = 'connected'
        AND connection.disconnected_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM qbo_sync_runs recent
          WHERE recent.org_id=connection.org_id AND recent.realm_id=connection.realm_id
            AND recent.source='scheduled' AND recent.job_type='qbo.cdcSweep'
            AND recent.created_at > NOW() - (CASE WHEN recent.status='completed'
              THEN ${cleanInterval} ELSE 60 END * interval '1 minute')
        )
    )
      AND NOT EXISTS (
        SELECT 1 FROM qbo_sync_runs existing
        WHERE existing.org_id = ${orgId}
          AND existing.realm_id = ${cleanRealmId}
          AND existing.job_type IN ('qbo.cdcSweep', 'qbo.webhookIngest')
          AND (existing.status = 'pending' OR (existing.status = 'running' AND existing.started_at > NOW() - interval '1 hour'))
      )
    RETURNING *
  `;
  return rows[0] ? mapSyncRun(rows[0]) : null;
}

export async function getRunningQboSyncRun({ orgId = QBO_ORG_ID, realmId } = {}) {
  const cleanRealmId = String(realmId || "").trim();
  if (!cleanRealmId) return null;
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT *
    FROM qbo_sync_runs
    WHERE org_id = ${orgId}
      AND realm_id = ${cleanRealmId}
      AND status = 'running'
    ORDER BY started_at DESC NULLS LAST, created_at DESC
    LIMIT 1
  `;
  return rows[0] ? mapSyncRun(rows[0]) : null;
}

export async function finishQboSyncRun({
  id,
  status = "completed",
  objectCount = 0,
  errorMessage = null,
  metadata = {},
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const update = txn => txn`
    UPDATE qbo_sync_runs
    SET
      status = ${normalizedStatus(status)},
      object_count = ${Math.max(0, Number(objectCount) || 0)},
      error_message = ${errorMessage || null},
      metadata_json = COALESCE(metadata_json, '{}'::jsonb) || ${safeJson(metadata)}::jsonb,
      finished_at = NOW()
    WHERE id = ${id}
    RETURNING *
  `;
  let rows;
  if (objectCount > 0) {
    await ensureRealtimeSchema();
    [rows] = await sql.transaction(txn => [update(txn), txn`
      INSERT INTO realtime_event_outbox (topic, room_id, channels)
      VALUES ('communications.updated', 'accounting', '["g:accounting"]'::jsonb)
      ON CONFLICT (topic, room_id) WHERE delivered_at IS NULL DO UPDATE SET
        generation = realtime_event_outbox.generation + 1, updated_at = now(), next_attempt_at = now()
    `]);
    await flushRealtimeEvents().catch(() => {});
  } else {
    rows = await update(sql);
  }
  const run = rows[0];
  if (run?.realm_id && normalizedStatus(status) === "completed") {
    await sql`
      UPDATE qbo_connections
      SET
        last_successful_sync = NOW(),
        last_cdc_run_at = CASE WHEN ${run.job_type === "qbo.cdcSweep"} THEN NOW() ELSE last_cdc_run_at END,
        updated_at = NOW()
      WHERE org_id = ${run.org_id} AND realm_id = ${run.realm_id}
    `;
  }
  return mapSyncRun(run);
}

export async function recordQboReportSnapshot({
  orgId = QBO_ORG_ID,
  realmId,
  reportName,
  startDate = null,
  endDate = null,
  accountingMethod = null,
  currency = null,
  payload = {},
  summary = null,
  source = "manual",
  requestedByUserId = null,
} = {}) {
  const cleanRealmId = String(realmId || "").trim();
  const cleanReportName = String(reportName || "").trim();
  if (!cleanRealmId || !QBO_REPORT_TYPES.includes(cleanReportName)) {
    throw new Error("A valid QuickBooks realmId and report name are required.");
  }

  const normalizedSummary = summary || summarizeQboReportPayload(cleanReportName, payload);
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO qbo_report_snapshots (
      org_id, realm_id, report_name, start_date, end_date, accounting_method, currency, generated_at,
      payload_json, summary_json, source, requested_by_user_id
    )
    VALUES (
      ${orgId}, ${cleanRealmId}, ${cleanReportName}, ${startDate || normalizedSummary.startDate || null},
      ${endDate || normalizedSummary.endDate || null}, ${accountingMethod || normalizedSummary.accountingMethod || null},
      ${currency || normalizedSummary.currency || null}, ${normalizedSummary.generatedAt || null},
      ${safeJson(payload || {})}, ${safeJson(normalizedSummary)}, ${String(source || "manual").slice(0, 64)},
      ${requestedByUserId || null}
    )
    RETURNING *
  `;
  return mapReportSnapshot(rows[0]);
}

export async function readAccountingReport(id) {
  await ensureQboSchema();
  const connection = await getLatestQboConnection();
  if (connection?.status !== "connected" || connection.disconnectedAt) return null;
  const sql = getSqlClient();
  const [row] = await sql`SELECT report_name, payload_json FROM qbo_report_snapshots
    WHERE org_id=${QBO_ORG_ID} AND realm_id=${connection.realmId} AND id::text=${String(id)} LIMIT 1`;
  return row ? { name: row.report_name, payload: row.payload_json } : null;
}

export async function listQboReportSnapshots({
  orgId = QBO_ORG_ID,
  realmId = null,
  reportTypes = QBO_REPORT_TYPES,
  latestOnly = true,
  limit = 25,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const connection = realmId ? null : await getLatestQboConnection({ orgId });
  const activeRealmId = String(realmId || (
    connection?.status === "connected" && !connection?.disconnectedAt ? connection.realmId : ""
  )).trim();
  const cleanReportTypes = (Array.isArray(reportTypes) ? reportTypes : [])
    .map(String)
    .filter((reportName) => QBO_REPORT_TYPES.includes(reportName));
  const selectedTypes = cleanReportTypes.length ? cleanReportTypes : QBO_REPORT_TYPES;
  const normalizedLimit = Math.max(1, Math.min(100, Number(limit) || 25));

  if (latestOnly) {
    const rows = await sql`
      SELECT DISTINCT ON (report_name) snapshots.*, EXISTS (
        SELECT 1 FROM qbo_sync_runs runs WHERE runs.org_id=snapshots.org_id
          AND runs.realm_id=snapshots.realm_id AND runs.object_count>0
          AND runs.job_type IN ('qbo.cdcSweep','qbo.webhookIngest','qbo.entityImport','qbo.initialImport')
          AND runs.finished_at > snapshots.created_at
      ) AS stale
      FROM qbo_report_snapshots snapshots
      WHERE org_id = ${orgId} AND realm_id = ${activeRealmId} AND report_name = ANY(${selectedTypes})
      ORDER BY report_name, created_at DESC
    `;
    return rows
      .map(mapReportSnapshot)
      .sort((a, b) => QBO_REPORT_TYPES.indexOf(a.reportName) - QBO_REPORT_TYPES.indexOf(b.reportName));
  }

  const rows = await sql`
    SELECT *
    FROM qbo_report_snapshots
    WHERE org_id = ${orgId} AND realm_id = ${activeRealmId} AND report_name = ANY(${selectedTypes})
    ORDER BY created_at DESC
    LIMIT ${normalizedLimit}
  `;
  return rows.map(mapReportSnapshot);
}

export async function upsertQboRawEntity({
  orgId = QBO_ORG_ID,
  realmId,
  entityType,
  qboId,
  payload,
  source = "QuickBooks",
} = {}) {
  const cleanRealmId = String(realmId || "").trim();
  const cleanEntityType = String(entityType || "").trim();
  const cleanQboId = String(qboId || payload?.Id || payload?.id || "").trim();
  if (!cleanRealmId || !cleanEntityType || !cleanQboId) {
    throw new Error("realmId, entityType, and qboId are required to mirror a QuickBooks entity.");
  }

  await ensureQboSchema();
  const sql = getSqlClient();
  const metaData = payload?.MetaData || {};
  const rows = await sql`
    INSERT INTO qbo_raw_entities (
      org_id, realm_id, entity_type, qbo_id, sync_token, display_name, txn_date, doc_number,
      total_amount, balance, active, status, last_updated_time, create_time, deleted, sparse,
      payload_json, payload_hash, source
    )
    VALUES (
      ${orgId}, ${cleanRealmId}, ${cleanEntityType}, ${cleanQboId}, ${payload?.SyncToken || null},
      ${payload?.DisplayName || payload?.FullyQualifiedName || payload?.Name || null},
      ${payload?.TxnDate || null}, ${payload?.DocNumber || null},
      ${payload?.TotalAmt ?? null}, ${payload?.Balance ?? null}, ${payload?.Active ?? null},
      ${payload?.status || payload?.Status || null}, ${metaData?.LastUpdatedTime || null},
      ${metaData?.CreateTime || null}, ${Boolean(payload?.status === "Deleted" || payload?.Status === "Deleted")},
      ${Boolean(payload?.sparse)}, ${safeJson(payload || {})}, ${payloadHash(payload)}, ${source}
    )
    ON CONFLICT (org_id, realm_id, entity_type, qbo_id)
    DO UPDATE SET
      sync_token = EXCLUDED.sync_token,
      display_name = EXCLUDED.display_name,
      txn_date = EXCLUDED.txn_date,
      doc_number = EXCLUDED.doc_number,
      total_amount = EXCLUDED.total_amount,
      balance = EXCLUDED.balance,
      active = EXCLUDED.active,
      status = EXCLUDED.status,
      last_updated_time = EXCLUDED.last_updated_time,
      create_time = EXCLUDED.create_time,
      deleted = EXCLUDED.deleted,
      sparse = EXCLUDED.sparse,
      payload_json = EXCLUDED.payload_json,
      payload_hash = EXCLUDED.payload_hash,
      source = EXCLUDED.source,
      last_seen_at = NOW(),
      last_synced_at = NOW()
    RETURNING id, qbo_id, payload_hash, last_synced_at
  `;
  return rows[0] || null;
}

export async function getQboRawEntity({
  orgId = QBO_ORG_ID,
  realmId,
  entityType,
  qboId,
} = {}) {
  const cleanRealmId = String(realmId || "").trim();
  const cleanEntityType = String(entityType || "").trim();
  const cleanQboId = String(qboId || "").trim();
  if (!cleanRealmId || !cleanEntityType || !cleanQboId) return null;
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT *
    FROM qbo_raw_entities
    WHERE org_id = ${orgId}
      AND realm_id = ${cleanRealmId}
      AND entity_type = ${cleanEntityType}
      AND qbo_id = ${cleanQboId}
      AND deleted = FALSE
    LIMIT 1
  `;
  return mapRawEntity(rows[0]);
}

export async function upsertQboListEntityIndex({
  orgId = QBO_ORG_ID,
  realmId,
  entityType,
  payload,
} = {}) {
  const normalized = normalizeQboListEntity(entityType, payload);
  if (!normalized?.qboId) return null;

  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO qbo_list_entity_index (
      org_id, realm_id, entity_type, qbo_id, sync_token, display_name, name, fully_qualified_name,
      active, entity_type_label, entity_subtype, email, phone, balance, taxable, parent_ref_id,
      currency, last_updated_time, raw_json
    )
    VALUES (
      ${orgId}, ${realmId}, ${normalized.entityType}, ${normalized.qboId}, ${normalized.syncToken},
      ${normalized.displayName}, ${normalized.name}, ${normalized.fullyQualifiedName},
      ${normalized.active}, ${normalized.type}, ${normalized.subType}, ${normalized.email}, ${normalized.phone},
      ${normalized.balance}, ${normalized.taxable}, ${normalized.parentRefId}, ${normalized.currency},
      ${normalized.lastUpdatedTime}, ${safeJson(normalized.raw || {})}
    )
    ON CONFLICT (org_id, realm_id, entity_type, qbo_id)
    DO UPDATE SET
      sync_token = EXCLUDED.sync_token,
      display_name = EXCLUDED.display_name,
      name = EXCLUDED.name,
      fully_qualified_name = EXCLUDED.fully_qualified_name,
      active = EXCLUDED.active,
      entity_type_label = EXCLUDED.entity_type_label,
      entity_subtype = EXCLUDED.entity_subtype,
      email = EXCLUDED.email,
      phone = EXCLUDED.phone,
      balance = EXCLUDED.balance,
      taxable = EXCLUDED.taxable,
      parent_ref_id = EXCLUDED.parent_ref_id,
      currency = EXCLUDED.currency,
      last_updated_time = EXCLUDED.last_updated_time,
      raw_json = EXCLUDED.raw_json,
      updated_at = NOW()
    RETURNING id
  `;
  return rows[0]
    ? { ...normalized, id: String(rows[0].id), raw: undefined }
    : null;
}

export async function upsertQboTransactionIndex({
  orgId = QBO_ORG_ID,
  realmId,
  entityType,
  payload,
} = {}) {
  const normalized = normalizeQboTransaction(entityType, payload);
  if (!normalized?.qboId) return null;

  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO qbo_transaction_index (
      org_id, realm_id, entity_type, qbo_id, qbo_sync_token, txn_date, due_date, doc_number,
      private_note, memo, vendor_id, customer_id, employee_id, account_id, payment_method_id,
      currency, total_amount, open_balance, paid_status, posting_status, ar_ap_side,
      cash_impact_side, job_id, local_project_id, local_customer_id, local_employee_id,
      receipt_status, approval_status, suspicious_status, missing_data_status, last_updated_time
    )
    VALUES (
      ${orgId}, ${realmId}, ${normalized.entityType}, ${normalized.qboId}, ${normalized.qboSyncToken},
      ${normalized.txnDate}, ${normalized.dueDate}, ${normalized.docNumber}, ${normalized.privateNote},
      ${normalized.memo}, ${normalized.vendorId}, ${normalized.customerId}, ${normalized.employeeId},
      ${normalized.accountId}, ${normalized.paymentMethodId}, ${normalized.currency}, ${normalized.totalAmount},
      ${normalized.openBalance}, ${normalized.paidStatus}, ${normalized.postingStatus}, ${normalized.arApSide},
      ${normalized.cashImpactSide}, ${normalized.jobId}, ${normalized.localProjectId}, ${normalized.localCustomerId},
      ${normalized.localEmployeeId}, ${normalized.receiptStatus}, ${normalized.approvalStatus},
      ${normalized.suspiciousStatus}, ${normalized.missingDataStatus}, ${normalized.lastUpdatedTime}
    )
    ON CONFLICT (org_id, realm_id, entity_type, qbo_id)
    DO UPDATE SET
      qbo_sync_token = EXCLUDED.qbo_sync_token,
      txn_date = EXCLUDED.txn_date,
      due_date = EXCLUDED.due_date,
      doc_number = EXCLUDED.doc_number,
      private_note = EXCLUDED.private_note,
      memo = EXCLUDED.memo,
      vendor_id = EXCLUDED.vendor_id,
      customer_id = EXCLUDED.customer_id,
      employee_id = EXCLUDED.employee_id,
      account_id = EXCLUDED.account_id,
      payment_method_id = EXCLUDED.payment_method_id,
      currency = EXCLUDED.currency,
      total_amount = EXCLUDED.total_amount,
      open_balance = EXCLUDED.open_balance,
      paid_status = EXCLUDED.paid_status,
      posting_status = EXCLUDED.posting_status,
      ar_ap_side = EXCLUDED.ar_ap_side,
      cash_impact_side = EXCLUDED.cash_impact_side,
      job_id = EXCLUDED.job_id,
      receipt_status = CASE
        WHEN qbo_transaction_index.receipt_status = 'attached' THEN 'attached'
        ELSE EXCLUDED.receipt_status
      END,
      approval_status = EXCLUDED.approval_status,
      suspicious_status = EXCLUDED.suspicious_status,
      missing_data_status = EXCLUDED.missing_data_status,
      last_updated_time = EXCLUDED.last_updated_time,
      updated_at = NOW()
    RETURNING *
  `;

  const transaction = rows[0];
  const lines = normalizeQboTransactionLines(entityType, payload);
  await sql`DELETE FROM qbo_transaction_lines WHERE transaction_index_id = ${transaction.id}`;
  if (lines.length) {
    const linePayload = lines.map((line) => ({
      entity_type: line.entityType,
      qbo_id: line.qboId,
      qbo_line_id: line.qboLineId,
      line_num: line.lineNum,
      description: line.description,
      amount: line.amount,
      detail_type: line.detailType,
      posting_type: line.postingType,
      account_ref_id: line.accountRefId,
      item_ref_id: line.itemRefId,
      customer_ref_id: line.customerRefId,
      class_ref_id: line.classRefId,
      department_ref_id: line.departmentRefId,
      project_ref_id: line.projectRefId,
      billable_status: line.billableStatus,
      tax_code_ref_id: line.taxCodeRefId,
      quantity: line.quantity,
      unit_price: line.unitPrice,
      service_date: line.serviceDate,
      raw_line_json: line.rawLine || {},
    }));
    await sql`
      INSERT INTO qbo_transaction_lines (
        transaction_index_id, org_id, realm_id, entity_type, qbo_id, qbo_line_id, line_num,
        description, amount, detail_type, posting_type, account_ref_id, item_ref_id, customer_ref_id,
        class_ref_id, department_ref_id, project_ref_id, billable_status, tax_code_ref_id,
        quantity, unit_price, service_date, raw_line_json
      )
      SELECT
        ${transaction.id}, ${orgId}, ${realmId}, line.entity_type, line.qbo_id, line.qbo_line_id,
        line.line_num, line.description, line.amount, line.detail_type, line.posting_type, line.account_ref_id,
        line.item_ref_id, line.customer_ref_id, line.class_ref_id, line.department_ref_id,
        line.project_ref_id, line.billable_status, line.tax_code_ref_id, line.quantity,
        line.unit_price, line.service_date, line.raw_line_json
      FROM jsonb_to_recordset(${safeJson(linePayload)}::jsonb) AS line(
        entity_type TEXT, qbo_id TEXT, qbo_line_id TEXT, line_num INTEGER,
        description TEXT, amount NUMERIC, detail_type TEXT, posting_type TEXT, account_ref_id TEXT,
        item_ref_id TEXT, customer_ref_id TEXT, class_ref_id TEXT, department_ref_id TEXT,
        project_ref_id TEXT, billable_status TEXT, tax_code_ref_id TEXT, quantity NUMERIC,
        unit_price NUMERIC, service_date DATE, raw_line_json JSONB
      )
    `;
  }
  return mapTransaction(transaction);
}

export async function upsertQboEntityMirror({
  orgId = QBO_ORG_ID,
  realmId,
  entityType,
  payload,
  source = "QuickBooks",
} = {}) {
  const raw = await upsertQboRawEntity({
    orgId,
    realmId,
    entityType,
    qboId: payload?.Id || payload?.id,
    payload,
    source,
  });
  const deleted = payload?.status === "Deleted" || payload?.Status === "Deleted";
  if (deleted) {
    await ensureQboSchema();
    const sql = getSqlClient();
    if (QBO_TRANSACTION_ENTITY_TYPES.includes(entityType)) {
      await sql`
        DELETE FROM qbo_transaction_index
        WHERE org_id = ${orgId} AND realm_id = ${realmId}
          AND entity_type = ${entityType} AND qbo_id = ${String(payload?.Id || payload?.id || "")}
      `;
    } else if (QBO_LIST_ENTITY_TYPES.includes(entityType)) {
      await sql`
        DELETE FROM qbo_list_entity_index
        WHERE org_id = ${orgId} AND realm_id = ${realmId}
          AND entity_type = ${entityType} AND qbo_id = ${String(payload?.Id || payload?.id || "")}
      `;
    }
    return { raw, normalized: null, deleted: true };
  }
  let normalized = null;
  if (QBO_TRANSACTION_ENTITY_TYPES.includes(entityType)) {
    normalized = await upsertQboTransactionIndex({ orgId, realmId, entityType, payload });
  } else if (QBO_LIST_ENTITY_TYPES.includes(entityType)) {
    normalized = await upsertQboListEntityIndex({ orgId, realmId, entityType, payload });
  } else if (entityType === "Attachable") {
    const references = normalizeQboAttachableReferences(payload)
      .filter((reference) => QBO_TRANSACTION_ENTITY_TYPES.includes(reference.entityType));
    if (references.length) {
      await ensureQboSchema();
      const sql = getSqlClient();
      for (const reference of references) {
        await sql`
          UPDATE qbo_transaction_index
          SET receipt_status = 'attached', updated_at = NOW()
          WHERE org_id = ${orgId} AND realm_id = ${realmId}
            AND entity_type = ${reference.entityType} AND qbo_id = ${reference.qboId}
        `;
      }
    }
    normalized = { references };
  }
  return { raw, normalized };
}

// Commit the signed events and their work in one statement before acknowledging Intuit.
export async function enqueueQboCloudEvents(events) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const [result] = await sql`
    WITH inserted AS (
      INSERT INTO qbo_webhook_events (
        org_id, realm_id, intuit_event_id, intuit_entity_id, entity_type, event_type,
        event_time, raw_payload, signature_valid
      )
      SELECT DISTINCT ON (connection.realm_id, event->>'id')
        connection.org_id, connection.realm_id, event->>'id', event->>'intuitentityid',
        COALESCE(types.name, split_part(event->>'type', '.', 2)),
        split_part(event->>'type', '.', 3), (event->>'time')::timestamptz, event, TRUE
      FROM jsonb_array_elements(${safeJson(events)}::jsonb) event
      JOIN qbo_connections connection ON connection.org_id = ${QBO_ORG_ID}
        AND connection.realm_id = event->>'intuitaccountid'
        AND connection.environment = ${getQboOAuthConfig().environment}
        AND connection.status = 'connected' AND connection.disconnected_at IS NULL
      LEFT JOIN unnest(${QBO_CORE_ENTITY_TYPES}::text[]) types(name)
        ON lower(types.name) = lower(split_part(event->>'type', '.', 2))
      ON CONFLICT DO NOTHING
      RETURNING org_id, realm_id, entity_type, event_time, intuit_entity_id, event_type
    ), touched AS (
      UPDATE qbo_connections c SET last_webhook_received_at = NOW()
      FROM (SELECT DISTINCT org_id, realm_id FROM inserted) i
      WHERE c.org_id=i.org_id AND c.realm_id=i.realm_id
    ), grouped AS (
      SELECT org_id, realm_id, entity_type = ANY(${QBO_CDC_ENTITY_TYPES}::text[]) AS cdc,
        array_agg(DISTINCT entity_type) AS types, min(event_time) AS earliest, count(*) AS events,
        jsonb_agg(jsonb_build_array(entity_type, intuit_entity_id, event_type))
          FILTER (WHERE entity_type <> ALL(${QBO_CDC_ENTITY_TYPES}::text[])) AS targets
      FROM inserted WHERE entity_type = ANY(${QBO_CORE_ENTITY_TYPES}::text[])
      GROUP BY 1,2,3
    ), queued AS (
      INSERT INTO qbo_sync_runs (org_id, realm_id, job_type, status, entity_types, source, metadata_json)
      SELECT org_id, realm_id, CASE WHEN cdc THEN 'qbo.webhookIngest' ELSE 'qbo.entityImport' END,
        'pending', types, 'webhook', jsonb_build_object('eventCount', events,
        'changedSince', earliest - interval '1 minute', 'maxPages', 50, 'cloudBatch', '1', 'targets', coalesce(targets, '[]'::jsonb))
      FROM grouped
      ON CONFLICT (org_id, realm_id, job_type)
        WHERE status='pending' AND metadata_json->>'cloudBatch'='1'
      DO UPDATE SET entity_types = ARRAY(
          SELECT DISTINCT unnest(qbo_sync_runs.entity_types || EXCLUDED.entity_types)
        ), metadata_json = qbo_sync_runs.metadata_json || jsonb_build_object(
          'changedSince', LEAST((qbo_sync_runs.metadata_json->>'changedSince')::timestamptz,
                                (EXCLUDED.metadata_json->>'changedSince')::timestamptz),
          'targets', (qbo_sync_runs.metadata_json->'targets') || (EXCLUDED.metadata_json->'targets'),
          'eventCount', (qbo_sync_runs.metadata_json->>'eventCount')::bigint +
                        (EXCLUDED.metadata_json->>'eventCount')::bigint
        )
      RETURNING id
    )
    SELECT (SELECT count(*)::int FROM inserted) AS accepted,
      (SELECT count(*)::int FROM queued) AS queued
  `;
  return result;
}

export async function recordQboWebhookPayload({
  orgId = QBO_ORG_ID,
  payload,
  signatureValid = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const notifications = Array.isArray(payload?.eventNotifications) ? payload.eventNotifications : [];
  const inserted = [];
  for (const notification of notifications) {
    const realmId = String(notification?.realmId || "").trim() || null;
    const entities = Array.isArray(notification?.dataChangeEvent?.entities)
      ? notification.dataChangeEvent.entities
      : [];
    if (!entities.length) {
      const rows = await sql`
        INSERT INTO qbo_webhook_events (org_id, realm_id, raw_payload, signature_valid)
        VALUES (${orgId}, ${realmId}, ${safeJson(notification)}, ${Boolean(signatureValid)})
        RETURNING *
      `;
      inserted.push(rows[0]);
      continue;
    }
    for (const entity of entities) {
      const entityId = String(entity?.id || "").trim() || null;
      const entityType = String(entity?.name || "").trim() || null;
      const eventType = String(entity?.operation || "").trim() || null;
      const eventTime = entity?.lastUpdated || null;
      const rows = await sql`
        INSERT INTO qbo_webhook_events (
          org_id, realm_id, intuit_event_id, intuit_entity_id, entity_type, event_type,
          event_time, raw_payload, signature_valid
        )
        SELECT
          ${orgId}, ${realmId}, ${entityId}, ${entityId},
          ${entityType}, ${eventType}, ${eventTime},
          ${safeJson({ notification, entity })}, ${Boolean(signatureValid)}
        WHERE NOT EXISTS (
          SELECT 1
          FROM qbo_webhook_events existing
          WHERE existing.org_id = ${orgId}
            AND existing.realm_id IS NOT DISTINCT FROM ${realmId}
            AND existing.intuit_entity_id IS NOT DISTINCT FROM ${entityId}
            AND existing.entity_type IS NOT DISTINCT FROM ${entityType}
            AND existing.event_type IS NOT DISTINCT FROM ${eventType}
            AND existing.event_time IS NOT DISTINCT FROM ${eventTime}::TIMESTAMPTZ
            AND existing.received_at >= NOW() - INTERVAL '7 days'
        )
        RETURNING id, realm_id, entity_type, event_type, event_time, received_at
      `;
      if (rows[0]) inserted.push(rows[0]);
    }
    if (realmId) {
      await sql`
        UPDATE qbo_connections
        SET last_webhook_received_at = NOW(), updated_at = NOW()
        WHERE org_id = ${orgId} AND realm_id = ${realmId}
      `;
    }
  }
  return inserted;
}

export async function queueQboApprovalAction({
  orgId = QBO_ORG_ID,
  realmId = null,
  entityType = null,
  qboId = null,
  actionType,
  riskLevel = "normal",
  summary,
  requestedByUserId = null,
  requestPayload = {},
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO qbo_approval_actions (
      org_id, realm_id, entity_type, qbo_id, action_type, risk_level, summary,
      requested_by_user_id, request_payload_json
    )
    VALUES (
      ${orgId}, ${realmId || null}, ${entityType || null}, ${qboId || null},
      ${String(actionType || "update").slice(0, 64)}, ${String(riskLevel || "normal").slice(0, 32)},
      ${String(summary || "QuickBooks action pending review.").slice(0, 500)},
      ${requestedByUserId || null}, ${safeJson(requestPayload)}
    )
    RETURNING *
  `;
  return mapApprovalAction(rows[0]);
}

export async function getOrCreateApprovedQboAiAction({
  orgId = QBO_ORG_ID,
  aiProposalId,
  realmId,
  entityType,
  summary,
  actorUserId,
  requestPayload,
} = {}) {
  const proposalId = String(aiProposalId || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(proposalId)) {
    throw new Error("AI proposal id is required for QuickBooks execution.");
  }
  if (!realmId || !entityType || !actorUserId) throw new Error("QuickBooks execution context is incomplete.");
  await ensureQboSchema();
  const sql = getSqlClient();
  await sql`
    INSERT INTO qbo_approval_actions (
      org_id, ai_proposal_id, realm_id, entity_type, action_type, status,
      risk_level, summary, requested_by_user_id, reviewed_by_user_id,
      reviewed_at, request_payload_json
    ) VALUES (
      ${orgId}, ${proposalId}, ${realmId}, ${entityType}, 'create', 'approved',
      'high', ${String(summary || "AI QuickBooks create approved.").slice(0, 500)},
      ${actorUserId}, ${actorUserId}, NOW(), ${safeJson(requestPayload || {})}
    )
    ON CONFLICT (org_id, ai_proposal_id) WHERE ai_proposal_id IS NOT NULL DO NOTHING
  `;
  const rows = await sql`
    SELECT * FROM qbo_approval_actions
    WHERE org_id = ${orgId} AND ai_proposal_id = ${proposalId}
      AND request_payload_json = ${safeJson(requestPayload || {})}::jsonb
    LIMIT 1
  `;
  const action = mapApprovalAction(rows[0]);
  if (!action || action.realmId !== realmId || action.entityType !== entityType || action.actionType !== "create") {
    throw new Error("QuickBooks AI approval does not match the reviewed proposal.");
  }
  return action;
}

export async function decideQboApprovalAction({
  orgId = QBO_ORG_ID,
  id,
  status,
  reviewedByUserId = null,
  resultPayload = {},
} = {}) {
  const normalized = normalizedStatus(status);
  if (!["approved", "rejected", "cancelled"].includes(normalized)) {
    throw new Error("Approval status must be approved, rejected, or cancelled.");
  }
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE qbo_approval_actions
    SET
      status = ${normalized},
      reviewed_by_user_id = ${reviewedByUserId || null},
      reviewed_at = NOW(),
      result_payload_json = ${safeJson(resultPayload)},
      updated_at = NOW()
    WHERE org_id = ${orgId}
      AND id = ${id}
      AND status = 'pending'
    RETURNING *
  `;
  return mapApprovalAction(rows[0]);
}

export async function getQboApprovalAction({ orgId = QBO_ORG_ID, id } = {}) {
  const cleanId = String(id || "").trim();
  if (!cleanId) return null;
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT *
    FROM qbo_approval_actions
    WHERE org_id = ${orgId} AND id = ${cleanId}
    LIMIT 1
  `;
  return mapApprovalAction(rows[0]);
}

export async function updateQboApprovalExecution({
  orgId = QBO_ORG_ID,
  id,
  status,
  resultPayload = {},
  reviewedByUserId = null,
} = {}) {
  const cleanId = String(id || "").trim();
  if (!cleanId) throw new Error("Approval id is required.");
  const nextStatus = normalizedStatus(status);
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE qbo_approval_actions
    SET
      status = ${nextStatus},
      reviewed_by_user_id = COALESCE(${reviewedByUserId || null}, reviewed_by_user_id),
      reviewed_at = COALESCE(reviewed_at, NOW()),
      result_payload_json = COALESCE(result_payload_json, '{}'::jsonb) || ${safeJson(resultPayload)}::jsonb,
      updated_at = NOW()
    WHERE org_id = ${orgId} AND id = ${cleanId}
      AND (${nextStatus} <> 'executing' OR status = 'approved')
    RETURNING *
  `;
  if (nextStatus === "executing" && !rows[0]) {
    throw Object.assign(new Error("QuickBooks approval is already executing or no longer approved."), { code: "QBO_APPROVAL_ALREADY_CLAIMED" });
  }
  return mapApprovalAction(rows[0]);
}

export async function listQboClosePeriods({ orgId = QBO_ORG_ID, limit = 12 } = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT *
    FROM qbo_close_periods
    WHERE org_id = ${orgId}
    ORDER BY period_end DESC, created_at DESC
    LIMIT ${Math.max(1, Math.min(50, Number(limit) || 12))}
  `;
  return rows.map(mapClosePeriod);
}

export async function upsertQboClosePeriod({
  orgId = QBO_ORG_ID,
  periodStart,
  periodEnd,
  status = "closed",
  closedByUserId = null,
  exceptionsRemaining = 0,
  reportSnapshotIds = [],
  notes = "",
} = {}) {
  const cleanStatus = String(status || "closed").trim().toLowerCase();
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO qbo_close_periods (
      org_id, period_start, period_end, status, closed_by_user_id, closed_at,
      exceptions_remaining, report_snapshot_ids, notes
    )
    VALUES (
      ${orgId}, ${periodStart}, ${periodEnd}, ${cleanStatus},
      ${cleanStatus === "closed" ? closedByUserId || null : null},
      ${cleanStatus === "closed" ? new Date().toISOString() : null},
      ${Math.max(0, Number(exceptionsRemaining) || 0)},
      ${reportSnapshotIds.map((id) => Number(id)).filter(Number.isFinite)},
      ${String(notes || "").slice(0, 2000)}
    )
    ON CONFLICT (org_id, period_start, period_end)
    DO UPDATE SET
      status = EXCLUDED.status,
      closed_by_user_id = EXCLUDED.closed_by_user_id,
      closed_at = EXCLUDED.closed_at,
      exceptions_remaining = EXCLUDED.exceptions_remaining,
      report_snapshot_ids = EXCLUDED.report_snapshot_ids,
      notes = EXCLUDED.notes,
      updated_at = NOW()
    RETURNING *
  `;
  await recordQboAuditEvent({
    orgId,
    actorUserId: closedByUserId,
    action: "qbo.close_period_upsert",
    metadata: {
      periodStart,
      periodEnd,
      status: cleanStatus,
      exceptionsRemaining: Math.max(0, Number(exceptionsRemaining) || 0),
    },
  });
  return mapClosePeriod(rows[0]);
}

export async function listQboExceptionRules({ orgId = QBO_ORG_ID, limit = 50, includeDisabled = true } = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT *
    FROM qbo_exception_rules
    WHERE org_id = ${orgId}
      AND (${Boolean(includeDisabled)} OR enabled = TRUE)
    ORDER BY enabled DESC, severity DESC, updated_at DESC, id DESC
    LIMIT ${Math.max(1, Math.min(200, Number(limit) || 50))}
  `;
  return rows.map(mapExceptionRule);
}

export async function upsertQboExceptionRule({
  orgId = QBO_ORG_ID,
  id = null,
  name,
  description = "",
  entityTypes = [],
  condition = {},
  severity = "medium",
  action = "review",
  enabled = true,
  createdByUserId = null,
} = {}) {
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("Exception rule name is required.");
  const cleanId = String(id || "").trim();
  const cleanEntityTypes = Array.isArray(entityTypes)
    ? entityTypes.map((entityType) => String(entityType || "").trim()).filter(Boolean).slice(0, 30)
    : [];
  const cleanSeverity = String(severity || "medium").trim().toLowerCase();
  const cleanAction = String(action || "review").trim().toLowerCase();
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = cleanId ? await sql`
    UPDATE qbo_exception_rules
    SET
      name = ${cleanName.slice(0, 160)},
      description = ${String(description || "").slice(0, 1000)},
      entity_types = ${cleanEntityTypes},
      condition_json = ${safeJson(condition && typeof condition === "object" && !Array.isArray(condition) ? condition : {})},
      severity = ${cleanSeverity.slice(0, 32)},
      action = ${cleanAction.slice(0, 64)},
      enabled = ${Boolean(enabled)},
      updated_at = NOW()
    WHERE org_id = ${orgId} AND id = ${cleanId}
    RETURNING *
  ` : await sql`
    INSERT INTO qbo_exception_rules (
      org_id, name, description, entity_types, condition_json, severity, action, enabled, created_by_user_id
    )
    VALUES (
      ${orgId}, ${cleanName.slice(0, 160)}, ${String(description || "").slice(0, 1000)},
      ${cleanEntityTypes}, ${safeJson(condition && typeof condition === "object" && !Array.isArray(condition) ? condition : {})},
      ${cleanSeverity.slice(0, 32)}, ${cleanAction.slice(0, 64)}, ${Boolean(enabled)}, ${createdByUserId || null}
    )
    RETURNING *
  `;
  if (!rows[0]) {
    const error = new Error("QuickBooks exception rule not found.");
    error.code = "QBO_EXCEPTION_RULE_NOT_FOUND";
    throw error;
  }
  await recordQboAuditEvent({
    orgId,
    actorUserId: createdByUserId,
    action: cleanId ? "qbo.exception_rule_update" : "qbo.exception_rule_create",
    metadata: {
      ruleId: rows[0].id,
      name: rows[0].name,
      severity: rows[0].severity,
      enabled: rows[0].enabled,
    },
  });
  return mapExceptionRule(rows[0]);
}

function qboExceptionMatchQuery(sql, { orgId, realmId = "", limit = 40, status = "open" } = {}) {
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 40));
  const normalizedStatus = String(status || "open").trim().toLowerCase();
  const normalizedRealmId = String(realmId || "").trim();
  return sql`
    WITH enabled_rules AS (
      SELECT
        rule.*,
        rule.condition_json->>'signal' AS signal,
        CASE
          WHEN rule.condition_json->>'amountMin' ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (rule.condition_json->>'amountMin')::NUMERIC
          ELSE 0
        END AS amount_min,
        CASE
          WHEN rule.condition_json->>'windowDays' ~ '^[0-9]+$' THEN (rule.condition_json->>'windowDays')::INT
          ELSE 7
        END AS window_days,
        CASE
          WHEN rule.condition_json->>'olderThanDays' ~ '^[0-9]+$' THEN (rule.condition_json->>'olderThanDays')::INT
          ELSE 90
        END AS older_than_days,
        CASE
          WHEN rule.condition_json->>'dueWithinDays' ~ '^-?[0-9]+$' THEN (rule.condition_json->>'dueWithinDays')::INT
          ELSE 0
        END AS due_within_days
      FROM qbo_exception_rules rule
      WHERE rule.org_id = ${orgId}
        AND rule.enabled = TRUE
    ),
    matched AS (
      SELECT
        rule.id AS rule_id,
        rule.name AS rule_name,
        rule.description,
        rule.severity,
        rule.action,
        rule.signal,
        txn.id AS transaction_id,
        txn.realm_id,
        txn.entity_type,
        txn.qbo_id,
        txn.doc_number,
        txn.txn_date,
        txn.due_date,
        txn.total_amount,
        txn.open_balance,
        txn.vendor_id,
        txn.customer_id,
        txn.receipt_status,
        txn.missing_data_status,
        txn.suspicious_status,
        txn.approval_status,
        txn.created_at,
        txn.updated_at
      FROM enabled_rules rule
      JOIN qbo_transaction_index txn
        ON txn.org_id = rule.org_id
        AND (CARDINALITY(rule.entity_types) = 0 OR txn.entity_type = ANY(rule.entity_types))
      WHERE
        (
          rule.signal = 'missing_receipt'
          AND txn.receipt_status IN ('missing', 'required')
          AND ABS(COALESCE(txn.total_amount, 0)) >= rule.amount_min
        )
        OR (
          rule.signal = 'missing_job_assignment'
          AND txn.local_project_id IS NULL
          AND txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate')
          AND ABS(COALESCE(txn.total_amount, 0)) >= rule.amount_min
        )
        OR (
          rule.signal = 'duplicate_party_amount'
          AND txn.txn_date IS NOT NULL
          AND txn.total_amount IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM qbo_transaction_index other
            WHERE other.org_id = txn.org_id
              AND other.id <> txn.id
              AND COALESCE(other.vendor_id, other.customer_id, other.account_id, '') = COALESCE(txn.vendor_id, txn.customer_id, txn.account_id, '')
              AND other.total_amount = txn.total_amount
              AND other.txn_date BETWEEN txn.txn_date - (rule.window_days || ' days')::INTERVAL AND txn.txn_date + (rule.window_days || ' days')::INTERVAL
          )
        )
        OR (
          rule.signal = 'large_journal_entry'
          AND txn.entity_type = 'JournalEntry'
          AND ABS(COALESCE(txn.total_amount, 0)) >= rule.amount_min
        )
        OR (
          rule.signal = 'old_period_change'
          AND (
            txn.txn_date < CURRENT_DATE - (rule.older_than_days || ' days')::INTERVAL
            OR EXISTS (
              SELECT 1
              FROM qbo_close_periods period
              WHERE period.org_id = txn.org_id
                AND period.status = 'closed'
                AND txn.txn_date BETWEEN period.period_start AND period.period_end
            )
          )
        )
        OR (
          rule.signal = 'overdue_bill'
          AND txn.entity_type = 'Bill'
          AND txn.paid_status = 'open'
          AND txn.due_date < CURRENT_DATE + (rule.due_within_days || ' days')::INTERVAL
        )
        OR (
          rule.signal = 'overdue_invoice'
          AND txn.entity_type = 'Invoice'
          AND txn.paid_status = 'open'
          AND txn.due_date < CURRENT_DATE + (rule.due_within_days || ' days')::INTERVAL
        )
        OR (
          rule.signal = 'vendor_credit_older_than'
          AND txn.entity_type = 'VendorCredit'
          AND txn.txn_date < CURRENT_DATE - (rule.older_than_days || ' days')::INTERVAL
          AND COALESCE(txn.open_balance, txn.total_amount, 0) <> 0
        )
    )
    SELECT
      matched.*,
      review.status AS review_status,
      review.note AS review_note,
      review.reviewed_by_user_id,
      review.reviewed_at,
      vendor.display_name AS vendor_name,
      customer.display_name AS customer_name
    FROM matched
    LEFT JOIN qbo_exception_reviews review
      ON review.org_id = ${orgId}
      AND review.rule_id = matched.rule_id
      AND review.transaction_index_id = matched.transaction_id
    LEFT JOIN qbo_list_entity_index vendor
      ON vendor.org_id = ${orgId}
      AND vendor.realm_id = matched.realm_id
      AND vendor.entity_type = 'Vendor'
      AND vendor.qbo_id = matched.vendor_id
    LEFT JOIN qbo_list_entity_index customer
      ON customer.org_id = ${orgId}
      AND customer.realm_id = matched.realm_id
      AND customer.entity_type = 'Customer'
      AND customer.qbo_id = matched.customer_id
    WHERE (
      ${normalizedStatus} = 'all'
      OR (${normalizedStatus} = 'open' AND COALESCE(review.status, 'pending') = 'pending')
      OR COALESCE(review.status, 'pending') = ${normalizedStatus}
    )
      AND ${normalizedRealmId} <> ''
      AND matched.realm_id = ${normalizedRealmId}
    ORDER BY
      CASE matched.severity
        WHEN 'critical' THEN 1
        WHEN 'high' THEN 2
        WHEN 'medium' THEN 3
        ELSE 4
      END,
      matched.due_date ASC NULLS LAST,
      matched.txn_date ASC NULLS LAST,
      matched.updated_at DESC
    LIMIT ${normalizedLimit}
  `;
}

export async function listQboExceptionMatches({ orgId = QBO_ORG_ID, limit = 40, status = "open" } = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const realmId = await getConnectedQboRealmId(orgId);
  const rows = await qboExceptionMatchQuery(sql, { orgId, realmId, limit, status });
  return rows.map(mapExceptionMatch);
}

export async function updateQboExceptionMatchReview({
  orgId = QBO_ORG_ID,
  ruleId,
  transactionId,
  status,
  reviewedByUserId = null,
  note = "",
} = {}) {
  const cleanRuleId = String(ruleId || "").trim();
  const cleanTransactionId = String(transactionId || "").trim();
  const cleanStatus = String(status || "").trim().toLowerCase();
  if (!cleanRuleId || !cleanTransactionId) throw new Error("Rule and transaction are required.");
  if (!["pending", "resolved", "rejected", "sent_to_accountant"].includes(cleanStatus)) {
    throw new Error("Unsupported exception review status.");
  }
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO qbo_exception_reviews (
      org_id, rule_id, transaction_index_id, status, reviewed_by_user_id, reviewed_at, note
    )
    VALUES (
      ${orgId}, ${cleanRuleId}, ${cleanTransactionId}, ${cleanStatus},
      ${reviewedByUserId || null}, NOW(), ${String(note || "").slice(0, 1000)}
    )
    ON CONFLICT (org_id, rule_id, transaction_index_id)
    DO UPDATE SET
      status = EXCLUDED.status,
      reviewed_by_user_id = EXCLUDED.reviewed_by_user_id,
      reviewed_at = EXCLUDED.reviewed_at,
      note = EXCLUDED.note,
      updated_at = NOW()
    RETURNING *
  `;
  await recordQboAuditEvent({
    orgId,
    actorUserId: reviewedByUserId,
    action: "qbo.exception_review",
    metadata: {
      ruleId: cleanRuleId,
      transactionId: cleanTransactionId,
      status: cleanStatus,
      note: String(note || "").slice(0, 300),
    },
  });
  return {
    id: String(rows[0].id),
    ruleId: String(rows[0].rule_id),
    transactionId: String(rows[0].transaction_index_id),
    status: rows[0].status,
    reviewedByUserId: rows[0].reviewed_by_user_id ? String(rows[0].reviewed_by_user_id) : null,
    reviewedAt: rows[0].reviewed_at,
    note: rows[0].note || "",
  };
}

export async function getQboTransactionPeriodRisk({
  orgId = QBO_ORG_ID,
  realmId = "",
  entityType,
  qboId,
} = {}) {
  const cleanEntityType = String(entityType || "").trim();
  const cleanQboId = String(qboId || "").trim();
  const cleanRealmId = String(realmId || "").trim();
  if (!cleanEntityType || !cleanQboId || !QBO_TRANSACTION_ENTITY_TYPES.includes(cleanEntityType)) {
    return { found: false, closedPeriod: null, oldUnresolved: false };
  }

  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      txn.id,
      txn.realm_id,
      txn.entity_type,
      txn.qbo_id,
      txn.txn_date,
      txn.doc_number,
      txn.total_amount,
      txn.receipt_status,
      txn.missing_data_status,
      txn.suspicious_status,
      txn.approval_status,
      period.id AS period_id,
      period.period_start,
      period.period_end,
      period.status AS period_status,
      (
        txn.txn_date < CURRENT_DATE - INTERVAL '90 days'
        AND (
          txn.receipt_status IN ('missing', 'required')
          OR txn.missing_data_status IN ('missing', 'needs_review')
          OR txn.suspicious_status IN ('flagged', 'needs_review')
          OR txn.approval_status IN ('pending', 'required')
        )
      ) AS old_unresolved
    FROM qbo_transaction_index txn
    LEFT JOIN LATERAL (
      SELECT *
      FROM qbo_close_periods period
      WHERE period.org_id = txn.org_id
        AND period.status = 'closed'
        AND txn.txn_date BETWEEN period.period_start AND period.period_end
      ORDER BY period.period_end DESC
      LIMIT 1
    ) period ON TRUE
    WHERE txn.org_id = ${orgId}
      AND txn.entity_type = ${cleanEntityType}
      AND txn.qbo_id = ${cleanQboId}
      AND (${cleanRealmId} = '' OR txn.realm_id = ${cleanRealmId})
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return { found: false, closedPeriod: null, oldUnresolved: false };
  return {
    found: true,
    transaction: {
      id: String(row.id),
      realmId: row.realm_id,
      entityType: row.entity_type,
      qboId: row.qbo_id,
      txnDate: row.txn_date,
      docNumber: row.doc_number,
      totalAmount: asNumber(row.total_amount),
      receiptStatus: row.receipt_status,
      missingDataStatus: row.missing_data_status,
      suspiciousStatus: row.suspicious_status,
      approvalStatus: row.approval_status,
    },
    closedPeriod: row.period_id ? {
      id: String(row.period_id),
      periodStart: row.period_start,
      periodEnd: row.period_end,
      status: row.period_status,
    } : null,
    oldUnresolved: Boolean(row.old_unresolved),
  };
}

export async function updateQboTransactionReview({
  orgId = QBO_ORG_ID,
  id,
  actorUserId = null,
  receiptStatus,
  approvalStatus,
  suspiciousStatus,
  missingDataStatus,
  localProjectId,
} = {}) {
  const cleanId = String(id || "").trim();
  if (!cleanId) throw new Error("Transaction id is required.");

  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const rows = await sql`
    UPDATE qbo_transaction_index
    SET
      receipt_status = COALESCE(${normalizeSetValue(receiptStatus, RECEIPT_STATUS_SET)}, receipt_status),
      approval_status = COALESCE(${normalizeSetValue(approvalStatus, APPROVAL_STATUS_SET)}, approval_status),
      suspicious_status = COALESCE(${normalizeSetValue(suspiciousStatus, SUSPICIOUS_STATUS_SET)}, suspicious_status),
      missing_data_status = COALESCE(${normalizeSetValue(missingDataStatus, MISSING_DATA_STATUS_SET)}, missing_data_status),
      local_project_id = COALESCE(${localProjectId === undefined ? null : String(localProjectId || "").trim() || null}, local_project_id),
      updated_at = NOW()
    WHERE org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND realm_id = ${activeRealmId}
      AND id = ${cleanId}
    RETURNING *
  `;
  if (!rows[0]) {
    const error = new Error("QuickBooks transaction not found.");
    error.code = "QBO_TRANSACTION_NOT_FOUND";
    throw error;
  }
  await recordQboAuditEvent({
    actorUserId,
    action: "qbo.transaction_review",
    realmId: rows[0].realm_id,
    entityType: rows[0].entity_type,
    qboId: rows[0].qbo_id,
    metadata: {
      receiptStatus,
      approvalStatus,
      suspiciousStatus,
      missingDataStatus,
      localProjectId,
    },
  });
  return mapTransaction(rows[0]);
}

export async function hasAccountingRecord({ realm, type, id }) {
  await ensureQboSchema();
  const sql = getSqlClient();
  if (await getConnectedQboRealmId(QBO_ORG_ID) !== realm) return null;
  const [record] = await sql`
    SELECT 1 FROM qbo_raw_entities WHERE org_id = ${QBO_ORG_ID} AND realm_id = ${realm}
      AND entity_type = ${type} AND qbo_id = ${id}
    UNION ALL SELECT 1 FROM qbo_transaction_index WHERE org_id = ${QBO_ORG_ID} AND realm_id = ${realm}
      AND entity_type = ${type} AND qbo_id = ${id}
    UNION ALL SELECT 1 FROM qbo_report_snapshots WHERE ${type} = '@report' AND org_id = ${QBO_ORG_ID} AND id::text = ${id} AND (realm_id IS NULL OR realm_id = ${realm})
    UNION ALL SELECT 1 FROM qbo_sync_runs WHERE ${type} = '@sync' AND org_id = ${QBO_ORG_ID} AND id::text = ${id} AND (realm_id IS NULL OR realm_id = ${realm})
    UNION ALL SELECT 1 FROM qbo_audit_events WHERE ${type} = '@audit' AND org_id = ${QBO_ORG_ID} AND id::text = ${id} AND (realm_id IS NULL OR realm_id = ${realm})
    UNION ALL SELECT 1 FROM qbo_webhook_events WHERE ${type} = '@webhook' AND org_id = ${QBO_ORG_ID} AND id::text = ${id} AND (realm_id IS NULL OR realm_id = ${realm})
    UNION ALL SELECT 1 FROM qbo_list_entity_index WHERE org_id=${QBO_ORG_ID} AND realm_id=${realm} AND entity_type=${type} AND qbo_id=${id}
    UNION ALL SELECT 1 FROM qbo_approval_actions WHERE ${type}='@approval' AND org_id=${QBO_ORG_ID} AND realm_id=${realm} AND id::text=${id}
    UNION ALL SELECT 1 FROM qbo_exception_rules WHERE ${type} = '@rule' AND org_id = ${QBO_ORG_ID} AND id::text = ${id}
    UNION ALL SELECT 1 FROM qbo_close_periods WHERE ${type} = '@period' AND org_id = ${QBO_ORG_ID} AND id::text = ${id} LIMIT 1`;
  return Boolean(record);
}

export async function accountingDiscussion({ realm, type, id, body, parent, mentions = [], attachmentIds = [], noteId, reaction, active, action, revision, resolved }, user) {
  if (!await hasAccountingRecord({ realm, type, id })) return null;
  const sql = getSqlClient();
  let postedId = null;
  if (action === "resolve") await sql`INSERT INTO qbo_discussion_states VALUES (${QBO_ORG_ID},${realm},${type},${id},${resolved})
    ON CONFLICT(org_id,realm_id,entity_type,qbo_id) DO UPDATE SET resolved=excluded.resolved`;
  if (action === "edit" || action === "delete") {
    const changed = await sql`UPDATE qbo_transaction_notes SET
      body=CASE WHEN ${action}='edit' THEN ${body || ""} ELSE body END,
      mentions=CASE WHEN ${action}='edit' THEN ${JSON.stringify(mentions)}::jsonb ELSE mentions END,
      edited_at=NOW(),deleted_at=CASE WHEN ${action}='delete' THEN NOW() ELSE NULL END, revision=revision+1
      WHERE org_id=${QBO_ORG_ID} AND realm_id=${realm} AND entity_type=${type} AND qbo_id=${id}
      AND id=${noteId} AND created_by_user_id=${user.id} AND revision=${revision} AND deleted_at IS NULL RETURNING id`;
    if (!changed.length) throw Object.assign(new Error("This update has changed or is no longer editable."), {status:409});
  }
  if (reaction) {
    const [note] = await sql`SELECT id FROM qbo_transaction_notes WHERE org_id = ${QBO_ORG_ID} AND realm_id = ${realm}
      AND entity_type = ${type} AND qbo_id = ${id} AND id = ${noteId} AND deleted_at IS NULL`;
    if (!note) return null;
    if (active) await sql`INSERT INTO qbo_note_reactions (note_id,user_id,reaction)
      VALUES (${note.id},${user.id},${reaction}) ON CONFLICT DO NOTHING`;
    else await sql`DELETE FROM qbo_note_reactions WHERE note_id = ${note.id} AND user_id = ${user.id} AND reaction = ${reaction}`;
  }
  if (body && !action) {
    const inserted = await sql`
      INSERT INTO qbo_transaction_notes (org_id, realm_id, entity_type, qbo_id, transaction_index_id,
        body, parent_note_id, created_by_user_id, author_label, mentions, attachment_ids)
      SELECT ${QBO_ORG_ID}, ${realm}, ${type}, ${id},
        (SELECT id FROM qbo_transaction_index WHERE org_id = ${QBO_ORG_ID} AND realm_id = ${realm} AND entity_type = ${type} AND qbo_id = ${id} LIMIT 1),
        ${body}, ${parent}::bigint, ${user.id}, ${user.name || user.email || "Team member"}, ${JSON.stringify(mentions)}::jsonb, ${JSON.stringify(attachmentIds)}::jsonb
      WHERE (SELECT count(*) FROM qbo_discussion_files WHERE org_id=${QBO_ORG_ID} AND realm_id=${realm} AND entity_type=${type}
        AND qbo_id=${id} AND id=ANY(${attachmentIds}::bigint[]))=${attachmentIds.length}
        AND (${parent}::bigint IS NULL OR EXISTS (SELECT 1 FROM qbo_transaction_notes WHERE id = ${parent}
        AND org_id = ${QBO_ORG_ID} AND realm_id = ${realm} AND entity_type = ${type} AND qbo_id = ${id} AND parent_note_id IS NULL AND deleted_at IS NULL))
      RETURNING id`;
    if (!inserted.length) return null;
    postedId = String(inserted[0].id);
  }
  const notes = await sql`SELECT id::text, parent_note_id::text AS parent, CASE WHEN deleted_at IS NULL THEN body ELSE 'This update was deleted.' END AS body, author_label AS author,
    CASE WHEN deleted_at IS NULL THEN mentions ELSE '[]' END AS mentions,
    CASE WHEN deleted_at IS NULL THEN attachment_ids ELSE '[]' END AS "attachmentIds",
    revision, (created_by_user_id=${user.id}) AS mine, (deleted_at IS NOT NULL) AS deleted, edited_at AS "editedAt",
    COALESCE((SELECT jsonb_agg(to_jsonb(r)) FROM (
      SELECT reaction, COUNT(*)::int AS count, bool_or(user_id = ${user.id}) AS "reactedByMe" FROM qbo_note_reactions
      WHERE note_id = qbo_transaction_notes.id GROUP BY reaction) r), '[]') AS reactions,
    created_at AS "createdAt" FROM qbo_transaction_notes WHERE org_id = ${QBO_ORG_ID} AND realm_id = ${realm}
    AND entity_type = ${type} AND qbo_id = ${id} ORDER BY qbo_transaction_notes.id ASC`;
  const [state] = await sql`SELECT resolved FROM qbo_discussion_states WHERE org_id=${QBO_ORG_ID} AND realm_id=${realm}
    AND entity_type=${type} AND qbo_id=${id}`;
  return { notes, postedId, resolved:Boolean(state?.resolved) };
}

export async function accountingRecordFiles({ realm, type, id }, { upload, fileId, author } = {}) {
  if (!await hasAccountingRecord({ realm, type, id })) return null;
  const sql = getSqlClient();
  let uploadedId;
  if (upload) {
    const [saved] = await sql`INSERT INTO qbo_discussion_files (org_id,realm_id,entity_type,qbo_id,pathname,filename,content_type,size_bytes,author)
    VALUES (${QBO_ORG_ID},${realm},${type},${id},${upload.pathname},${upload.name},${upload.contentType},${upload.size},${author})
    ON CONFLICT(pathname) DO UPDATE SET pathname=excluded.pathname RETURNING id::text`;
    uploadedId = saved.id;
  }
  if (fileId) {
    const [file] = await sql`SELECT pathname, filename FROM qbo_discussion_files WHERE org_id=${QBO_ORG_ID}
      AND realm_id=${realm} AND entity_type=${type} AND qbo_id=${id} AND id=${fileId}`;
    return file || null;
  }
  const files = await sql`SELECT id::text, filename, content_type AS "contentType", size_bytes::int AS "sizeBytes", author, created_at AS "createdAt"
    FROM qbo_discussion_files WHERE org_id=${QBO_ORG_ID} AND realm_id=${realm} AND entity_type=${type} AND qbo_id=${id}
    ORDER BY created_at DESC`;
  return upload ? {files,uploadedId} : files;
}

export async function addQboTransactionNote({
  orgId = QBO_ORG_ID,
  transactionId,
  body,
  noteType = "review",
  createdByUserId = null,
} = {}) {
  const cleanTransactionId = String(transactionId || "").trim();
  const cleanBody = String(body || "").trim().slice(0, 4000);
  const cleanNoteType = ["review", "accountant", "internal"].includes(String(noteType || "").trim())
    ? String(noteType).trim()
    : "review";
  if (!cleanTransactionId) throw new Error("Transaction id is required.");
  if (!cleanBody) throw new Error("Transaction note body is required.");

  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const transactionRows = await sql`
    SELECT *
    FROM qbo_transaction_index
    WHERE org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND realm_id = ${activeRealmId}
      AND id = ${cleanTransactionId}
    LIMIT 1
  `;
  const transaction = transactionRows[0];
  if (!transaction) {
    const error = new Error("QuickBooks transaction not found.");
    error.code = "QBO_TRANSACTION_NOT_FOUND";
    throw error;
  }

  const rows = await sql`
    INSERT INTO qbo_transaction_notes (
      org_id, transaction_index_id, realm_id, entity_type, qbo_id, note_type, body, created_by_user_id
    )
    VALUES (
      ${orgId}, ${transaction.id}, ${transaction.realm_id}, ${transaction.entity_type}, ${transaction.qbo_id},
      ${cleanNoteType}, ${cleanBody}, ${createdByUserId || null}
    )
    RETURNING *
  `;
  await recordQboAuditEvent({
    actorUserId: createdByUserId,
    action: cleanNoteType === "accountant" ? "qbo.transaction_note_accountant" : "qbo.transaction_note",
    realmId: transaction.realm_id,
    entityType: transaction.entity_type,
    qboId: transaction.qbo_id,
    metadata: {
      transactionId: String(transaction.id),
      noteType: cleanNoteType,
    },
  });
  return mapTransactionNote(rows[0]);
}

export async function recordQboReceiptEvidence({
  orgId = QBO_ORG_ID,
  transactionId,
  file,
  uploadedByUserId = null,
  uploadToQuickBooksStatus = "queued_for_approval",
} = {}) {
  const cleanTransactionId = String(transactionId || "").trim();
  if (!cleanTransactionId) throw new Error("Transaction id is required.");
  if (!file?.url || !file?.fileName) throw new Error("Receipt file metadata is required.");

  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const transactionRows = await sql`
    SELECT *
    FROM qbo_transaction_index
    WHERE org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND realm_id = ${activeRealmId}
      AND id = ${cleanTransactionId}
    LIMIT 1
  `;
  const transaction = transactionRows[0];
  if (!transaction) {
    const error = new Error("QuickBooks transaction not found.");
    error.code = "QBO_TRANSACTION_NOT_FOUND";
    throw error;
  }

  const rows = await sql`
    INSERT INTO qbo_receipt_evidence (
      org_id, transaction_index_id, realm_id, entity_type, qbo_id, file_name, content_type,
      size_bytes, blob_url, blob_pathname, upload_to_quickbooks_status, uploaded_by_user_id
    )
    VALUES (
      ${orgId}, ${transaction.id}, ${transaction.realm_id}, ${transaction.entity_type}, ${transaction.qbo_id},
      ${file.fileName}, ${file.contentType || "application/octet-stream"}, ${Math.max(0, Number(file.sizeBytes) || 0)},
      ${file.url}, ${file.pathname || null}, ${uploadToQuickBooksStatus}, ${uploadedByUserId || null}
    )
    RETURNING *
  `;

  const updatedRows = await sql`
    UPDATE qbo_transaction_index
    SET receipt_status = 'attached', updated_at = NOW()
    WHERE id = ${transaction.id}
    RETURNING *
  `;

  await recordQboAuditEvent({
    actorUserId: uploadedByUserId,
    action: "qbo.receipt_evidence_upload",
    realmId: transaction.realm_id,
    entityType: transaction.entity_type,
    qboId: transaction.qbo_id,
    metadata: {
      fileName: file.fileName,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      uploadToQuickBooksStatus,
    },
  });

  return {
    receipt: mapReceiptEvidence(rows[0]),
    transaction: mapTransaction(updatedRows[0]),
  };
}

export async function getQboReceiptEvidence({ orgId = QBO_ORG_ID, id } = {}) {
  const cleanId = String(id || "").trim();
  if (!cleanId) return null;
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const rows = await sql`
    SELECT *
    FROM qbo_receipt_evidence
    WHERE org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND realm_id = ${activeRealmId}
      AND id = ${cleanId}
    LIMIT 1
  `;
  return mapReceiptEvidence(rows[0]);
}

export async function markQboReceiptUploadedToQuickBooks({
  orgId = QBO_ORG_ID,
  id,
  qboAttachableId,
  actorUserId = null,
} = {}) {
  const cleanId = String(id || "").trim();
  const cleanAttachableId = String(qboAttachableId || "").trim();
  if (!cleanId || !cleanAttachableId) {
    throw new Error("Receipt id and QuickBooks attachable id are required.");
  }
  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE qbo_receipt_evidence
    SET
      qbo_attachable_id = ${cleanAttachableId},
      upload_to_quickbooks_status = 'uploaded',
      updated_at = NOW()
    WHERE org_id = ${orgId} AND id = ${cleanId}
    RETURNING *
  `;
  const receipt = rows[0];
  if (!receipt) {
    const error = new Error("QuickBooks receipt evidence not found.");
    error.code = "QBO_RECEIPT_NOT_FOUND";
    throw error;
  }
  await recordQboAuditEvent({
    orgId,
    actorUserId,
    action: "qbo.receipt_attachable_uploaded",
    realmId: receipt.realm_id,
    entityType: receipt.entity_type,
    qboId: receipt.qbo_id,
    metadata: {
      receiptEvidenceId: cleanId,
      qboAttachableId: cleanAttachableId,
    },
  });
  return mapReceiptEvidence(receipt);
}

export async function getQboJobLink({ orgId = QBO_ORG_ID, localJobId } = {}) {
  const cleanLocalJobId = String(localJobId || "").trim();
  if (!cleanLocalJobId) return null;
  await ensureQboSchema();
  const rows = await getSqlClient()`SELECT * FROM usatii_job_qbo_links WHERE org_id = ${orgId} AND local_job_id = ${cleanLocalJobId} LIMIT 1`;
  const row = rows[0];
  return row ? {
    id: String(row.id),
    localJobId: row.local_job_id,
    qboCustomerId: row.qbo_customer_id,
    qboProjectRefId: row.qbo_project_ref_id,
    qboClassId: row.qbo_class_id,
    qboDepartmentId: row.qbo_department_id,
    mappingConfidence: asNumber(row.mapping_confidence),
    mappedByUserId: row.mapped_by_user_id ? String(row.mapped_by_user_id) : null,
    mappedAt: row.mapped_at,
  } : null;
}

export async function upsertQboJobLink({
  orgId = QBO_ORG_ID,
  localJobId,
  qboCustomerId = null,
  qboProjectRefId = null,
  qboClassId = null,
  qboDepartmentId = null,
  mappingConfidence = null,
  mappedByUserId = null,
} = {}) {
  const cleanLocalJobId = String(localJobId || "").trim();
  if (!cleanLocalJobId) throw new Error("Local job id is required.");

  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO usatii_job_qbo_links (
      org_id, local_job_id, qbo_customer_id, qbo_project_ref_id, qbo_class_id,
      qbo_department_id, mapping_confidence, mapped_by_user_id
    )
    VALUES (
      ${orgId}, ${cleanLocalJobId}, ${qboCustomerId || null}, ${qboProjectRefId || null},
      ${qboClassId || null}, ${qboDepartmentId || null}, ${mappingConfidence ?? null}, ${mappedByUserId || null}
    )
    ON CONFLICT (org_id, local_job_id)
    DO UPDATE SET
      qbo_customer_id = EXCLUDED.qbo_customer_id,
      qbo_project_ref_id = EXCLUDED.qbo_project_ref_id,
      qbo_class_id = EXCLUDED.qbo_class_id,
      qbo_department_id = EXCLUDED.qbo_department_id,
      mapping_confidence = EXCLUDED.mapping_confidence,
      mapped_by_user_id = EXCLUDED.mapped_by_user_id,
      mapped_at = NOW(),
      updated_at = NOW()
    RETURNING *
  `;
  await recordQboAuditEvent({
    actorUserId: mappedByUserId,
    action: "qbo.job_mapping",
    metadata: { localJobId: cleanLocalJobId, qboCustomerId, qboProjectRefId, qboClassId, qboDepartmentId },
  });
  return {
    id: String(rows[0].id),
    localJobId: rows[0].local_job_id,
    qboCustomerId: rows[0].qbo_customer_id,
    qboProjectRefId: rows[0].qbo_project_ref_id,
    qboClassId: rows[0].qbo_class_id,
    qboDepartmentId: rows[0].qbo_department_id,
    mappingConfidence: asNumber(rows[0].mapping_confidence),
    mappedByUserId: rows[0].mapped_by_user_id ? String(rows[0].mapped_by_user_id) : null,
    mappedAt: rows[0].mapped_at,
  };
}

export async function upsertQboAccountCategoryMapping({
  orgId = QBO_ORG_ID,
  qboAccountId,
  localCategory = null,
  jobCostRelevant = false,
  requiresReceipt = false,
  requiresJobAssignment = false,
  suspiciousIfUncategorized = false,
  updatedByUserId = null,
} = {}) {
  const cleanQboAccountId = String(qboAccountId || "").trim();
  if (!cleanQboAccountId) throw new Error("QuickBooks account id is required.");

  await ensureQboSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO qbo_account_category_mappings (
      org_id, qbo_account_id, local_category, job_cost_relevant, requires_receipt,
      requires_job_assignment, suspicious_if_uncategorized, updated_by_user_id
    )
    VALUES (
      ${orgId}, ${cleanQboAccountId}, ${localCategory || null}, ${Boolean(jobCostRelevant)},
      ${Boolean(requiresReceipt)}, ${Boolean(requiresJobAssignment)}, ${Boolean(suspiciousIfUncategorized)},
      ${updatedByUserId || null}
    )
    ON CONFLICT (org_id, qbo_account_id)
    DO UPDATE SET
      local_category = EXCLUDED.local_category,
      job_cost_relevant = EXCLUDED.job_cost_relevant,
      requires_receipt = EXCLUDED.requires_receipt,
      requires_job_assignment = EXCLUDED.requires_job_assignment,
      suspicious_if_uncategorized = EXCLUDED.suspicious_if_uncategorized,
      updated_by_user_id = EXCLUDED.updated_by_user_id,
      updated_at = NOW()
    RETURNING *
  `;
  await recordQboAuditEvent({
    actorUserId: updatedByUserId,
    action: "qbo.account_mapping",
    metadata: { qboAccountId: cleanQboAccountId, localCategory, jobCostRelevant, requiresReceipt, requiresJobAssignment },
  });
  return {
    id: String(rows[0].id),
    qboAccountId: rows[0].qbo_account_id,
    localCategory: rows[0].local_category,
    jobCostRelevant: Boolean(rows[0].job_cost_relevant),
    requiresReceipt: Boolean(rows[0].requires_receipt),
    requiresJobAssignment: Boolean(rows[0].requires_job_assignment),
    suspiciousIfUncategorized: Boolean(rows[0].suspicious_if_uncategorized),
    updatedByUserId: rows[0].updated_by_user_id ? String(rows[0].updated_by_user_id) : null,
    updatedAt: rows[0].updated_at,
  };
}

export async function buildQboAccountantHandoffCsv({ orgId = QBO_ORG_ID, limit = 5000 } = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const normalizedLimit = Math.max(1, Math.min(10000, Number(limit) || 5000));
  const [summaryRows, transactionRows, noteRows, receiptRows, approvalRows, reportRows] = await Promise.all([
    sql`
      SELECT
        COUNT(*)::INT AS transaction_count,
        COALESCE(SUM(total_amount), 0)::FLOAT AS total_amount,
        COUNT(*) FILTER (WHERE receipt_status IN ('missing', 'required'))::INT AS missing_receipts,
        COUNT(*) FILTER (WHERE missing_data_status IN ('missing', 'needs_review'))::INT AS missing_data,
        COUNT(*) FILTER (WHERE suspicious_status IN ('flagged', 'needs_review'))::INT AS suspicious,
        COUNT(*) FILTER (WHERE approval_status IN ('pending', 'required'))::INT AS pending_transaction_approvals,
        COUNT(*) FILTER (WHERE entity_type = 'Bill' AND paid_status = 'open')::INT AS open_bills,
        COUNT(*) FILTER (WHERE entity_type = 'Invoice' AND paid_status = 'open')::INT AS open_invoices
      FROM qbo_transaction_index
      WHERE org_id = ${orgId}
    `,
    sql`
      SELECT
        txn.entity_type,
        txn.qbo_id,
        txn.doc_number,
        txn.txn_date,
        txn.due_date,
        vendor.display_name AS vendor_name,
        customer.display_name AS customer_name,
        txn.total_amount,
        txn.open_balance,
        txn.paid_status,
        txn.receipt_status,
        txn.missing_data_status,
        txn.suspicious_status,
        txn.approval_status,
        txn.local_project_id,
        txn.private_note,
        txn.memo,
        txn.last_updated_time,
        COUNT(DISTINCT note.id)::INT AS local_note_count,
        COUNT(DISTINCT receipt.id)::INT AS receipt_evidence_count
      FROM qbo_transaction_index txn
      LEFT JOIN qbo_list_entity_index vendor
        ON vendor.org_id = txn.org_id
        AND vendor.realm_id = txn.realm_id
        AND vendor.entity_type = 'Vendor'
        AND vendor.qbo_id = txn.vendor_id
      LEFT JOIN qbo_list_entity_index customer
        ON customer.org_id = txn.org_id
        AND customer.realm_id = txn.realm_id
        AND customer.entity_type = 'Customer'
        AND customer.qbo_id = txn.customer_id
      LEFT JOIN qbo_transaction_notes note
        ON note.transaction_index_id = txn.id
      LEFT JOIN qbo_receipt_evidence receipt
        ON receipt.transaction_index_id = txn.id
      WHERE txn.org_id = ${orgId}
      GROUP BY txn.id, vendor.display_name, customer.display_name
      ORDER BY
        CASE
          WHEN txn.receipt_status IN ('missing', 'required') THEN 0
          WHEN txn.missing_data_status IN ('missing', 'needs_review') THEN 1
          WHEN txn.suspicious_status IN ('flagged', 'needs_review') THEN 2
          ELSE 3
        END,
        COALESCE(txn.txn_date, txn.last_updated_time::DATE) DESC NULLS LAST
      LIMIT ${normalizedLimit}
    `,
    sql`
      SELECT
        note.entity_type,
        note.qbo_id,
        txn.doc_number,
        note.note_type,
        note.body,
        note.created_by_user_id,
        note.created_at
      FROM qbo_transaction_notes note
      LEFT JOIN qbo_transaction_index txn
        ON txn.id = note.transaction_index_id
      WHERE note.org_id = ${orgId}
      ORDER BY note.created_at DESC
      LIMIT ${normalizedLimit}
    `,
    sql`
      SELECT
        receipt.entity_type,
        receipt.qbo_id,
        txn.doc_number,
        receipt.file_name,
        receipt.content_type,
        receipt.size_bytes,
        receipt.upload_to_quickbooks_status,
        receipt.qbo_attachable_id,
        receipt.uploaded_by_user_id,
        receipt.uploaded_at
      FROM qbo_receipt_evidence receipt
      LEFT JOIN qbo_transaction_index txn
        ON txn.id = receipt.transaction_index_id
      WHERE receipt.org_id = ${orgId}
      ORDER BY receipt.uploaded_at DESC
      LIMIT ${normalizedLimit}
    `,
    sql`
      SELECT
        id,
        action_type,
        status,
        risk_level,
        entity_type,
        qbo_id,
        summary,
        requested_by_user_id,
        reviewed_by_user_id,
        reviewed_at,
        created_at,
        updated_at
      FROM qbo_approval_actions
      WHERE org_id = ${orgId}
      ORDER BY
        CASE status
          WHEN 'failed' THEN 0
          WHEN 'pending' THEN 1
          WHEN 'approved' THEN 2
          WHEN 'executing' THEN 3
          ELSE 4
        END,
        created_at DESC
      LIMIT ${normalizedLimit}
    `,
    sql`
      SELECT DISTINCT ON (report_name)
        report_name,
        start_date,
        end_date,
        accounting_method,
        currency,
        generated_at,
        source,
        requested_by_user_id,
        created_at
      FROM qbo_report_snapshots
      WHERE org_id = ${orgId}
      ORDER BY report_name, created_at DESC
      LIMIT ${normalizedLimit}
    `,
  ]);

  const summary = summaryRows[0] || {};
  const sections = [
    ["section", "accountant_close_packet"],
    ["generated_at", new Date().toISOString()],
    ["transaction_count", summary.transaction_count],
    ["total_amount", summary.total_amount],
    ["missing_receipts", summary.missing_receipts],
    ["missing_data", summary.missing_data],
    ["suspicious_transactions", summary.suspicious],
    ["pending_transaction_approvals", summary.pending_transaction_approvals],
    ["open_bills", summary.open_bills],
    ["open_invoices", summary.open_invoices],
    [],
    ["section", "cleanup_transactions"],
    [
      "entity_type",
      "qbo_id",
      "doc_number",
      "txn_date",
      "due_date",
      "vendor",
      "customer_project",
      "total_amount",
      "open_balance",
      "paid_status",
      "receipt_status",
      "missing_data_status",
      "suspicious_status",
      "approval_status",
      "local_project_id",
      "local_note_count",
      "receipt_evidence_count",
      "private_note",
      "memo",
      "last_updated_time",
    ],
    ...transactionRows.map((row) => [
      row.entity_type,
      row.qbo_id,
      row.doc_number,
      row.txn_date,
      row.due_date,
      row.vendor_name,
      row.customer_name,
      row.total_amount,
      row.open_balance,
      row.paid_status,
      row.receipt_status,
      row.missing_data_status,
      row.suspicious_status,
      row.approval_status,
      row.local_project_id,
      row.local_note_count,
      row.receipt_evidence_count,
      row.private_note,
      row.memo,
      row.last_updated_time,
    ]),
    [],
    ["section", "local_review_notes"],
    ["entity_type", "qbo_id", "doc_number", "note_type", "body", "created_by_user_id", "created_at"],
    ...noteRows.map((row) => [
      row.entity_type,
      row.qbo_id,
      row.doc_number,
      row.note_type,
      row.body,
      row.created_by_user_id,
      row.created_at,
    ]),
    [],
    ["section", "receipt_evidence"],
    [
      "entity_type",
      "qbo_id",
      "doc_number",
      "file_name",
      "content_type",
      "size_bytes",
      "upload_to_quickbooks_status",
      "qbo_attachable_id",
      "uploaded_by_user_id",
      "uploaded_at",
    ],
    ...receiptRows.map((row) => [
      row.entity_type,
      row.qbo_id,
      row.doc_number,
      row.file_name,
      row.content_type,
      row.size_bytes,
      row.upload_to_quickbooks_status,
      row.qbo_attachable_id,
      row.uploaded_by_user_id,
      row.uploaded_at,
    ]),
    [],
    ["section", "approval_queue"],
    [
      "approval_id",
      "action_type",
      "status",
      "risk_level",
      "entity_type",
      "qbo_id",
      "summary",
      "requested_by_user_id",
      "reviewed_by_user_id",
      "reviewed_at",
      "created_at",
      "updated_at",
    ],
    ...approvalRows.map((row) => [
      row.id,
      row.action_type,
      row.status,
      row.risk_level,
      row.entity_type,
      row.qbo_id,
      row.summary,
      row.requested_by_user_id,
      row.reviewed_by_user_id,
      row.reviewed_at,
      row.created_at,
      row.updated_at,
    ]),
    [],
    ["section", "latest_report_snapshots"],
    [
      "report_name",
      "start_date",
      "end_date",
      "accounting_method",
      "currency",
      "generated_at",
      "source",
      "requested_by_user_id",
      "created_at",
    ],
    ...reportRows.map((row) => [
      row.report_name,
      row.start_date,
      row.end_date,
      row.accounting_method,
      row.currency,
      row.generated_at,
      row.source,
      row.requested_by_user_id,
      row.created_at,
    ]),
  ];

  return `${csvRows(sections)}\n`;
}

async function getConnectedQboRealmId(orgId) {
  const connection = await getLatestQboConnection({ orgId });
  return connection?.status === "connected" && !connection?.disconnectedAt
    ? String(connection.realmId || "").trim()
    : "";
}

export async function listQboTransactions({
  orgId = QBO_ORG_ID,
  limit = 50,
  cursor = null,
  entityType = "",
  entityTypes = [],
  attention = "",
  search = "",
  dateFrom = "",
  dateTo = "",
  amountMin = "",
  amountMax = "",
  paidStatus = "",
  receiptStatus = "",
  approvalStatus = "",
  suspiciousStatus = "",
  missingDataStatus = "",
  source = "",
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  const normalizedCursor = /^\d+$/.test(String(cursor || "")) ? String(cursor) : null;
  const normalizedEntityType = QBO_TRANSACTION_ENTITY_TYPES.includes(String(entityType || "").trim())
    ? String(entityType).trim()
    : "";
  const normalizedEntityTypes = [...new Set((Array.isArray(entityTypes) ? entityTypes : [])
    .map((type) => String(type || "").trim())
    .filter((type) => QBO_TRANSACTION_ENTITY_TYPES.includes(type)))]
    .slice(0, QBO_TRANSACTION_ENTITY_TYPES.length);
  const normalizedAttention = String(attention || "").trim().toLowerCase();
  const normalizedSearch = String(search || "").trim().slice(0, 120);
  const normalizedDateFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(dateFrom || "")) ? String(dateFrom) : null;
  const normalizedDateTo = /^\d{4}-\d{2}-\d{2}$/.test(String(dateTo || "")) ? String(dateTo) : null;
  const normalizedAmountMin = Number.isFinite(Number(amountMin)) && String(amountMin).trim() !== "" ? Number(amountMin) : null;
  const normalizedAmountMax = Number.isFinite(Number(amountMax)) && String(amountMax).trim() !== "" ? Number(amountMax) : null;
  const normalizedPaidStatus = String(paidStatus || "").trim().slice(0, 64);
  const normalizedReceiptStatus = RECEIPT_STATUS_SET.has(String(receiptStatus || "").trim()) ? String(receiptStatus).trim() : "";
  const normalizedApprovalStatus = APPROVAL_STATUS_SET.has(String(approvalStatus || "").trim()) ? String(approvalStatus).trim() : "";
  const normalizedSuspiciousStatus = SUSPICIOUS_STATUS_SET.has(String(suspiciousStatus || "").trim()) ? String(suspiciousStatus).trim() : "";
  const normalizedMissingDataStatus = MISSING_DATA_STATUS_SET.has(String(missingDataStatus || "").trim()) ? String(missingDataStatus).trim() : "";
  const normalizedSource = String(source || "").trim().slice(0, 64);

  const rows = await sql`
    SELECT
      txn.*,
      COALESCE(vendor.display_name, raw.payload_json->'VendorRef'->>'name') AS vendor_name,
      customer.display_name AS customer_name,
      raw.source AS mirror_source
    FROM qbo_transaction_index txn
    LEFT JOIN qbo_list_entity_index vendor
      ON vendor.org_id = txn.org_id
      AND vendor.realm_id = txn.realm_id
      AND vendor.entity_type = 'Vendor'
      AND vendor.qbo_id = txn.vendor_id
    LEFT JOIN qbo_list_entity_index customer
      ON customer.org_id = txn.org_id
      AND customer.realm_id = txn.realm_id
      AND customer.entity_type = 'Customer'
      AND customer.qbo_id = txn.customer_id
    LEFT JOIN qbo_raw_entities raw
      ON raw.org_id = txn.org_id
      AND raw.realm_id = txn.realm_id
      AND raw.entity_type = txn.entity_type
      AND raw.qbo_id = txn.qbo_id
    WHERE txn.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND txn.realm_id = ${activeRealmId}
      AND (${normalizedCursor}::BIGINT IS NULL OR txn.id < ${normalizedCursor}::BIGINT)
      AND (${normalizedEntityType} = '' OR txn.entity_type = ${normalizedEntityType})
      AND (${normalizedEntityTypes.length === 0} OR txn.entity_type = ANY(${normalizedEntityTypes}))
      AND (${normalizedDateFrom}::DATE IS NULL OR txn.txn_date >= ${normalizedDateFrom}::DATE)
      AND (${normalizedDateTo}::DATE IS NULL OR txn.txn_date <= ${normalizedDateTo}::DATE)
      AND (${normalizedAmountMin === null} OR txn.total_amount >= ${normalizedAmountMin ?? 0})
      AND (${normalizedAmountMax === null} OR txn.total_amount <= ${normalizedAmountMax ?? 0})
      AND (${normalizedPaidStatus} = '' OR txn.paid_status = ${normalizedPaidStatus})
      AND (${normalizedReceiptStatus} = '' OR txn.receipt_status = ${normalizedReceiptStatus})
      AND (${normalizedApprovalStatus} = '' OR txn.approval_status = ${normalizedApprovalStatus})
      AND (${normalizedSuspiciousStatus} = '' OR txn.suspicious_status = ${normalizedSuspiciousStatus})
      AND (${normalizedMissingDataStatus} = '' OR txn.missing_data_status = ${normalizedMissingDataStatus})
      AND (${normalizedSource} = '' OR raw.source = ${normalizedSource})
      AND (
        ${normalizedAttention} = ''
        OR (${normalizedAttention} = 'missing_receipts' AND txn.receipt_status IN ('missing', 'required'))
        OR (${normalizedAttention} = 'missing_data' AND txn.missing_data_status IN ('missing', 'needs_review'))
        OR (${normalizedAttention} = 'suspicious' AND txn.suspicious_status IN ('flagged', 'needs_review'))
        OR (${normalizedAttention} = 'unassigned' AND txn.local_project_id IS NULL AND txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate'))
        OR (${normalizedAttention} = 'approvals' AND txn.approval_status IN ('pending', 'required'))
        OR (${normalizedAttention} = 'open_ar' AND txn.entity_type = 'Invoice' AND txn.paid_status = 'open')
        OR (${normalizedAttention} = 'open_ap' AND txn.entity_type = 'Bill' AND txn.paid_status = 'open')
      )
      AND (
        ${normalizedSearch} = ''
        OR txn.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.doc_number ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.memo ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.private_note ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR raw.source ILIKE '%' || ${normalizedSearch} || '%'
      )
    ORDER BY txn.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const hasNextPage = rows.length > normalizedLimit;
  const items = rows.slice(0, normalizedLimit).map(mapTransaction);
  return {
    items,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      entityType: normalizedEntityType,
      entityTypes: normalizedEntityTypes,
      attention: normalizedAttention,
      search: normalizedSearch,
      dateFrom: normalizedDateFrom,
      dateTo: normalizedDateTo,
      amountMin: normalizedAmountMin,
      amountMax: normalizedAmountMax,
      paidStatus: normalizedPaidStatus,
      receiptStatus: normalizedReceiptStatus,
      approvalStatus: normalizedApprovalStatus,
      suspiciousStatus: normalizedSuspiciousStatus,
      missingDataStatus: normalizedMissingDataStatus,
      source: normalizedSource,
    },
  };
}

export async function getQboTransactionDetail({ orgId = QBO_ORG_ID, id } = {}) {
  const cleanId = String(id || "").trim();
  if (!cleanId) return null;
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const transactionRows = await sql`
    SELECT
      txn.*,
      vendor.display_name AS vendor_name,
      customer.display_name AS customer_name
    FROM qbo_transaction_index txn
    LEFT JOIN qbo_list_entity_index vendor
      ON vendor.org_id = txn.org_id
      AND vendor.realm_id = txn.realm_id
      AND vendor.entity_type = 'Vendor'
      AND vendor.qbo_id = txn.vendor_id
    LEFT JOIN qbo_list_entity_index customer
      ON customer.org_id = txn.org_id
      AND customer.realm_id = txn.realm_id
      AND customer.entity_type = 'Customer'
      AND customer.qbo_id = txn.customer_id
    WHERE txn.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND txn.realm_id = ${activeRealmId}
      AND txn.id = ${cleanId}
    LIMIT 1
  `;
  const transactionRow = transactionRows[0];
  if (!transactionRow) return null;

  const [lineRows, receiptRows, rawRows, noteRows] = await Promise.all([
    sql`
      SELECT
        line.*,
        account.display_name AS account_name,
        item.display_name AS item_name,
        customer.display_name AS customer_name,
        class.display_name AS class_name,
        department.display_name AS department_name
      FROM qbo_transaction_lines line
      LEFT JOIN qbo_list_entity_index account
        ON account.org_id = line.org_id
        AND account.realm_id = line.realm_id
        AND account.entity_type = 'Account'
        AND account.qbo_id = line.account_ref_id
      LEFT JOIN qbo_list_entity_index item
        ON item.org_id = line.org_id
        AND item.realm_id = line.realm_id
        AND item.entity_type = 'Item'
        AND item.qbo_id = line.item_ref_id
      LEFT JOIN qbo_list_entity_index customer
        ON customer.org_id = line.org_id
        AND customer.realm_id = line.realm_id
        AND customer.entity_type = 'Customer'
        AND customer.qbo_id = line.customer_ref_id
      LEFT JOIN qbo_list_entity_index class
        ON class.org_id = line.org_id
        AND class.realm_id = line.realm_id
        AND class.entity_type = 'Class'
        AND class.qbo_id = line.class_ref_id
      LEFT JOIN qbo_list_entity_index department
        ON department.org_id = line.org_id
        AND department.realm_id = line.realm_id
        AND department.entity_type = 'Department'
        AND department.qbo_id = line.department_ref_id
      WHERE line.org_id = ${orgId}
        AND line.transaction_index_id = ${transactionRow.id}
      ORDER BY line.line_num ASC, line.id ASC
    `,
    sql`
      SELECT
        receipt.*,
        ${transactionRow.doc_number} AS doc_number,
        ${transactionRow.txn_date} AS txn_date,
        ${transactionRow.total_amount} AS total_amount,
        ${transactionRow.vendor_name} AS vendor_name,
        ${transactionRow.customer_name} AS customer_name
      FROM qbo_receipt_evidence receipt
      WHERE receipt.org_id = ${orgId}
        AND receipt.transaction_index_id = ${transactionRow.id}
      ORDER BY receipt.uploaded_at DESC
    `,
    sql`
      SELECT *
      FROM qbo_raw_entities
      WHERE org_id = ${orgId}
        AND realm_id = ${transactionRow.realm_id}
        AND entity_type = ${transactionRow.entity_type}
        AND qbo_id = ${transactionRow.qbo_id}
      LIMIT 1
    `,
    sql`
      SELECT *
      FROM qbo_transaction_notes
      WHERE org_id = ${orgId}
        AND transaction_index_id = ${transactionRow.id}
      ORDER BY created_at DESC
      LIMIT 30
    `,
  ]);

  let cardReceiptCheck = null;
  if (transactionRow.entity_type === "Purchase") {
    const {receiptSchema} = await import("@/lib/card-receipt-reminders");
    await receiptSchema();
    [cardReceiptCheck] = await sql`SELECT state,evidence,checked_at,sources FROM card_receipt_checks WHERE transaction_id=${transactionRow.id}`;
  }
  const raw = rawRows[0] || null;
  return {
    cardReceiptCheck,
    transaction: mapTransaction(transactionRow),
    lines: lineRows.map(mapTransactionLine),
    receipts: receiptRows.map(mapReceiptEvidence),
    notes: noteRows.map(mapTransactionNote),
    rawEntity: raw ? {
      id: String(raw.id),
      source: raw.source,
      syncToken: raw.sync_token,
      createTime: raw.create_time,
      lastUpdatedTime: raw.last_updated_time,
      firstSeenAt: raw.first_seen_at,
      lastSeenAt: raw.last_seen_at,
      lastSyncedAt: raw.last_synced_at,
      deleted: Boolean(raw.deleted),
      sparse: Boolean(raw.sparse),
      payload: raw.payload_json || {},
    } : null,
  };
}

export async function listQboListEntities({
  orgId = QBO_ORG_ID,
  entityType = "Vendor",
  limit = 50,
  cursor = null,
  search = "",
  includeInactive = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  const normalizedCursor = /^\d+$/.test(String(cursor || "")) ? String(cursor) : null;
  const normalizedEntityType = QBO_LIST_ENTITY_TYPES.includes(String(entityType || "").trim())
    ? String(entityType).trim()
    : "Vendor";
  const normalizedSearch = String(search || "").trim().slice(0, 120);

  const rows = await sql`
    SELECT *
    FROM qbo_list_entity_index
    WHERE org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND realm_id = ${activeRealmId}
      AND entity_type = ${normalizedEntityType}
      AND (${normalizedCursor}::BIGINT IS NULL OR id < ${normalizedCursor}::BIGINT)
      AND (${Boolean(includeInactive)} OR active = TRUE)
      AND (
        ${normalizedSearch} = ''
        OR qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR name ILIKE '%' || ${normalizedSearch} || '%'
        OR email ILIKE '%' || ${normalizedSearch} || '%'
        OR phone ILIKE '%' || ${normalizedSearch} || '%'
      )
    ORDER BY id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const hasNextPage = rows.length > normalizedLimit;
  const items = rows.slice(0, normalizedLimit).map(mapListEntity);
  return {
    items,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      entityType: normalizedEntityType,
      search: normalizedSearch,
      includeInactive: Boolean(includeInactive),
    },
  };
}

export async function listQboAccountInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  accountType = "",
  accountSubType = "",
  localCategory = "",
  usageFilter = "",
  includeInactive = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 75));
  const normalizedCursor = /^\d+$/.test(String(cursor || "")) ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim().slice(0, 120);
  const normalizedSubType = String(accountSubType || "").trim().slice(0, 128);
  const normalizedAccountType = String(accountType || "").trim().slice(0, 128);
  const normalizedLocalCategory = String(localCategory || "").trim().slice(0, 128);
  const normalizedUsageFilter = [
    "",
    "job_cost",
    "requires_receipt",
    "requires_job_assignment",
    "suspicious",
    "unassigned",
    "missing_mapping",
    "inactive",
    "used",
  ].includes(String(usageFilter || "").trim())
    ? String(usageFilter || "").trim()
    : "";

  const rows = await sql`
    WITH header_usage AS (
      SELECT
        account_id AS qbo_account_id,
        COUNT(*)::INT AS header_transaction_count,
        COALESCE(SUM(total_amount), 0)::FLOAT AS header_amount,
        COUNT(*) FILTER (WHERE receipt_status IN ('missing', 'required'))::INT AS missing_receipts,
        COUNT(*) FILTER (WHERE local_project_id IS NULL AND entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate'))::INT AS unassigned_jobs,
        COUNT(*) FILTER (WHERE suspicious_status IN ('flagged', 'needs_review'))::INT AS suspicious_count
      FROM qbo_transaction_index
      WHERE org_id = ${orgId} AND account_id IS NOT NULL
      GROUP BY account_id
    ),
    line_usage AS (
      SELECT
        line.account_ref_id AS qbo_account_id,
        COUNT(DISTINCT txn.id)::INT AS line_transaction_count,
        COUNT(*)::INT AS line_count,
        COALESCE(SUM(line.amount), 0)::FLOAT AS line_amount,
        COUNT(*) FILTER (WHERE txn.receipt_status IN ('missing', 'required'))::INT AS line_missing_receipts,
        COUNT(*) FILTER (WHERE txn.local_project_id IS NULL AND txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate'))::INT AS line_unassigned_jobs,
        COUNT(*) FILTER (WHERE txn.suspicious_status IN ('flagged', 'needs_review'))::INT AS line_suspicious_count,
        COUNT(*) FILTER (WHERE line.customer_ref_id IS NULL)::INT AS missing_line_customer,
        COUNT(*) FILTER (WHERE line.class_ref_id IS NULL)::INT AS missing_line_class,
        COUNT(*) FILTER (WHERE line.department_ref_id IS NULL)::INT AS missing_line_department
      FROM qbo_transaction_lines line
      JOIN qbo_transaction_index txn
        ON txn.org_id = line.org_id
        AND txn.realm_id = line.realm_id
        AND txn.entity_type = line.entity_type
        AND txn.qbo_id = line.qbo_id
      WHERE line.org_id = ${orgId} AND line.account_ref_id IS NOT NULL
      GROUP BY line.account_ref_id
    )
    SELECT
      account.id,
      account.realm_id,
      account.qbo_id,
      account.display_name,
      account.name,
      account.fully_qualified_name,
      account.active,
      account.entity_type_label AS account_type,
      account.entity_subtype AS account_subtype,
      account.balance,
      account.currency,
      account.last_updated_time,
      mapping.id AS mapping_id,
      mapping.local_category,
      mapping.job_cost_relevant,
      mapping.requires_receipt,
      mapping.requires_job_assignment,
      mapping.suspicious_if_uncategorized,
      mapping.updated_at AS mapping_updated_at,
      COALESCE(header_usage.header_transaction_count, 0)::INT AS header_transaction_count,
      COALESCE(header_usage.header_amount, 0)::FLOAT AS header_amount,
      COALESCE(line_usage.line_transaction_count, 0)::INT AS line_transaction_count,
      COALESCE(line_usage.line_count, 0)::INT AS line_count,
      COALESCE(line_usage.line_amount, 0)::FLOAT AS line_amount,
      (COALESCE(header_usage.missing_receipts, 0) + COALESCE(line_usage.line_missing_receipts, 0))::INT AS missing_receipts,
      (COALESCE(header_usage.unassigned_jobs, 0) + COALESCE(line_usage.line_unassigned_jobs, 0))::INT AS unassigned_jobs,
      (COALESCE(header_usage.suspicious_count, 0) + COALESCE(line_usage.line_suspicious_count, 0))::INT AS suspicious_count,
      COALESCE(line_usage.missing_line_customer, 0)::INT AS missing_line_customer,
      COALESCE(line_usage.missing_line_class, 0)::INT AS missing_line_class,
      COALESCE(line_usage.missing_line_department, 0)::INT AS missing_line_department
    FROM qbo_list_entity_index account
    LEFT JOIN qbo_account_category_mappings mapping
      ON mapping.org_id = account.org_id
      AND mapping.qbo_account_id = account.qbo_id
    LEFT JOIN header_usage
      ON header_usage.qbo_account_id = account.qbo_id
    LEFT JOIN line_usage
      ON line_usage.qbo_account_id = account.qbo_id
    WHERE account.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND account.realm_id = ${activeRealmId}
      AND account.entity_type = 'Account'
      AND (${normalizedCursor}::BIGINT IS NULL OR account.id < ${normalizedCursor}::BIGINT)
      AND (${Boolean(includeInactive)} OR account.active = TRUE)
      AND (${normalizedSubType} = '' OR account.entity_subtype = ${normalizedSubType})
      AND (${normalizedAccountType} = '' OR account.entity_type_label = ${normalizedAccountType})
      AND (${normalizedLocalCategory} = '' OR mapping.local_category = ${normalizedLocalCategory})
      AND (
        ${normalizedSearch} = ''
        OR account.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR account.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR account.name ILIKE '%' || ${normalizedSearch} || '%'
        OR account.fully_qualified_name ILIKE '%' || ${normalizedSearch} || '%'
        OR account.entity_subtype ILIKE '%' || ${normalizedSearch} || '%'
        OR mapping.local_category ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedUsageFilter} = ''
        OR (${normalizedUsageFilter} = 'job_cost' AND COALESCE(mapping.job_cost_relevant, FALSE))
        OR (${normalizedUsageFilter} = 'requires_receipt' AND COALESCE(mapping.requires_receipt, FALSE))
        OR (${normalizedUsageFilter} = 'requires_job_assignment' AND COALESCE(mapping.requires_job_assignment, FALSE))
        OR (${normalizedUsageFilter} = 'suspicious' AND (COALESCE(header_usage.suspicious_count, 0) + COALESCE(line_usage.line_suspicious_count, 0)) > 0)
        OR (${normalizedUsageFilter} = 'unassigned' AND (COALESCE(header_usage.unassigned_jobs, 0) + COALESCE(line_usage.line_unassigned_jobs, 0)) > 0)
        OR (${normalizedUsageFilter} = 'missing_mapping' AND account.entity_type_label IN ('Expense', 'Cost of Goods Sold', 'Other Expense', 'Income') AND mapping.local_category IS NULL)
        OR (${normalizedUsageFilter} = 'inactive' AND account.active = FALSE)
        OR (${normalizedUsageFilter} = 'used' AND (COALESCE(header_usage.header_transaction_count, 0) + COALESCE(line_usage.line_transaction_count, 0)) > 0)
      )
    ORDER BY account.id DESC
    LIMIT ${normalizedLimit + 1}
  `;
  const [accountTypeRows, localCategoryRows] = await Promise.all([
    sql`
      SELECT DISTINCT entity_type_label AS value
      FROM qbo_list_entity_index
      WHERE org_id = ${orgId}
        AND entity_type = 'Account'
        AND entity_type_label IS NOT NULL
        AND entity_type_label <> ''
      ORDER BY entity_type_label ASC
    `,
    sql`
      SELECT DISTINCT local_category AS value
      FROM qbo_account_category_mappings
      WHERE org_id = ${orgId}
        AND local_category IS NOT NULL
        AND local_category <> ''
      ORDER BY local_category ASC
    `,
  ]);

  const items = rows.slice(0, normalizedLimit).map(mapAccountInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const accountTypes = accountTypeRows.map((row) => row.value).filter(Boolean);
  const localCategories = localCategoryRows.map((row) => row.value).filter(Boolean);
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.active) memo.active += 1;
    if (!item.active) memo.inactive += 1;
    if (item.usage.transactionCount || item.usage.lineCount) memo.used += 1;
    if (item.controls.jobCostRelevant) memo.jobCostRelevant += 1;
    if (item.controls.requiresReceipt) memo.requiresReceipt += 1;
    if (item.controls.requiresJobAssignment) memo.requiresJobAssignment += 1;
    if (item.controls.needsMapping) memo.needsMapping += 1;
    if (item.usage.missingReceipts) memo.missingReceiptUsage += item.usage.missingReceipts;
    if (item.usage.unassignedJobs) memo.unassignedUsage += item.usage.unassignedJobs;
    if (item.usage.suspiciousCount) memo.suspiciousUsage += item.usage.suspiciousCount;
    memo.accountTypeCounts[item.accountType || "Unclassified"] = (memo.accountTypeCounts[item.accountType || "Unclassified"] || 0) + 1;
    return memo;
  }, {
    total: 0,
    active: 0,
    inactive: 0,
    used: 0,
    jobCostRelevant: 0,
    requiresReceipt: 0,
    requiresJobAssignment: 0,
    needsMapping: 0,
    missingReceiptUsage: 0,
    unassignedUsage: 0,
    suspiciousUsage: 0,
    accountTypeCounts: {},
  });

  return {
    items,
    summary,
    accountTypes,
    localCategories,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      accountType: normalizedAccountType,
      localCategory: normalizedLocalCategory,
      usageFilter: normalizedUsageFilter,
      includeInactive: Boolean(includeInactive),
    },
  };
}

export async function listQboCustomerProjectInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  projectFilter = "",
  includeInactive = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 75));
  const normalizedCursor = /^\d+$/.test(String(cursor || "")) ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim().slice(0, 120);
  const normalizedProjectFilter = [
    "",
    "open_invoices",
    "overdue_invoices",
    "payments",
    "estimates",
    "expenses",
    "missing_job_links",
    "has_local_job",
    "negative_margin",
    "suspicious",
    "inactive",
  ].includes(String(projectFilter || "").trim())
    ? String(projectFilter || "").trim()
    : "";

  const rows = await sql`
    WITH header_usage AS (
      SELECT
        customer_id AS qbo_customer_id,
        COUNT(*)::INT AS transaction_count,
        COALESCE(SUM(CASE
          WHEN entity_type IN ('Invoice', 'SalesReceipt') THEN total_amount
          WHEN entity_type IN ('CreditMemo', 'RefundReceipt') THEN -total_amount
          ELSE 0
        END), 0)::FLOAT AS revenue_amount,
        COALESCE(SUM(CASE
          WHEN entity_type IN ('Bill', 'Purchase') THEN total_amount
          WHEN entity_type = 'VendorCredit' THEN -total_amount
          ELSE 0
        END), 0)::FLOAT AS cost_amount,
        COUNT(*) FILTER (WHERE entity_type = 'Invoice' AND paid_status = 'open')::INT AS open_invoice_count,
        COALESCE(SUM(open_balance) FILTER (WHERE entity_type = 'Invoice' AND paid_status = 'open'), 0)::FLOAT AS open_invoice_balance,
        COUNT(*) FILTER (WHERE entity_type = 'Invoice' AND paid_status = 'open' AND due_date IS NOT NULL AND due_date < CURRENT_DATE)::INT AS overdue_invoice_count,
        COUNT(*) FILTER (WHERE entity_type = 'Payment')::INT AS payment_count,
        COALESCE(SUM(total_amount) FILTER (WHERE entity_type = 'Payment'), 0)::FLOAT AS payment_amount,
        COUNT(*) FILTER (WHERE entity_type = 'Estimate')::INT AS estimate_count,
        COALESCE(SUM(total_amount) FILTER (WHERE entity_type = 'Estimate'), 0)::FLOAT AS estimate_amount,
        COUNT(*) FILTER (WHERE entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'VendorCredit'))::INT AS expense_count,
        COUNT(*) FILTER (WHERE receipt_status IN ('missing', 'required'))::INT AS missing_receipt_count,
        COUNT(*) FILTER (WHERE local_project_id IS NULL AND entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate'))::INT AS missing_job_link_count,
        COUNT(*) FILTER (WHERE suspicious_status IN ('flagged', 'needs_review'))::INT AS suspicious_count,
        MAX(COALESCE(last_updated_time, updated_at)) AS last_activity_at
      FROM qbo_transaction_index
      WHERE org_id = ${orgId} AND customer_id IS NOT NULL
      GROUP BY customer_id
    ),
    line_usage AS (
      SELECT
        line.customer_ref_id AS qbo_customer_id,
        COUNT(DISTINCT txn.id)::INT AS line_transaction_count,
        COUNT(*)::INT AS line_count,
        COALESCE(SUM(CASE
          WHEN txn.entity_type IN ('Bill', 'Purchase') THEN line.amount
          WHEN txn.entity_type = 'VendorCredit' THEN -line.amount
          ELSE 0
        END), 0)::FLOAT AS line_cost_amount,
        COUNT(*) FILTER (WHERE txn.entity_type IN ('Bill', 'Purchase', 'VendorCredit'))::INT AS line_cost_count,
        COUNT(*) FILTER (WHERE txn.local_project_id IS NULL AND txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate'))::INT AS line_missing_job_link_count,
        COUNT(*) FILTER (WHERE txn.receipt_status IN ('missing', 'required'))::INT AS line_missing_receipt_count,
        COUNT(*) FILTER (WHERE txn.suspicious_status IN ('flagged', 'needs_review'))::INT AS line_suspicious_count,
        MAX(COALESCE(txn.last_updated_time, txn.updated_at)) AS line_last_activity_at
      FROM qbo_transaction_lines line
      JOIN qbo_transaction_index txn
        ON txn.org_id = line.org_id
        AND txn.realm_id = line.realm_id
        AND txn.entity_type = line.entity_type
        AND txn.qbo_id = line.qbo_id
      WHERE line.org_id = ${orgId} AND line.customer_ref_id IS NOT NULL
      GROUP BY line.customer_ref_id
    ),
    receipt_usage AS (
      SELECT
        txn.customer_id AS qbo_customer_id,
        COUNT(DISTINCT receipt.id)::INT AS receipt_evidence_count
      FROM qbo_receipt_evidence receipt
      JOIN qbo_transaction_index txn
        ON txn.org_id = receipt.org_id
        AND txn.realm_id = receipt.realm_id
        AND txn.entity_type = receipt.entity_type
        AND txn.qbo_id = receipt.qbo_id
      WHERE receipt.org_id = ${orgId} AND txn.customer_id IS NOT NULL
      GROUP BY txn.customer_id
    ),
    job_links AS (
      SELECT
        COALESCE(qbo_project_ref_id, qbo_customer_id) AS qbo_customer_id,
        jsonb_agg(jsonb_build_object(
          'localJobId', local_job_id,
          'qboCustomerId', qbo_customer_id,
          'qboProjectRefId', qbo_project_ref_id,
          'qboClassId', qbo_class_id,
          'qboDepartmentId', qbo_department_id,
          'mappingConfidence', mapping_confidence,
          'mappedAt', mapped_at
        ) ORDER BY mapped_at DESC) AS local_jobs
      FROM usatii_job_qbo_links
      WHERE org_id = ${orgId}
        AND COALESCE(qbo_project_ref_id, qbo_customer_id) IS NOT NULL
      GROUP BY COALESCE(qbo_project_ref_id, qbo_customer_id)
    )
    SELECT
      customer.id,
      customer.realm_id,
      customer.qbo_id,
      customer.display_name,
      customer.name,
      customer.fully_qualified_name,
      customer.active,
      customer.email,
      customer.phone,
      customer.balance,
      customer.parent_ref_id,
      customer.currency,
      customer.last_updated_time,
      COALESCE(job_links.local_jobs, '[]'::jsonb) AS local_jobs,
      COALESCE(header_usage.transaction_count, 0)::INT AS transaction_count,
      COALESCE(header_usage.revenue_amount, 0)::FLOAT AS revenue_amount,
      COALESCE(header_usage.cost_amount, 0)::FLOAT AS cost_amount,
      COALESCE(header_usage.open_invoice_count, 0)::INT AS open_invoice_count,
      COALESCE(header_usage.open_invoice_balance, 0)::FLOAT AS open_invoice_balance,
      COALESCE(header_usage.overdue_invoice_count, 0)::INT AS overdue_invoice_count,
      COALESCE(header_usage.payment_count, 0)::INT AS payment_count,
      COALESCE(header_usage.payment_amount, 0)::FLOAT AS payment_amount,
      COALESCE(header_usage.estimate_count, 0)::INT AS estimate_count,
      COALESCE(header_usage.estimate_amount, 0)::FLOAT AS estimate_amount,
      COALESCE(header_usage.expense_count, 0)::INT AS expense_count,
      (COALESCE(header_usage.missing_receipt_count, 0) + COALESCE(line_usage.line_missing_receipt_count, 0))::INT AS missing_receipt_count,
      (COALESCE(header_usage.missing_job_link_count, 0) + COALESCE(line_usage.line_missing_job_link_count, 0))::INT AS missing_job_link_count,
      (COALESCE(header_usage.suspicious_count, 0) + COALESCE(line_usage.line_suspicious_count, 0))::INT AS suspicious_count,
      COALESCE(line_usage.line_transaction_count, 0)::INT AS line_transaction_count,
      COALESCE(line_usage.line_count, 0)::INT AS line_count,
      COALESCE(line_usage.line_cost_amount, 0)::FLOAT AS line_cost_amount,
      COALESCE(line_usage.line_cost_count, 0)::INT AS line_cost_count,
      COALESCE(receipt_usage.receipt_evidence_count, 0)::INT AS receipt_evidence_count,
      NULLIF(GREATEST(
        COALESCE(header_usage.last_activity_at, '-infinity'::TIMESTAMPTZ),
        COALESCE(line_usage.line_last_activity_at, '-infinity'::TIMESTAMPTZ)
      ), '-infinity'::TIMESTAMPTZ) AS last_activity_at
    FROM qbo_list_entity_index customer
    LEFT JOIN header_usage
      ON header_usage.qbo_customer_id = customer.qbo_id
    LEFT JOIN line_usage
      ON line_usage.qbo_customer_id = customer.qbo_id
    LEFT JOIN receipt_usage
      ON receipt_usage.qbo_customer_id = customer.qbo_id
    LEFT JOIN job_links
      ON job_links.qbo_customer_id = customer.qbo_id
    WHERE customer.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND customer.realm_id = ${activeRealmId}
      AND customer.entity_type = 'Customer'
      AND (${normalizedCursor}::BIGINT IS NULL OR customer.id < ${normalizedCursor}::BIGINT)
      AND (${Boolean(includeInactive)} OR customer.active = TRUE)
      AND (
        ${normalizedSearch} = ''
        OR customer.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.name ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.fully_qualified_name ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.email ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.phone ILIKE '%' || ${normalizedSearch} || '%'
        OR EXISTS (
          SELECT 1
          FROM usatii_job_qbo_links link
          WHERE link.org_id = ${orgId}
            AND COALESCE(link.qbo_project_ref_id, link.qbo_customer_id) = customer.qbo_id
            AND link.local_job_id ILIKE '%' || ${normalizedSearch} || '%'
        )
      )
      AND (
        ${normalizedProjectFilter} = ''
        OR (${normalizedProjectFilter} = 'open_invoices' AND COALESCE(header_usage.open_invoice_count, 0) > 0)
        OR (${normalizedProjectFilter} = 'overdue_invoices' AND COALESCE(header_usage.overdue_invoice_count, 0) > 0)
        OR (${normalizedProjectFilter} = 'payments' AND COALESCE(header_usage.payment_count, 0) > 0)
        OR (${normalizedProjectFilter} = 'estimates' AND COALESCE(header_usage.estimate_count, 0) > 0)
        OR (${normalizedProjectFilter} = 'expenses' AND (COALESCE(header_usage.expense_count, 0) + COALESCE(line_usage.line_cost_count, 0)) > 0)
        OR (${normalizedProjectFilter} = 'missing_job_links' AND (COALESCE(header_usage.missing_job_link_count, 0) + COALESCE(line_usage.line_missing_job_link_count, 0)) > 0)
        OR (${normalizedProjectFilter} = 'has_local_job' AND job_links.local_jobs IS NOT NULL)
        OR (${normalizedProjectFilter} = 'negative_margin' AND (
          COALESCE(header_usage.revenue_amount, 0) -
          CASE
            WHEN COALESCE(line_usage.line_cost_count, 0) > 0 THEN COALESCE(line_usage.line_cost_amount, 0)
            ELSE COALESCE(header_usage.cost_amount, 0)
          END
        ) < 0)
        OR (${normalizedProjectFilter} = 'suspicious' AND (COALESCE(header_usage.suspicious_count, 0) + COALESCE(line_usage.line_suspicious_count, 0)) > 0)
        OR (${normalizedProjectFilter} = 'inactive' AND customer.active = FALSE)
      )
    ORDER BY customer.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapCustomerProjectInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.active) memo.active += 1;
    if (!item.active) memo.inactive += 1;
    if (item.controls.hasLocalJobMapping) memo.withLocalJobs += 1;
    if (item.controls.needsJobLink) memo.needsJobLinks += 1;
    if (item.metrics.openInvoices) memo.openInvoices += item.metrics.openInvoices;
    if (item.metrics.overdueInvoices) memo.overdueInvoices += item.metrics.overdueInvoices;
    if (item.metrics.estimates) memo.estimates += item.metrics.estimates;
    if (item.metrics.expenses) memo.expenses += item.metrics.expenses;
    if (item.metrics.missingReceipts) memo.missingReceipts += item.metrics.missingReceipts;
    if (item.metrics.suspiciousCount) memo.suspicious += item.metrics.suspiciousCount;
    memo.revenue += item.metrics.revenue;
    memo.costs += item.metrics.costs;
    memo.margin += item.metrics.margin;
    return memo;
  }, {
    total: 0,
    active: 0,
    inactive: 0,
    withLocalJobs: 0,
    needsJobLinks: 0,
    openInvoices: 0,
    overdueInvoices: 0,
    estimates: 0,
    expenses: 0,
    missingReceipts: 0,
    suspicious: 0,
    revenue: 0,
    costs: 0,
    margin: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      projectFilter: normalizedProjectFilter,
      includeInactive: Boolean(includeInactive),
    },
  };
}

export async function listQboVendorPayablesInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  vendorFilter = "",
  includeInactive = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 75));
  const normalizedCursor = /^\d+$/.test(String(cursor || "")) ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim().slice(0, 120);
  const normalizedVendorFilter = [
    "",
    "open_bills",
    "overdue_bills",
    "due_soon",
    "purchases",
    "purchase_orders",
    "credits",
    "missing_receipts",
    "unassigned_jobs",
    "suspicious",
    "duplicates",
    "has_jobs",
    "inactive",
  ].includes(String(vendorFilter || "").trim())
    ? String(vendorFilter || "").trim()
    : "";

  const rows = await sql`
    WITH vendor_usage AS (
      SELECT
        vendor_id AS qbo_vendor_id,
        COUNT(*)::INT AS transaction_count,
        COALESCE(SUM(CASE
          WHEN entity_type IN ('Bill', 'Purchase') THEN total_amount
          WHEN entity_type = 'VendorCredit' THEN -total_amount
          ELSE 0
        END), 0)::FLOAT AS total_spend,
        COALESCE(SUM(CASE
          WHEN entity_type IN ('Bill', 'Purchase') AND txn_date >= CURRENT_DATE - INTERVAL '30 days' THEN total_amount
          WHEN entity_type = 'VendorCredit' AND txn_date >= CURRENT_DATE - INTERVAL '30 days' THEN -total_amount
          ELSE 0
        END), 0)::FLOAT AS last_30_spend,
        COALESCE(SUM(CASE
          WHEN entity_type IN ('Bill', 'Purchase')
            AND txn_date >= CURRENT_DATE - INTERVAL '60 days'
            AND txn_date < CURRENT_DATE - INTERVAL '30 days' THEN total_amount
          WHEN entity_type = 'VendorCredit'
            AND txn_date >= CURRENT_DATE - INTERVAL '60 days'
            AND txn_date < CURRENT_DATE - INTERVAL '30 days' THEN -total_amount
          ELSE 0
        END), 0)::FLOAT AS prior_30_spend,
        COUNT(*) FILTER (WHERE entity_type = 'Bill')::INT AS bill_count,
        COUNT(*) FILTER (WHERE entity_type = 'Bill' AND paid_status = 'open')::INT AS open_bill_count,
        COALESCE(SUM(open_balance) FILTER (WHERE entity_type = 'Bill' AND paid_status = 'open'), 0)::FLOAT AS open_bill_balance,
        COUNT(*) FILTER (WHERE entity_type = 'Bill' AND paid_status = 'open' AND due_date IS NOT NULL AND due_date < CURRENT_DATE)::INT AS overdue_bill_count,
        COUNT(*) FILTER (WHERE entity_type = 'Bill' AND paid_status = 'open' AND due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '7 days')::INT AS bills_due_soon_count,
        COUNT(*) FILTER (WHERE entity_type = 'Purchase')::INT AS purchase_count,
        COALESCE(SUM(total_amount) FILTER (WHERE entity_type = 'Purchase'), 0)::FLOAT AS purchase_amount,
        COUNT(*) FILTER (WHERE entity_type = 'PurchaseOrder')::INT AS purchase_order_count,
        COALESCE(SUM(total_amount) FILTER (WHERE entity_type = 'PurchaseOrder'), 0)::FLOAT AS purchase_order_amount,
        COUNT(*) FILTER (WHERE entity_type = 'BillPayment')::INT AS payment_count,
        COALESCE(SUM(total_amount) FILTER (WHERE entity_type = 'BillPayment'), 0)::FLOAT AS payment_amount,
        COUNT(*) FILTER (WHERE entity_type = 'VendorCredit')::INT AS vendor_credit_count,
        COALESCE(SUM(total_amount) FILTER (WHERE entity_type = 'VendorCredit'), 0)::FLOAT AS vendor_credit_amount,
        COUNT(*) FILTER (WHERE entity_type = 'VendorCredit' AND COALESCE(open_balance, total_amount, 0) <> 0)::INT AS open_vendor_credit_count,
        COUNT(*) FILTER (WHERE receipt_status IN ('missing', 'required'))::INT AS missing_receipt_count,
        COUNT(*) FILTER (WHERE local_project_id IS NULL AND entity_type IN ('Bill', 'Purchase', 'PurchaseOrder'))::INT AS unassigned_job_count,
        COUNT(DISTINCT local_project_id) FILTER (WHERE local_project_id IS NOT NULL)::INT AS local_job_count,
        COUNT(*) FILTER (WHERE suspicious_status IN ('flagged', 'needs_review'))::INT AS suspicious_count,
        MAX(COALESCE(last_updated_time, updated_at)) AS last_activity_at
      FROM qbo_transaction_index
      WHERE org_id = ${orgId} AND vendor_id IS NOT NULL
      GROUP BY vendor_id
    ),
    receipt_usage AS (
      SELECT
        txn.vendor_id AS qbo_vendor_id,
        COUNT(DISTINCT receipt.id)::INT AS receipt_evidence_count
      FROM qbo_receipt_evidence receipt
      JOIN qbo_transaction_index txn
        ON txn.org_id = receipt.org_id
        AND txn.realm_id = receipt.realm_id
        AND txn.entity_type = receipt.entity_type
        AND txn.qbo_id = receipt.qbo_id
      WHERE receipt.org_id = ${orgId} AND txn.vendor_id IS NOT NULL
      GROUP BY txn.vendor_id
    ),
    duplicate_usage AS (
      SELECT
        vendor_id AS qbo_vendor_id,
        COUNT(*)::INT AS duplicate_candidate_count
      FROM (
        SELECT
          vendor_id,
          COUNT(*) OVER (PARTITION BY org_id, realm_id, vendor_id, txn_date, total_amount) AS duplicate_count
        FROM qbo_transaction_index
        WHERE org_id = ${orgId}
          AND vendor_id IS NOT NULL
          AND txn_date IS NOT NULL
          AND total_amount IS NOT NULL
          AND entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'BillPayment', 'VendorCredit')
      ) duplicates
      WHERE duplicate_count > 1
      GROUP BY vendor_id
    )
    SELECT
      vendor.id,
      vendor.realm_id,
      vendor.qbo_id,
      vendor.display_name,
      vendor.name,
      vendor.fully_qualified_name,
      vendor.active,
      vendor.email,
      vendor.phone,
      vendor.balance,
      vendor.currency,
      vendor.last_updated_time,
      COALESCE(vendor_usage.transaction_count, 0)::INT AS transaction_count,
      COALESCE(vendor_usage.total_spend, 0)::FLOAT AS total_spend,
      COALESCE(vendor_usage.last_30_spend, 0)::FLOAT AS last_30_spend,
      COALESCE(vendor_usage.prior_30_spend, 0)::FLOAT AS prior_30_spend,
      COALESCE(vendor_usage.bill_count, 0)::INT AS bill_count,
      COALESCE(vendor_usage.open_bill_count, 0)::INT AS open_bill_count,
      COALESCE(vendor_usage.open_bill_balance, 0)::FLOAT AS open_bill_balance,
      COALESCE(vendor_usage.overdue_bill_count, 0)::INT AS overdue_bill_count,
      COALESCE(vendor_usage.bills_due_soon_count, 0)::INT AS bills_due_soon_count,
      COALESCE(vendor_usage.purchase_count, 0)::INT AS purchase_count,
      COALESCE(vendor_usage.purchase_amount, 0)::FLOAT AS purchase_amount,
      COALESCE(vendor_usage.purchase_order_count, 0)::INT AS purchase_order_count,
      COALESCE(vendor_usage.purchase_order_amount, 0)::FLOAT AS purchase_order_amount,
      COALESCE(vendor_usage.payment_count, 0)::INT AS payment_count,
      COALESCE(vendor_usage.payment_amount, 0)::FLOAT AS payment_amount,
      COALESCE(vendor_usage.vendor_credit_count, 0)::INT AS vendor_credit_count,
      COALESCE(vendor_usage.vendor_credit_amount, 0)::FLOAT AS vendor_credit_amount,
      COALESCE(vendor_usage.open_vendor_credit_count, 0)::INT AS open_vendor_credit_count,
      COALESCE(vendor_usage.missing_receipt_count, 0)::INT AS missing_receipt_count,
      COALESCE(receipt_usage.receipt_evidence_count, 0)::INT AS receipt_evidence_count,
      COALESCE(vendor_usage.unassigned_job_count, 0)::INT AS unassigned_job_count,
      COALESCE(vendor_usage.local_job_count, 0)::INT AS local_job_count,
      COALESCE(vendor_usage.suspicious_count, 0)::INT AS suspicious_count,
      COALESCE(duplicate_usage.duplicate_candidate_count, 0)::INT AS duplicate_candidate_count,
      vendor_usage.last_activity_at
    FROM qbo_list_entity_index vendor
    LEFT JOIN vendor_usage
      ON vendor_usage.qbo_vendor_id = vendor.qbo_id
    LEFT JOIN receipt_usage
      ON receipt_usage.qbo_vendor_id = vendor.qbo_id
    LEFT JOIN duplicate_usage
      ON duplicate_usage.qbo_vendor_id = vendor.qbo_id
    WHERE vendor.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND vendor.realm_id = ${activeRealmId}
      AND vendor.entity_type = 'Vendor'
      AND (${normalizedCursor}::BIGINT IS NULL OR vendor.id < ${normalizedCursor}::BIGINT)
      AND (${Boolean(includeInactive)} OR vendor.active = TRUE)
      AND (
        ${normalizedSearch} = ''
        OR vendor.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.name ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.fully_qualified_name ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.email ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.phone ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedVendorFilter} = ''
        OR (${normalizedVendorFilter} = 'open_bills' AND COALESCE(vendor_usage.open_bill_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'overdue_bills' AND COALESCE(vendor_usage.overdue_bill_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'due_soon' AND COALESCE(vendor_usage.bills_due_soon_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'purchases' AND COALESCE(vendor_usage.purchase_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'purchase_orders' AND COALESCE(vendor_usage.purchase_order_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'credits' AND COALESCE(vendor_usage.vendor_credit_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'missing_receipts' AND COALESCE(vendor_usage.missing_receipt_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'unassigned_jobs' AND COALESCE(vendor_usage.unassigned_job_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'suspicious' AND COALESCE(vendor_usage.suspicious_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'duplicates' AND COALESCE(duplicate_usage.duplicate_candidate_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'has_jobs' AND COALESCE(vendor_usage.local_job_count, 0) > 0)
        OR (${normalizedVendorFilter} = 'inactive' AND vendor.active = FALSE)
      )
    ORDER BY vendor.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapVendorPayablesInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.active) memo.active += 1;
    if (!item.active) memo.inactive += 1;
    if (item.metrics.transactionCount) memo.used += 1;
    memo.totalSpend += item.metrics.totalSpend;
    memo.last30Spend += item.metrics.last30Spend;
    memo.prior30Spend += item.metrics.prior30Spend;
    memo.openBills += item.metrics.openBills;
    memo.openBillBalance += item.metrics.openBillBalance;
    memo.overdueBills += item.metrics.overdueBills;
    memo.billsDueSoon += item.metrics.billsDueSoon;
    memo.purchaseOrders += item.metrics.purchaseOrderCount;
    memo.openCredits += item.metrics.openCredits;
    memo.missingReceipts += item.metrics.missingReceipts;
    memo.unassignedJobs += item.metrics.unassignedJobs;
    memo.suspicious += item.metrics.suspiciousCount;
    memo.duplicateCandidates += item.metrics.duplicateCandidates;
    if (item.metrics.localJobCount) memo.withJobUsage += 1;
    return memo;
  }, {
    total: 0,
    active: 0,
    inactive: 0,
    used: 0,
    totalSpend: 0,
    last30Spend: 0,
    prior30Spend: 0,
    openBills: 0,
    openBillBalance: 0,
    overdueBills: 0,
    billsDueSoon: 0,
    purchaseOrders: 0,
    openCredits: 0,
    missingReceipts: 0,
    unassignedJobs: 0,
    suspicious: 0,
    duplicateCandidates: 0,
    withJobUsage: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      vendorFilter: normalizedVendorFilter,
      includeInactive: Boolean(includeInactive),
    },
  };
}

export async function getSalesFunnel(periodDays, from=null, through=null) {
  await ensureQboSchema();
  const realmId = await getConnectedQboRealmId(QBO_ORG_ID);
  if (!realmId) return [];
  const sql = getSqlClient();
  return sql`
    SELECT currency,
      sum(open_balance) FILTER (WHERE entity_type='Invoice' AND open_balance>0) AS unpaid,
      count(*) FILTER (WHERE entity_type='Invoice' AND open_balance>0 AND due_date<current_date) AS overdue,
      sum(total_amount) FILTER (WHERE entity_type IN ('Payment','SalesReceipt')) AS received,
      count(*) FILTER (WHERE entity_type IN ('Payment','SalesReceipt')) AS received_count,
      sum(total_amount) FILTER (WHERE entity_type='Deposit') AS deposits,
      count(*) FILTER (WHERE entity_type='Deposit') AS deposit_count
    FROM qbo_transaction_index WHERE org_id=${QBO_ORG_ID} AND realm_id=${realmId}
      AND entity_type IN ('Invoice','Payment','SalesReceipt','Deposit')
      AND txn_date BETWEEN COALESCE(${from}::date,current_date-(${periodDays}::integer-1),'-infinity'::date) AND COALESCE(${through}::date,CASE WHEN ${periodDays}::integer IS NOT NULL THEN current_date END,'infinity'::date)
    GROUP BY currency ORDER BY currency`;
}

export async function listQboSalesReceivablesInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  dateFrom = null,
  dateTo = null,
  entityType = "",
  view = "invoices",
  salesFilter = "",
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 75));
  const normalizedCursor = /^\d+$/.test(String(cursor || "")) ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim().slice(0, 120);
  const normalizedView = ["invoices", "estimates", "payments", "credits", "all"].includes(String(view || "").trim())
    ? String(view || "").trim()
    : "invoices";
  const entityTypesByView = {
    invoices: ["Invoice"],
    estimates: ["Estimate"],
    payments: ["Payment", "SalesReceipt", "Deposit"],
    credits: ["CreditMemo", "RefundReceipt"],
    all: ["Invoice", "Estimate", "Payment", "SalesReceipt", "Deposit", "CreditMemo", "RefundReceipt"],
  };
  const normalizedEntityTypes = entityTypesByView[normalizedView];
  const normalizedSalesFilter = [
    "",
    "open",
    "overdue",
    "paid",
    "missing_customer",
    "missing_job_link",
    "line_gaps",
    "unapplied",
    "credits_open",
    "suspicious",
    "approvals",
  ].includes(String(salesFilter || "").trim())
    ? String(salesFilter || "").trim()
    : "";

  const rows = await sql`
    WITH line_usage AS (
      SELECT
        org_id,
        realm_id,
        entity_type,
        qbo_id,
        COUNT(*)::INT AS line_count,
        COALESCE(SUM(amount), 0)::FLOAT AS line_amount,
        COUNT(*) FILTER (WHERE customer_ref_id IS NULL)::INT AS missing_line_customer,
        COUNT(*) FILTER (WHERE item_ref_id IS NULL)::INT AS missing_line_item,
        COUNT(*) FILTER (WHERE class_ref_id IS NULL)::INT AS missing_line_class,
        COUNT(*) FILTER (WHERE department_ref_id IS NULL)::INT AS missing_line_department
      FROM qbo_transaction_lines
      WHERE org_id = ${orgId}
        AND entity_type = ANY(${normalizedEntityTypes})
      GROUP BY org_id, realm_id, entity_type, qbo_id
    )
    SELECT
      txn.*,
      customer.display_name AS customer_name,
      COALESCE(line_usage.line_count, 0)::INT AS line_count,
      COALESCE(line_usage.line_amount, 0)::FLOAT AS line_amount,
      COALESCE(line_usage.missing_line_customer, 0)::INT AS missing_line_customer,
      COALESCE(line_usage.missing_line_item, 0)::INT AS missing_line_item,
      COALESCE(line_usage.missing_line_class, 0)::INT AS missing_line_class,
      COALESCE(line_usage.missing_line_department, 0)::INT AS missing_line_department
    FROM qbo_transaction_index txn
    LEFT JOIN qbo_list_entity_index customer
      ON customer.org_id = txn.org_id
      AND customer.realm_id = txn.realm_id
      AND customer.entity_type = 'Customer'
      AND customer.qbo_id = txn.customer_id
    LEFT JOIN line_usage
      ON line_usage.org_id = txn.org_id
      AND line_usage.realm_id = txn.realm_id
      AND line_usage.entity_type = txn.entity_type
      AND line_usage.qbo_id = txn.qbo_id
    WHERE txn.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND txn.realm_id = ${activeRealmId}
      AND txn.entity_type = ANY(${normalizedEntityTypes})
      AND (${entityType}='' OR txn.entity_type=${entityType})
      AND (${dateFrom}::date IS NULL OR txn.txn_date >= ${dateFrom}::date)
      AND (${dateTo}::date IS NULL OR txn.txn_date <= ${dateTo}::date)
      AND (${normalizedCursor}::bigint IS NULL OR (coalesce(txn.txn_date,'-infinity'::date),txn.id) < (
        SELECT coalesce(previous.txn_date,'-infinity'::date),previous.id FROM qbo_transaction_index previous
        WHERE previous.id=${normalizedCursor}::bigint AND previous.org_id=${orgId} AND previous.realm_id=${activeRealmId}
      ))
      AND (
        ${normalizedSearch} = ''
        OR txn.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.doc_number ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.memo ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.private_note ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.local_project_id ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.display_name ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedSalesFilter} = ''
        OR (${normalizedSalesFilter} = 'open' AND txn.paid_status = 'open')
        OR (${normalizedSalesFilter} = 'overdue' AND txn.entity_type = 'Invoice' AND txn.paid_status = 'open' AND txn.due_date IS NOT NULL AND txn.due_date < CURRENT_DATE)
        OR (${normalizedSalesFilter} = 'paid' AND txn.paid_status = 'paid')
        OR (${normalizedSalesFilter} = 'missing_customer' AND txn.customer_id IS NULL)
        OR (${normalizedSalesFilter} = 'missing_job_link' AND txn.entity_type IN ('Invoice', 'Estimate') AND txn.local_project_id IS NULL)
        OR (${normalizedSalesFilter} = 'line_gaps' AND (
          COALESCE(line_usage.missing_line_customer, 0) > 0
          OR COALESCE(line_usage.missing_line_item, 0) > 0
          OR COALESCE(line_usage.missing_line_class, 0) > 0
          OR COALESCE(line_usage.missing_line_department, 0) > 0
        ))
        OR (${normalizedSalesFilter} = 'unapplied' AND txn.entity_type = 'Payment' AND COALESCE(txn.open_balance, 0) <> 0)
        OR (${normalizedSalesFilter} = 'credits_open' AND txn.entity_type IN ('CreditMemo', 'RefundReceipt') AND COALESCE(txn.open_balance, 0) <> 0)
        OR (${normalizedSalesFilter} = 'suspicious' AND txn.suspicious_status IN ('flagged', 'needs_review'))
        OR (${normalizedSalesFilter} = 'approvals' AND txn.approval_status IN ('pending', 'required'))
      )
    ORDER BY txn.txn_date DESC NULLS LAST, txn.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapSalesReceivableInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    memo.totalAmount += item.totalAmount;
    memo.openBalance += item.openBalance;
    if (item.entityType === "Invoice") memo.invoices += 1;
    if (item.entityType === "Invoice" && item.controls.openInvoice) memo.openInvoices += 1;
    if (item.entityType === "Invoice" && item.controls.overdue) memo.overdueInvoices += 1;
    if (item.entityType === "Estimate") memo.estimates += 1;
    if (item.entityType === "Estimate" && item.controls.openEstimate) memo.openEstimates += 1;
    if (["Payment", "SalesReceipt", "Deposit"].includes(item.entityType)) memo.payments += 1;
    if (item.controls.unappliedPayment) memo.unappliedPayments += 1;
    if (["CreditMemo", "RefundReceipt"].includes(item.entityType)) memo.credits += 1;
    if (item.controls.openCredit) memo.openCredits += 1;
    if (!item.customerId) memo.missingCustomer += 1;
    if (item.controls.missingJobLink) memo.missingJobLinks += 1;
    if (item.lines.missingCustomer || item.lines.missingItem || item.lines.missingClass || item.lines.missingDepartment) memo.lineGaps += 1;
    if (item.suspiciousStatus === "flagged" || item.suspiciousStatus === "needs_review") memo.suspicious += 1;
    if (item.approvalStatus === "pending" || item.approvalStatus === "required") memo.approvals += 1;
    return memo;
  }, {
    total: 0,
    totalAmount: 0,
    openBalance: 0,
    invoices: 0,
    openInvoices: 0,
    overdueInvoices: 0,
    estimates: 0,
    openEstimates: 0,
    payments: 0,
    unappliedPayments: 0,
    credits: 0,
    openCredits: 0,
    missingCustomer: 0,
    missingJobLinks: 0,
    lineGaps: 0,
    suspicious: 0,
    approvals: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      view: normalizedView,
      salesFilter: normalizedSalesFilter,
    },
  };
}

export async function listQboApOperationsInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  dateFrom = null,
  dateTo = null,
  entityType = "",
  view = "bills",
  apFilter = "",
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 75));
  const normalizedCursor = /^\d+$/.test(String(cursor || "")) ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim().slice(0, 120);
  const normalizedView = ["bills", "billPayments", "expenses", "purchaseOrders", "banking", "all"].includes(String(view || "").trim())
    ? String(view || "").trim()
    : "bills";
  const entityTypesByView = {
    billPayments: ["BillPayment"],
    bills: ["Bill"],
    expenses: ["Purchase", "VendorCredit", "RefundReceipt"],
    purchaseOrders: ["PurchaseOrder"],
    banking: ["BillPayment", "Deposit", "Transfer", "Purchase"],
    all: ["Bill", "Purchase", "PurchaseOrder", "VendorCredit", "RefundReceipt", "BillPayment", "Deposit", "Transfer"],
  };
  const normalizedEntityTypes = entityTypesByView[normalizedView];
  const normalizedApFilter = [
    "",
    "open",
    "overdue",
    "due_soon",
    "missing_vendor",
    "missing_receipt",
    "missing_job_link",
    "line_gaps",
    "suspicious",
    "approvals",
    "duplicates",
    "high_amount",
    "payments",
    "credits_open",
  ].includes(String(apFilter || "").trim())
    ? String(apFilter || "").trim()
    : "";

  const rows = await sql`
    WITH line_usage AS (
      SELECT
        org_id,
        realm_id,
        entity_type,
        qbo_id,
        COUNT(*)::INT AS line_count,
        COALESCE(SUM(amount), 0)::FLOAT AS line_amount,
        COUNT(*) FILTER (WHERE account_ref_id IS NULL)::INT AS missing_line_account,
        COUNT(*) FILTER (WHERE customer_ref_id IS NULL)::INT AS missing_line_customer,
        COUNT(*) FILTER (WHERE item_ref_id IS NULL)::INT AS missing_line_item,
        COUNT(*) FILTER (WHERE class_ref_id IS NULL)::INT AS missing_line_class,
        COUNT(*) FILTER (WHERE department_ref_id IS NULL)::INT AS missing_line_department
      FROM qbo_transaction_lines
      WHERE org_id = ${orgId}
        AND entity_type = ANY(${normalizedEntityTypes})
      GROUP BY org_id, realm_id, entity_type, qbo_id
    ),
    duplicate_usage AS (
      SELECT
        id,
        COUNT(*) OVER (PARTITION BY org_id, realm_id, COALESCE(vendor_id, customer_id, account_id, ''), txn_date, total_amount) AS duplicate_count
      FROM qbo_transaction_index
      WHERE org_id = ${orgId}
        AND entity_type = ANY(${normalizedEntityTypes})
        AND txn_date IS NOT NULL
        AND total_amount IS NOT NULL
    )
    SELECT
      txn.*,
      vendor.display_name AS vendor_name,
      customer.display_name AS customer_name,
      account.display_name AS account_name,
      COALESCE(line_usage.line_count, 0)::INT AS line_count,
      COALESCE(line_usage.line_amount, 0)::FLOAT AS line_amount,
      COALESCE(line_usage.missing_line_account, 0)::INT AS missing_line_account,
      COALESCE(line_usage.missing_line_customer, 0)::INT AS missing_line_customer,
      COALESCE(line_usage.missing_line_item, 0)::INT AS missing_line_item,
      COALESCE(line_usage.missing_line_class, 0)::INT AS missing_line_class,
      COALESCE(line_usage.missing_line_department, 0)::INT AS missing_line_department,
      COALESCE(duplicate_usage.duplicate_count, 0)::INT AS duplicate_count
    FROM qbo_transaction_index txn
    LEFT JOIN qbo_list_entity_index vendor
      ON vendor.org_id = txn.org_id
      AND vendor.realm_id = txn.realm_id
      AND vendor.entity_type = 'Vendor'
      AND vendor.qbo_id = txn.vendor_id
    LEFT JOIN qbo_list_entity_index customer
      ON customer.org_id = txn.org_id
      AND customer.realm_id = txn.realm_id
      AND customer.entity_type = 'Customer'
      AND customer.qbo_id = txn.customer_id
    LEFT JOIN qbo_list_entity_index account
      ON account.org_id = txn.org_id
      AND account.realm_id = txn.realm_id
      AND account.entity_type = 'Account'
      AND account.qbo_id = txn.account_id
    LEFT JOIN line_usage
      ON line_usage.org_id = txn.org_id
      AND line_usage.realm_id = txn.realm_id
      AND line_usage.entity_type = txn.entity_type
      AND line_usage.qbo_id = txn.qbo_id
    LEFT JOIN duplicate_usage
      ON duplicate_usage.id = txn.id
    WHERE txn.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND txn.realm_id = ${activeRealmId}
      AND txn.entity_type = ANY(${normalizedEntityTypes})
      AND (${entityType}='' OR txn.entity_type=${entityType})
      AND (${dateFrom}::date IS NULL OR txn.txn_date >= ${dateFrom}::date)
      AND (${dateTo}::date IS NULL OR txn.txn_date <= ${dateTo}::date)
      AND (${normalizedCursor}::bigint IS NULL OR (coalesce(txn.txn_date,'-infinity'::date),txn.id) < (
        SELECT coalesce(previous.txn_date,'-infinity'::date),previous.id FROM qbo_transaction_index previous
        WHERE previous.id=${normalizedCursor}::bigint AND previous.org_id=${orgId} AND previous.realm_id=${activeRealmId}
      ))
      AND (
        ${normalizedSearch} = ''
        OR txn.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.doc_number ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.memo ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.private_note ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.local_project_id ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR account.display_name ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedApFilter} = ''
        OR (${normalizedApFilter} = 'open' AND (
          (txn.entity_type = 'Bill' AND txn.paid_status = 'open')
          OR (txn.entity_type = 'PurchaseOrder' AND COALESCE(txn.paid_status, '') NOT IN ('closed', 'paid'))
        ))
        OR (${normalizedApFilter} = 'overdue' AND txn.entity_type = 'Bill' AND txn.paid_status = 'open' AND txn.due_date IS NOT NULL AND txn.due_date < CURRENT_DATE)
        OR (${normalizedApFilter} = 'due_soon' AND txn.entity_type = 'Bill' AND txn.paid_status = 'open' AND txn.due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '7 days')
        OR (${normalizedApFilter} = 'missing_vendor' AND txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'VendorCredit', 'BillPayment') AND txn.vendor_id IS NULL)
        OR (${normalizedApFilter} = 'missing_receipt' AND txn.receipt_status IN ('missing', 'required'))
        OR (${normalizedApFilter} = 'missing_job_link' AND txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder') AND txn.local_project_id IS NULL)
        OR (${normalizedApFilter} = 'line_gaps' AND (
          COALESCE(line_usage.missing_line_account, 0) > 0
          OR COALESCE(line_usage.missing_line_customer, 0) > 0
          OR COALESCE(line_usage.missing_line_item, 0) > 0
          OR COALESCE(line_usage.missing_line_class, 0) > 0
          OR COALESCE(line_usage.missing_line_department, 0) > 0
        ))
        OR (${normalizedApFilter} = 'suspicious' AND txn.suspicious_status IN ('flagged', 'needs_review'))
        OR (${normalizedApFilter} = 'approvals' AND txn.approval_status IN ('pending', 'required'))
        OR (${normalizedApFilter} = 'duplicates' AND COALESCE(duplicate_usage.duplicate_count, 0) > 1)
        OR (${normalizedApFilter} = 'high_amount' AND ABS(COALESCE(txn.total_amount, 0)) >= 1000)
        OR (${normalizedApFilter} = 'payments' AND txn.entity_type = 'BillPayment')
        OR (${normalizedApFilter} = 'credits_open' AND txn.entity_type = 'VendorCredit' AND COALESCE(txn.open_balance, txn.total_amount, 0) <> 0)
      )
    ORDER BY txn.txn_date DESC NULLS LAST, txn.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapApOperationInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    memo.totalAmount += item.totalAmount;
    memo.openBalance += item.openBalance;
    if (item.entityType === "Bill") memo.bills += 1;
    if (item.controls.openBill) memo.openBills += 1;
    if (item.controls.overdue) memo.overdueBills += 1;
    if (item.controls.dueSoon) memo.dueSoon += 1;
    if (item.entityType === "Purchase") memo.purchases += 1;
    if (item.entityType === "PurchaseOrder") memo.purchaseOrders += 1;
    if (item.controls.openPurchaseOrder) memo.openPurchaseOrders += 1;
    if (item.entityType === "BillPayment") memo.billPayments += 1;
    if (item.entityType === "VendorCredit") memo.vendorCredits += 1;
    if (item.controls.openVendorCredit) memo.openVendorCredits += 1;
    if (!item.vendorId && ["Bill", "Purchase", "PurchaseOrder", "VendorCredit", "BillPayment"].includes(item.entityType)) memo.missingVendor += 1;
    if (item.receiptStatus === "missing" || item.receiptStatus === "required") memo.missingReceipts += 1;
    if (!item.localProjectId && ["Bill", "Purchase", "PurchaseOrder"].includes(item.entityType)) memo.missingJobLinks += 1;
    if (item.lines.missingAccount || item.lines.missingCustomer || item.lines.missingItem || item.lines.missingClass || item.lines.missingDepartment) memo.lineGaps += 1;
    if (item.controls.duplicateCandidate) memo.duplicates += 1;
    if (item.controls.highAmount) memo.highAmount += 1;
    if (item.suspiciousStatus === "flagged" || item.suspiciousStatus === "needs_review") memo.suspicious += 1;
    if (item.approvalStatus === "pending" || item.approvalStatus === "required") memo.approvals += 1;
    return memo;
  }, {
    total: 0,
    totalAmount: 0,
    openBalance: 0,
    bills: 0,
    openBills: 0,
    overdueBills: 0,
    dueSoon: 0,
    purchases: 0,
    purchaseOrders: 0,
    openPurchaseOrders: 0,
    billPayments: 0,
    vendorCredits: 0,
    openVendorCredits: 0,
    missingVendor: 0,
    missingReceipts: 0,
    missingJobLinks: 0,
    lineGaps: 0,
    duplicates: 0,
    highAmount: 0,
    suspicious: 0,
    approvals: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      view: normalizedView,
      apFilter: normalizedApFilter,
    },
  };
}

export async function listQboCashMovementInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  cashFilter = "",
  bankAccount = "",
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 75));
  const normalizedCursor = /^\d+$/.test(String(cursor || "")) ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim().slice(0, 120);
  const accountId = String(bankAccount || "").trim().slice(0, 128);
  const cashEntityTypes = ["Payment", "SalesReceipt", "Deposit", "BillPayment", "Purchase", "RefundReceipt", "Transfer"];
  const normalizedCashFilter = [
    "",
    "inflows",
    "outflows",
    "transfers",
    "deposits",
    "unmatched_deposits",
    "bill_payments",
    "purchases",
    "refunds",
    "missing_account",
    "line_gaps",
    "duplicates",
    "high_amount",
    "suspicious",
    "approvals",
  ].includes(String(cashFilter || "").trim())
    ? String(cashFilter || "").trim()
    : "";

  const rows = await sql`
    WITH line_usage AS (
      SELECT
        org_id,
        realm_id,
        entity_type,
        qbo_id,
        COUNT(*)::INT AS line_count,
        COALESCE(SUM(amount), 0)::FLOAT AS line_amount,
        COUNT(*) FILTER (WHERE account_ref_id IS NULL)::INT AS missing_line_account,
        COUNT(*) FILTER (WHERE customer_ref_id IS NULL)::INT AS missing_line_customer,
        COUNT(*) FILTER (WHERE item_ref_id IS NULL)::INT AS missing_line_item,
        COUNT(*) FILTER (WHERE class_ref_id IS NULL)::INT AS missing_line_class,
        COUNT(*) FILTER (WHERE department_ref_id IS NULL)::INT AS missing_line_department
      FROM qbo_transaction_lines
      WHERE org_id = ${orgId}
        AND entity_type = ANY(${cashEntityTypes})
      GROUP BY org_id, realm_id, entity_type, qbo_id
    ),
    raw_usage AS (
      SELECT
        org_id,
        realm_id,
        entity_type,
        qbo_id,
        payload_json,
        COALESCE((
          SELECT SUM(jsonb_array_length(COALESCE(line.value->'LinkedTxn', '[]'::jsonb)))::INT
          FROM jsonb_array_elements(COALESCE(payload_json->'Line', '[]'::jsonb)) AS line(value)
        ), 0)::INT AS linked_txn_count,
        COALESCE(
          payload_json->'AccountRef'->>'value',
          payload_json->'FromAccountRef'->>'value',
          payload_json->'CheckPayment'->'BankAccountRef'->>'value',
          payload_json->'CreditCardPayment'->'CCAccountRef'->>'value'
        ) AS source_account_id,
        COALESCE(
          payload_json->'DepositToAccountRef'->>'value',
          payload_json->'ToAccountRef'->>'value',
          payload_json->'CreditCardPayment'->'BankAccountRef'->>'value'
        ) AS destination_account_id
      FROM qbo_raw_entities
      WHERE org_id = ${orgId}
        AND entity_type = ANY(${cashEntityTypes})
    ),
    duplicate_usage AS (
      SELECT
        id,
        COUNT(*) OVER (PARTITION BY org_id, realm_id, entity_type, COALESCE(vendor_id, customer_id, account_id, ''), txn_date, total_amount) AS duplicate_count
      FROM qbo_transaction_index
      WHERE org_id = ${orgId}
        AND entity_type = ANY(${cashEntityTypes})
        AND txn_date IS NOT NULL
        AND total_amount IS NOT NULL
    )
    SELECT
      txn.*,
      raw_usage.payload_json,
      vendor.display_name AS vendor_name,
      customer.display_name AS customer_name,
      account.display_name AS account_name,
      COALESCE(line_usage.line_count, 0)::INT AS line_count,
      COALESCE(line_usage.line_amount, 0)::FLOAT AS line_amount,
      COALESCE(line_usage.missing_line_account, 0)::INT AS missing_line_account,
      COALESCE(line_usage.missing_line_customer, 0)::INT AS missing_line_customer,
      COALESCE(line_usage.missing_line_item, 0)::INT AS missing_line_item,
      COALESCE(line_usage.missing_line_class, 0)::INT AS missing_line_class,
      COALESCE(line_usage.missing_line_department, 0)::INT AS missing_line_department,
      COALESCE(raw_usage.linked_txn_count, 0)::INT AS linked_txn_count,
      raw_usage.source_account_id,
      raw_usage.destination_account_id,
      COALESCE(duplicate_usage.duplicate_count, 0)::INT AS duplicate_count
    FROM qbo_transaction_index txn
    LEFT JOIN raw_usage
      ON raw_usage.org_id = txn.org_id
      AND raw_usage.realm_id = txn.realm_id
      AND raw_usage.entity_type = txn.entity_type
      AND raw_usage.qbo_id = txn.qbo_id
    LEFT JOIN qbo_list_entity_index vendor
      ON vendor.org_id = txn.org_id
      AND vendor.realm_id = txn.realm_id
      AND vendor.entity_type = 'Vendor'
      AND vendor.qbo_id = txn.vendor_id
    LEFT JOIN qbo_list_entity_index customer
      ON customer.org_id = txn.org_id
      AND customer.realm_id = txn.realm_id
      AND customer.entity_type = 'Customer'
      AND customer.qbo_id = txn.customer_id
    LEFT JOIN qbo_list_entity_index account
      ON account.org_id = txn.org_id
      AND account.realm_id = txn.realm_id
      AND account.entity_type = 'Account'
      AND account.qbo_id = COALESCE(txn.account_id, raw_usage.source_account_id, raw_usage.destination_account_id)
    LEFT JOIN line_usage
      ON line_usage.org_id = txn.org_id
      AND line_usage.realm_id = txn.realm_id
      AND line_usage.entity_type = txn.entity_type
      AND line_usage.qbo_id = txn.qbo_id
    LEFT JOIN duplicate_usage
      ON duplicate_usage.id = txn.id
    WHERE txn.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND txn.realm_id = ${activeRealmId}
      AND txn.entity_type = ANY(${cashEntityTypes})
      AND (${accountId} = '' OR ${accountId} IN (txn.account_id, raw_usage.source_account_id, raw_usage.destination_account_id))
      AND (${normalizedCursor}::BIGINT IS NULL OR txn.id < ${normalizedCursor}::BIGINT)
      AND (
        ${normalizedSearch} = ''
        OR txn.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.doc_number ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.memo ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.private_note ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR account.display_name ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedCashFilter} = ''
        OR (${normalizedCashFilter} = 'inflows' AND txn.cash_impact_side = 'inflow')
        OR (${normalizedCashFilter} = 'outflows' AND txn.cash_impact_side = 'outflow')
        OR (${normalizedCashFilter} = 'transfers' AND (txn.entity_type = 'Transfer' OR txn.cash_impact_side = 'internal'))
        OR (${normalizedCashFilter} = 'deposits' AND txn.entity_type = 'Deposit')
        OR (${normalizedCashFilter} = 'unmatched_deposits' AND txn.entity_type = 'Deposit' AND COALESCE(raw_usage.linked_txn_count, 0) = 0)
        OR (${normalizedCashFilter} = 'bill_payments' AND txn.entity_type = 'BillPayment')
        OR (${normalizedCashFilter} = 'purchases' AND txn.entity_type = 'Purchase')
        OR (${normalizedCashFilter} = 'refunds' AND txn.entity_type = 'RefundReceipt')
        OR (${normalizedCashFilter} = 'missing_account' AND COALESCE(txn.account_id, raw_usage.source_account_id, raw_usage.destination_account_id) IS NULL)
        OR (${normalizedCashFilter} = 'line_gaps' AND (
          COALESCE(line_usage.missing_line_account, 0) > 0
          OR COALESCE(line_usage.missing_line_customer, 0) > 0
          OR COALESCE(line_usage.missing_line_item, 0) > 0
          OR COALESCE(line_usage.missing_line_class, 0) > 0
          OR COALESCE(line_usage.missing_line_department, 0) > 0
        ))
        OR (${normalizedCashFilter} = 'duplicates' AND COALESCE(duplicate_usage.duplicate_count, 0) > 1)
        OR (${normalizedCashFilter} = 'high_amount' AND ABS(COALESCE(txn.total_amount, 0)) >= 1000)
        OR (${normalizedCashFilter} = 'suspicious' AND txn.suspicious_status IN ('flagged', 'needs_review'))
        OR (${normalizedCashFilter} = 'approvals' AND txn.approval_status IN ('pending', 'required'))
      )
    ORDER BY txn.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapCashMovementInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.controls.inflow) {
      memo.inflows += 1;
      memo.inflowAmount += item.totalAmount;
    }
    if (item.controls.outflow) {
      memo.outflows += 1;
      memo.outflowAmount += item.totalAmount;
    }
    if (item.controls.internalTransfer) memo.transfers += 1;
    if (item.entityType === "Deposit") memo.deposits += 1;
    if (item.controls.unmatchedDeposit) memo.unmatchedDeposits += 1;
    if (item.entityType === "BillPayment") memo.billPayments += 1;
    if (item.entityType === "Purchase") memo.purchases += 1;
    if (item.entityType === "RefundReceipt") memo.refunds += 1;
    if (item.controls.missingBankAccount) memo.missingAccounts += 1;
    if (item.lines.missingAccount || item.lines.missingCustomer || item.lines.missingItem || item.lines.missingClass || item.lines.missingDepartment) memo.lineGaps += 1;
    if (item.controls.duplicateCandidate) memo.duplicates += 1;
    if (item.controls.highAmount) memo.highAmount += 1;
    if (item.suspiciousStatus === "flagged" || item.suspiciousStatus === "needs_review") memo.suspicious += 1;
    if (item.approvalStatus === "pending" || item.approvalStatus === "required") memo.approvals += 1;
    return memo;
  }, {
    total: 0,
    inflows: 0,
    outflows: 0,
    transfers: 0,
    deposits: 0,
    unmatchedDeposits: 0,
    billPayments: 0,
    purchases: 0,
    refunds: 0,
    inflowAmount: 0,
    outflowAmount: 0,
    missingAccounts: 0,
    lineGaps: 0,
    duplicates: 0,
    highAmount: 0,
    suspicious: 0,
    approvals: 0,
  });

  const accounts = await sql`
    SELECT qbo_id AS id, display_name AS name, balance, currency
    FROM qbo_list_entity_index
    WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
      AND entity_type = 'Account' AND active AND entity_type_label IN ('Bank', 'Credit Card')
    ORDER BY display_name, qbo_id
  `;
  return {
    accounts,
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      cashFilter: normalizedCashFilter,
    },
  };
}

export async function listQboJournalEntryInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  journalFilter = "",
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.min(Math.max(Number(limit) || 75, 1), 150);
  const normalizedCursor = cursor ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim();
  const normalizedJournalFilter = new Set([
    "",
    "large",
    "old_period",
    "revenue",
    "job_cost",
    "line_gaps",
    "missing_memo",
    "suspicious",
    "approvals",
  ]).has(String(journalFilter || "")) ? String(journalFilter || "") : "";

  const rows = await sql`
    WITH line_usage AS (
      SELECT
        line.org_id,
        line.realm_id,
        line.entity_type,
        line.qbo_id,
        COUNT(*)::INT AS line_count,
        COALESCE(SUM(ABS(line.amount)), 0)::FLOAT AS absolute_line_amount,
        COUNT(DISTINCT line.account_ref_id) FILTER (WHERE line.account_ref_id IS NOT NULL)::INT AS account_count,
        COUNT(*) FILTER (WHERE line.account_ref_id IS NULL)::INT AS missing_line_account,
        COUNT(*) FILTER (WHERE line.customer_ref_id IS NULL)::INT AS missing_line_customer,
        COUNT(*) FILTER (WHERE line.class_ref_id IS NULL)::INT AS missing_line_class,
        COUNT(*) FILTER (WHERE line.department_ref_id IS NULL)::INT AS missing_line_department,
        COUNT(*) FILTER (WHERE account.entity_type_label ILIKE '%income%' OR account.entity_subtype ILIKE '%income%')::INT AS revenue_line_count,
        COUNT(*) FILTER (WHERE account.entity_type_label ILIKE '%expense%' OR account.entity_subtype ILIKE '%expense%' OR account.entity_type_label ILIKE '%cost%' OR account.entity_subtype ILIKE '%cost%')::INT AS job_cost_line_count
      FROM qbo_transaction_lines line
      LEFT JOIN qbo_list_entity_index account
        ON account.org_id = line.org_id
        AND account.realm_id = line.realm_id
        AND account.entity_type = 'Account'
        AND account.qbo_id = line.account_ref_id
      WHERE line.org_id = ${orgId}
        AND line.entity_type = 'JournalEntry'
      GROUP BY line.org_id, line.realm_id, line.entity_type, line.qbo_id
    )
    SELECT
      txn.*,
      COALESCE(line_usage.line_count, 0)::INT AS line_count,
      COALESCE(line_usage.absolute_line_amount, 0)::FLOAT AS absolute_line_amount,
      COALESCE(line_usage.account_count, 0)::INT AS account_count,
      COALESCE(line_usage.missing_line_account, 0)::INT AS missing_line_account,
      COALESCE(line_usage.missing_line_customer, 0)::INT AS missing_line_customer,
      COALESCE(line_usage.missing_line_class, 0)::INT AS missing_line_class,
      COALESCE(line_usage.missing_line_department, 0)::INT AS missing_line_department,
      COALESCE(line_usage.revenue_line_count, 0)::INT AS revenue_line_count,
      COALESCE(line_usage.job_cost_line_count, 0)::INT AS job_cost_line_count
    FROM qbo_transaction_index txn
    LEFT JOIN line_usage
      ON line_usage.org_id = txn.org_id
      AND line_usage.realm_id = txn.realm_id
      AND line_usage.entity_type = txn.entity_type
      AND line_usage.qbo_id = txn.qbo_id
    WHERE txn.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND txn.realm_id = ${activeRealmId}
      AND txn.entity_type = 'JournalEntry'
      AND (${normalizedCursor}::BIGINT IS NULL OR txn.id < ${normalizedCursor}::BIGINT)
      AND (
        ${normalizedSearch} = ''
        OR txn.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.doc_number ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.memo ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.private_note ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedJournalFilter} = ''
        OR (${normalizedJournalFilter} = 'large' AND GREATEST(ABS(COALESCE(txn.total_amount, 0)), COALESCE(line_usage.absolute_line_amount, 0)) >= 1000)
        OR (${normalizedJournalFilter} = 'old_period' AND txn.txn_date IS NOT NULL AND txn.txn_date < CURRENT_DATE - INTERVAL '90 days')
        OR (${normalizedJournalFilter} = 'revenue' AND COALESCE(line_usage.revenue_line_count, 0) > 0)
        OR (${normalizedJournalFilter} = 'job_cost' AND COALESCE(line_usage.job_cost_line_count, 0) > 0)
        OR (${normalizedJournalFilter} = 'line_gaps' AND (
          COALESCE(line_usage.missing_line_account, 0) > 0
          OR COALESCE(line_usage.missing_line_customer, 0) > 0
          OR COALESCE(line_usage.missing_line_class, 0) > 0
          OR COALESCE(line_usage.missing_line_department, 0) > 0
        ))
        OR (${normalizedJournalFilter} = 'missing_memo' AND txn.memo IS NULL AND txn.private_note IS NULL)
        OR (${normalizedJournalFilter} = 'suspicious' AND txn.suspicious_status IN ('flagged', 'needs_review'))
        OR (${normalizedJournalFilter} = 'approvals' AND txn.approval_status IN ('pending', 'required'))
      )
    ORDER BY txn.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapJournalEntryInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    memo.totalAmount += item.totalAmount;
    memo.absoluteLineAmount += item.lines.absoluteAmount;
    if (item.controls.highAmount) memo.large += 1;
    if (item.controls.oldPeriod) memo.oldPeriod += 1;
    if (item.controls.revenueImpact) memo.revenueImpact += 1;
    if (item.controls.jobCostImpact) memo.jobCostImpact += 1;
    if (item.controls.lineGaps) memo.lineGaps += 1;
    if (!item.memo) memo.missingMemo += 1;
    if (item.suspiciousStatus === "flagged" || item.suspiciousStatus === "needs_review") memo.suspicious += 1;
    if (item.approvalStatus === "pending" || item.approvalStatus === "required") memo.approvals += 1;
    return memo;
  }, {
    total: 0,
    totalAmount: 0,
    absoluteLineAmount: 0,
    large: 0,
    oldPeriod: 0,
    revenueImpact: 0,
    jobCostImpact: 0,
    lineGaps: 0,
    missingMemo: 0,
    suspicious: 0,
    approvals: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      journalFilter: normalizedJournalFilter,
    },
  };
}

export async function listQboItemServiceInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  itemFilter = "",
  includeInactive = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.min(Math.max(Number(limit) || 75, 1), 150);
  const normalizedCursor = cursor ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim();
  const normalizedItemFilter = new Set([
    "",
    "used",
    "sales",
    "purchasing",
    "estimates",
    "invoices",
    "bills",
    "purchase_orders",
    "missing_accounts",
    "missing_cost",
    "inventory",
    "negative_margin",
    "line_gaps",
    "inactive",
  ]).has(String(itemFilter || "")) ? String(itemFilter || "") : "";
  const inactive = Boolean(includeInactive);

  const rows = await sql`
    WITH line_usage AS (
      SELECT
        line.org_id,
        line.realm_id,
        line.item_ref_id AS qbo_item_id,
        COUNT(*)::INT AS line_count,
        COUNT(DISTINCT txn.id)::INT AS transaction_count,
        COALESCE(SUM(line.quantity), 0)::FLOAT AS quantity,
        COALESCE(SUM(CASE
          WHEN txn.entity_type IN ('Invoice', 'SalesReceipt') THEN line.amount
          WHEN txn.entity_type IN ('CreditMemo', 'RefundReceipt') THEN -line.amount
          ELSE 0
        END), 0)::FLOAT AS revenue_amount,
        COALESCE(SUM(CASE
          WHEN txn.entity_type IN ('Bill', 'Purchase') THEN line.amount
          WHEN txn.entity_type = 'VendorCredit' THEN -line.amount
          ELSE 0
        END), 0)::FLOAT AS cost_amount,
        COUNT(*) FILTER (WHERE txn.entity_type IN ('Invoice', 'SalesReceipt'))::INT AS sales_line_count,
        COUNT(*) FILTER (WHERE txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'VendorCredit'))::INT AS purchase_line_count,
        COUNT(*) FILTER (WHERE txn.entity_type = 'Estimate')::INT AS estimate_line_count,
        COUNT(*) FILTER (WHERE txn.entity_type = 'Invoice')::INT AS invoice_line_count,
        COUNT(*) FILTER (WHERE txn.entity_type = 'Bill')::INT AS bill_line_count,
        COUNT(*) FILTER (WHERE txn.entity_type = 'PurchaseOrder')::INT AS purchase_order_line_count,
        COUNT(*) FILTER (WHERE line.customer_ref_id IS NULL)::INT AS missing_customer,
        COUNT(*) FILTER (WHERE line.class_ref_id IS NULL)::INT AS missing_class,
        COUNT(*) FILTER (WHERE line.department_ref_id IS NULL)::INT AS missing_department,
        COUNT(*) FILTER (WHERE line.billable_status IS NULL)::INT AS missing_billable,
        COUNT(DISTINCT txn.local_project_id) FILTER (WHERE txn.local_project_id IS NOT NULL)::INT AS local_job_count
      FROM qbo_transaction_lines line
      JOIN qbo_transaction_index txn
        ON txn.org_id = line.org_id
        AND txn.realm_id = line.realm_id
        AND txn.entity_type = line.entity_type
        AND txn.qbo_id = line.qbo_id
      WHERE line.org_id = ${orgId}
        AND line.item_ref_id IS NOT NULL
      GROUP BY line.org_id, line.realm_id, line.item_ref_id
    )
    SELECT
      item.id,
      item.realm_id,
      item.qbo_id,
      item.display_name,
      item.name,
      item.fully_qualified_name,
      item.active,
      item.entity_type_label AS item_type,
      item.entity_subtype AS item_subtype,
      item.taxable,
      item.parent_ref_id,
      item.last_updated_time,
      item.raw_json,
      COALESCE(line_usage.line_count, 0)::INT AS line_count,
      COALESCE(line_usage.transaction_count, 0)::INT AS transaction_count,
      COALESCE(line_usage.quantity, 0)::FLOAT AS quantity,
      COALESCE(line_usage.revenue_amount, 0)::FLOAT AS revenue_amount,
      COALESCE(line_usage.cost_amount, 0)::FLOAT AS cost_amount,
      COALESCE(line_usage.sales_line_count, 0)::INT AS sales_line_count,
      COALESCE(line_usage.purchase_line_count, 0)::INT AS purchase_line_count,
      COALESCE(line_usage.estimate_line_count, 0)::INT AS estimate_line_count,
      COALESCE(line_usage.invoice_line_count, 0)::INT AS invoice_line_count,
      COALESCE(line_usage.bill_line_count, 0)::INT AS bill_line_count,
      COALESCE(line_usage.purchase_order_line_count, 0)::INT AS purchase_order_line_count,
      COALESCE(line_usage.missing_customer, 0)::INT AS missing_customer,
      COALESCE(line_usage.missing_class, 0)::INT AS missing_class,
      COALESCE(line_usage.missing_department, 0)::INT AS missing_department,
      COALESCE(line_usage.missing_billable, 0)::INT AS missing_billable,
      COALESCE(line_usage.local_job_count, 0)::INT AS local_job_count
    FROM qbo_list_entity_index item
    LEFT JOIN line_usage
      ON line_usage.org_id = item.org_id
      AND line_usage.realm_id = item.realm_id
      AND line_usage.qbo_item_id = item.qbo_id
    WHERE item.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND item.realm_id = ${activeRealmId}
      AND item.entity_type = 'Item'
      AND (${inactive}::BOOLEAN OR item.active = TRUE)
      AND (${normalizedCursor}::BIGINT IS NULL OR item.id < ${normalizedCursor}::BIGINT)
      AND (
        ${normalizedSearch} = ''
        OR item.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR item.name ILIKE '%' || ${normalizedSearch} || '%'
        OR item.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR item.fully_qualified_name ILIKE '%' || ${normalizedSearch} || '%'
        OR item.entity_type_label ILIKE '%' || ${normalizedSearch} || '%'
        OR item.entity_subtype ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedItemFilter} = ''
        OR (${normalizedItemFilter} = 'used' AND COALESCE(line_usage.line_count, 0) > 0)
        OR (${normalizedItemFilter} = 'sales' AND COALESCE(line_usage.sales_line_count, 0) > 0)
        OR (${normalizedItemFilter} = 'purchasing' AND COALESCE(line_usage.purchase_line_count, 0) > 0)
        OR (${normalizedItemFilter} = 'estimates' AND COALESCE(line_usage.estimate_line_count, 0) > 0)
        OR (${normalizedItemFilter} = 'invoices' AND COALESCE(line_usage.invoice_line_count, 0) > 0)
        OR (${normalizedItemFilter} = 'bills' AND COALESCE(line_usage.bill_line_count, 0) > 0)
        OR (${normalizedItemFilter} = 'purchase_orders' AND COALESCE(line_usage.purchase_order_line_count, 0) > 0)
        OR (${normalizedItemFilter} = 'missing_accounts' AND (
          (COALESCE(line_usage.sales_line_count, 0) > 0 AND COALESCE(item.raw_json->'IncomeAccountRef'->>'value', NULLIF(item.raw_json->>'IncomeAccountRef', '')) IS NULL)
          OR (COALESCE(line_usage.purchase_line_count, 0) > 0 AND COALESCE(item.raw_json->'ExpenseAccountRef'->>'value', item.raw_json->'COGSAccountRef'->>'value', NULLIF(item.raw_json->>'ExpenseAccountRef', ''), NULLIF(item.raw_json->>'COGSAccountRef', '')) IS NULL)
          OR ((item.entity_subtype = 'Inventory' OR item.raw_json->>'Type' = 'Inventory' OR LOWER(COALESCE(item.raw_json->>'TrackQtyOnHand', '')) = 'true') AND COALESCE(item.raw_json->'AssetAccountRef'->>'value', NULLIF(item.raw_json->>'AssetAccountRef', '')) IS NULL)
        ))
        OR (${normalizedItemFilter} = 'missing_cost' AND COALESCE(line_usage.purchase_line_count, 0) > 0 AND COALESCE(NULLIF(item.raw_json->>'PurchaseCost', ''), '0') IN ('0', '0.0', '0.00'))
        OR (${normalizedItemFilter} = 'inventory' AND (item.entity_subtype = 'Inventory' OR item.raw_json->>'Type' = 'Inventory' OR LOWER(COALESCE(item.raw_json->>'TrackQtyOnHand', '')) = 'true'))
        OR (${normalizedItemFilter} = 'negative_margin' AND COALESCE(line_usage.revenue_amount, 0) - COALESCE(line_usage.cost_amount, 0) < 0)
        OR (${normalizedItemFilter} = 'line_gaps' AND (
          COALESCE(line_usage.missing_customer, 0) > 0
          OR COALESCE(line_usage.missing_class, 0) > 0
          OR COALESCE(line_usage.missing_department, 0) > 0
          OR COALESCE(line_usage.missing_billable, 0) > 0
        ))
        OR (${normalizedItemFilter} = 'inactive' AND item.active = FALSE)
      )
    ORDER BY item.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapItemServiceInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.active) memo.active += 1;
    if (!item.active) memo.inactive += 1;
    if (item.usage.lineCount) memo.used += 1;
    if (item.controls.usedInSales) memo.salesItems += 1;
    if (item.controls.usedInPurchasing) memo.purchasingItems += 1;
    if (item.controls.inventory) memo.inventoryItems += 1;
    if (item.controls.missingAccountMapping) memo.missingAccountMapping += 1;
    if (item.controls.missingCost) memo.missingCost += 1;
    if (item.usage.margin < 0) memo.negativeMargin += 1;
    if (item.usage.missingCustomer || item.usage.missingClass || item.usage.missingDepartment || item.usage.missingBillable) memo.lineGaps += 1;
    memo.quantity += item.usage.quantity;
    memo.revenueAmount += item.usage.revenueAmount;
    memo.costAmount += item.usage.costAmount;
    memo.margin += item.usage.margin;
    return memo;
  }, {
    total: 0,
    active: 0,
    inactive: 0,
    used: 0,
    salesItems: 0,
    purchasingItems: 0,
    inventoryItems: 0,
    missingAccountMapping: 0,
    missingCost: 0,
    negativeMargin: 0,
    lineGaps: 0,
    quantity: 0,
    revenueAmount: 0,
    costAmount: 0,
    margin: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      itemFilter: normalizedItemFilter,
      includeInactive: inactive,
    },
  };
}

export async function listQboEmployeeLaborInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  employeeFilter = "",
  includeInactive = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.min(Math.max(Number(limit) || 75, 1), 150);
  const normalizedCursor = cursor ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim();
  const normalizedEmployeeFilter = new Set([
    "",
    "has_time",
    "no_time",
    "missing_mapping",
    "missing_job_time",
    "missing_item_time",
    "billable",
    "unbilled",
    "inactive",
  ]).has(String(employeeFilter || "")) ? String(employeeFilter || "") : "";
  const inactive = Boolean(includeInactive);

  const rows = await sql`
    WITH time_rows AS (
      SELECT
        raw.org_id,
        raw.realm_id,
        raw.payload_json->'EmployeeRef'->>'value' AS employee_ref_id,
        raw.payload_json->'CustomerRef'->>'value' AS customer_ref_id,
        raw.payload_json->'ItemRef'->>'value' AS item_ref_id,
        raw.payload_json->>'BillableStatus' AS billable_status,
        (
          CASE WHEN raw.payload_json->>'Hours' ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (raw.payload_json->>'Hours')::NUMERIC ELSE 0 END
          + CASE WHEN raw.payload_json->>'Minutes' ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (raw.payload_json->>'Minutes')::NUMERIC / 60 ELSE 0 END
        ) AS time_hours,
        CASE WHEN raw.payload_json->>'HourlyRate' ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (raw.payload_json->>'HourlyRate')::NUMERIC ELSE 0 END AS hourly_rate
      FROM qbo_raw_entities raw
      WHERE raw.org_id = ${orgId}
        AND raw.entity_type = 'TimeActivity'
        AND raw.deleted = FALSE
    ),
    time_usage AS (
      SELECT
        org_id,
        realm_id,
        employee_ref_id,
        COUNT(*)::INT AS time_count,
        COALESCE(SUM(time_hours), 0)::FLOAT AS time_hours,
        COUNT(*) FILTER (WHERE billable_status IN ('Billable', 'HasBeenBilled'))::INT AS billable_count,
        COUNT(*) FILTER (WHERE billable_status = 'NotBillable')::INT AS non_billable_count,
        COUNT(*) FILTER (WHERE billable_status = 'Billable')::INT AS unbilled_count,
        COUNT(*) FILTER (WHERE customer_ref_id IS NULL)::INT AS missing_job,
        COUNT(*) FILTER (WHERE item_ref_id IS NULL)::INT AS missing_item,
        COUNT(DISTINCT customer_ref_id) FILTER (WHERE customer_ref_id IS NOT NULL)::INT AS customer_count,
        COUNT(DISTINCT item_ref_id) FILTER (WHERE item_ref_id IS NOT NULL)::INT AS item_count,
        COALESCE(SUM(time_hours * hourly_rate), 0)::FLOAT AS labor_amount
      FROM time_rows
      WHERE employee_ref_id IS NOT NULL
      GROUP BY org_id, realm_id, employee_ref_id
    ),
    transaction_usage AS (
      SELECT
        org_id,
        realm_id,
        employee_id,
        COUNT(*)::INT AS transaction_count,
        COALESCE(SUM(total_amount), 0)::FLOAT AS transaction_amount,
        COUNT(DISTINCT local_employee_id) FILTER (WHERE local_employee_id IS NOT NULL)::INT AS local_employee_count
      FROM qbo_transaction_index
      WHERE org_id = ${orgId}
        AND employee_id IS NOT NULL
      GROUP BY org_id, realm_id, employee_id
    )
    SELECT
      employee.*,
      COALESCE(time_usage.time_count, 0)::INT AS time_count,
      COALESCE(time_usage.time_hours, 0)::FLOAT AS time_hours,
      COALESCE(time_usage.billable_count, 0)::INT AS billable_count,
      COALESCE(time_usage.non_billable_count, 0)::INT AS non_billable_count,
      COALESCE(time_usage.unbilled_count, 0)::INT AS unbilled_count,
      COALESCE(time_usage.missing_job, 0)::INT AS missing_job,
      COALESCE(time_usage.missing_item, 0)::INT AS missing_item,
      COALESCE(time_usage.customer_count, 0)::INT AS customer_count,
      COALESCE(time_usage.item_count, 0)::INT AS item_count,
      COALESCE(time_usage.labor_amount, 0)::FLOAT AS labor_amount,
      COALESCE(transaction_usage.transaction_count, 0)::INT AS transaction_count,
      COALESCE(transaction_usage.transaction_amount, 0)::FLOAT AS transaction_amount,
      COALESCE(transaction_usage.local_employee_count, 0)::INT AS local_employee_count
    FROM qbo_list_entity_index employee
    LEFT JOIN time_usage
      ON time_usage.org_id = employee.org_id
      AND time_usage.realm_id = employee.realm_id
      AND time_usage.employee_ref_id = employee.qbo_id
    LEFT JOIN transaction_usage
      ON transaction_usage.org_id = employee.org_id
      AND transaction_usage.realm_id = employee.realm_id
      AND transaction_usage.employee_id = employee.qbo_id
    WHERE employee.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND employee.realm_id = ${activeRealmId}
      AND employee.entity_type = 'Employee'
      AND (${inactive}::BOOLEAN OR employee.active = TRUE)
      AND (${normalizedCursor}::BIGINT IS NULL OR employee.id < ${normalizedCursor}::BIGINT)
      AND (
        ${normalizedSearch} = ''
        OR employee.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR employee.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR employee.name ILIKE '%' || ${normalizedSearch} || '%'
        OR employee.email ILIKE '%' || ${normalizedSearch} || '%'
        OR employee.phone ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedEmployeeFilter} = ''
        OR (${normalizedEmployeeFilter} = 'has_time' AND COALESCE(time_usage.time_count, 0) > 0)
        OR (${normalizedEmployeeFilter} = 'no_time' AND COALESCE(time_usage.time_count, 0) = 0)
        OR (${normalizedEmployeeFilter} = 'missing_mapping' AND COALESCE(transaction_usage.local_employee_count, 0) = 0)
        OR (${normalizedEmployeeFilter} = 'missing_job_time' AND COALESCE(time_usage.missing_job, 0) > 0)
        OR (${normalizedEmployeeFilter} = 'missing_item_time' AND COALESCE(time_usage.missing_item, 0) > 0)
        OR (${normalizedEmployeeFilter} = 'billable' AND COALESCE(time_usage.billable_count, 0) > 0)
        OR (${normalizedEmployeeFilter} = 'unbilled' AND COALESCE(time_usage.unbilled_count, 0) > 0)
        OR (${normalizedEmployeeFilter} = 'inactive' AND employee.active = FALSE)
      )
    ORDER BY employee.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapEmployeeLaborInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.active) memo.active += 1;
    if (!item.active) memo.inactive += 1;
    if (item.time.count) memo.withTime += 1;
    if (!item.time.count) memo.noTime += 1;
    if (item.controls.missingInternalMapping) memo.missingMappings += 1;
    if (item.time.missingJob) memo.missingJobTime += 1;
    if (item.time.missingItem) memo.missingItemTime += 1;
    if (item.time.unbilled) memo.unbilled += 1;
    memo.timeCount += item.time.count;
    memo.hours += item.time.hours;
    memo.billable += item.time.billable;
    memo.nonBillable += item.time.nonBillable;
    memo.laborAmount += item.time.laborAmount;
    memo.transactionAmount += item.transactions.totalAmount;
    return memo;
  }, {
    total: 0,
    active: 0,
    inactive: 0,
    withTime: 0,
    noTime: 0,
    missingMappings: 0,
    missingJobTime: 0,
    missingItemTime: 0,
    unbilled: 0,
    timeCount: 0,
    hours: 0,
    billable: 0,
    nonBillable: 0,
    laborAmount: 0,
    transactionAmount: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      employeeFilter: normalizedEmployeeFilter,
      includeInactive: inactive,
    },
  };
}

export async function listQboTimeLaborInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  timeFilter = "",
  includeDeleted = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.min(Math.max(Number(limit) || 75, 1), 150);
  const normalizedCursor = cursor ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim();
  const normalizedTimeFilter = new Set([
    "",
    "billable",
    "billed",
    "non_billable",
    "unbilled",
    "missing_employee",
    "missing_job",
    "missing_item",
    "vendor_time",
    "deleted",
  ]).has(String(timeFilter || "")) ? String(timeFilter || "") : "";
  const deleted = Boolean(includeDeleted);

  const rows = await sql`
    WITH time_rows AS (
      SELECT
        raw.*,
        raw.payload_json->'EmployeeRef'->>'value' AS employee_ref_id,
        raw.payload_json->'VendorRef'->>'value' AS vendor_ref_id,
        raw.payload_json->'CustomerRef'->>'value' AS customer_ref_id,
        raw.payload_json->'ItemRef'->>'value' AS item_ref_id,
        raw.payload_json->'ClassRef'->>'value' AS class_ref_id,
        raw.payload_json->'DepartmentRef'->>'value' AS department_ref_id,
        raw.payload_json->>'BillableStatus' AS billable_status,
        (
          CASE WHEN raw.payload_json->>'Hours' ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (raw.payload_json->>'Hours')::NUMERIC ELSE 0 END
          + CASE WHEN raw.payload_json->>'Minutes' ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (raw.payload_json->>'Minutes')::NUMERIC / 60 ELSE 0 END
        ) AS time_hours,
        (
          (
            CASE WHEN raw.payload_json->>'Hours' ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (raw.payload_json->>'Hours')::NUMERIC ELSE 0 END
            + CASE WHEN raw.payload_json->>'Minutes' ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (raw.payload_json->>'Minutes')::NUMERIC / 60 ELSE 0 END
          )
          * CASE WHEN raw.payload_json->>'HourlyRate' ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (raw.payload_json->>'HourlyRate')::NUMERIC ELSE 0 END
        ) AS labor_amount
      FROM qbo_raw_entities raw
      WHERE raw.org_id = ${orgId}
        AND ${activeRealmId} <> ''
        AND raw.realm_id = ${activeRealmId}
        AND raw.entity_type = 'TimeActivity'
    )
    SELECT
      time_rows.*,
      employee.display_name AS employee_name,
      vendor.display_name AS vendor_name,
      customer.display_name AS customer_name,
      item.display_name AS item_name,
      class.display_name AS class_name,
      department.display_name AS department_name
    FROM time_rows
    LEFT JOIN qbo_list_entity_index employee
      ON employee.org_id = time_rows.org_id
      AND employee.realm_id = time_rows.realm_id
      AND employee.entity_type = 'Employee'
      AND employee.qbo_id = time_rows.employee_ref_id
    LEFT JOIN qbo_list_entity_index vendor
      ON vendor.org_id = time_rows.org_id
      AND vendor.realm_id = time_rows.realm_id
      AND vendor.entity_type = 'Vendor'
      AND vendor.qbo_id = time_rows.vendor_ref_id
    LEFT JOIN qbo_list_entity_index customer
      ON customer.org_id = time_rows.org_id
      AND customer.realm_id = time_rows.realm_id
      AND customer.entity_type = 'Customer'
      AND customer.qbo_id = time_rows.customer_ref_id
    LEFT JOIN qbo_list_entity_index item
      ON item.org_id = time_rows.org_id
      AND item.realm_id = time_rows.realm_id
      AND item.entity_type = 'Item'
      AND item.qbo_id = time_rows.item_ref_id
    LEFT JOIN qbo_list_entity_index class
      ON class.org_id = time_rows.org_id
      AND class.realm_id = time_rows.realm_id
      AND class.entity_type = 'Class'
      AND class.qbo_id = time_rows.class_ref_id
    LEFT JOIN qbo_list_entity_index department
      ON department.org_id = time_rows.org_id
      AND department.realm_id = time_rows.realm_id
      AND department.entity_type = 'Department'
      AND department.qbo_id = time_rows.department_ref_id
    WHERE (${deleted}::BOOLEAN OR time_rows.deleted = FALSE)
      AND (${normalizedCursor}::BIGINT IS NULL OR time_rows.id < ${normalizedCursor}::BIGINT)
      AND (
        ${normalizedSearch} = ''
        OR time_rows.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR time_rows.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR time_rows.payload_json->>'Description' ILIKE '%' || ${normalizedSearch} || '%'
        OR employee.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR item.display_name ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedTimeFilter} = ''
        OR (${normalizedTimeFilter} = 'billable' AND time_rows.billable_status IN ('Billable', 'HasBeenBilled'))
        OR (${normalizedTimeFilter} = 'billed' AND time_rows.billable_status = 'HasBeenBilled')
        OR (${normalizedTimeFilter} = 'non_billable' AND time_rows.billable_status = 'NotBillable')
        OR (${normalizedTimeFilter} = 'unbilled' AND time_rows.billable_status = 'Billable')
        OR (${normalizedTimeFilter} = 'missing_employee' AND time_rows.employee_ref_id IS NULL AND time_rows.vendor_ref_id IS NULL)
        OR (${normalizedTimeFilter} = 'missing_job' AND time_rows.customer_ref_id IS NULL)
        OR (${normalizedTimeFilter} = 'missing_item' AND time_rows.item_ref_id IS NULL)
        OR (${normalizedTimeFilter} = 'vendor_time' AND time_rows.vendor_ref_id IS NOT NULL)
        OR (${normalizedTimeFilter} = 'deleted' AND time_rows.deleted = TRUE)
      )
    ORDER BY time_rows.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapTimeLaborInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.deleted) memo.deleted += 1;
    if (item.employeeRefId) memo.employeeEntries += 1;
    if (item.vendorRefId) memo.vendorEntries += 1;
    if (item.billableStatus === "Billable" || item.billableStatus === "HasBeenBilled") memo.billable += 1;
    if (item.billableStatus === "HasBeenBilled") memo.billed += 1;
    if (item.billableStatus === "NotBillable") memo.nonBillable += 1;
    if (item.controls.unbilled) memo.unbilled += 1;
    if (item.controls.missingEmployee) memo.missingEmployee += 1;
    if (item.controls.missingJob) memo.missingJob += 1;
    if (item.controls.missingItem) memo.missingItem += 1;
    memo.hours += item.hours;
    memo.laborAmount += item.laborAmount;
    return memo;
  }, {
    total: 0,
    deleted: 0,
    employeeEntries: 0,
    vendorEntries: 0,
    billable: 0,
    billed: 0,
    nonBillable: 0,
    unbilled: 0,
    missingEmployee: 0,
    missingJob: 0,
    missingItem: 0,
    hours: 0,
    laborAmount: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      timeFilter: normalizedTimeFilter,
      includeDeleted: deleted,
    },
  };
}

export async function listQboBudgetInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  budgetFilter = "",
  includeDeleted = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.min(Math.max(Number(limit) || 75, 1), 150);
  const normalizedCursor = cursor ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim();
  const normalizedBudgetFilter = new Set([
    "",
    "active",
    "deleted",
    "over_budget",
    "missing_period",
    "missing_detail",
    "class_department",
    "customer_job",
  ]).has(String(budgetFilter || "")) ? String(budgetFilter || "") : "";
  const deleted = Boolean(includeDeleted);

  const rows = await sql`
    WITH budget_rows AS (
      SELECT
        raw.*,
        COALESCE(raw.payload_json->>'StartDate', raw.payload_json->>'BudgetStartDate') AS start_date,
        COALESCE(raw.payload_json->>'EndDate', raw.payload_json->>'BudgetEndDate') AS end_date,
        raw.payload_json->>'BudgetType' AS budget_type,
        raw.payload_json->>'BudgetEntryType' AS budget_entry_type
      FROM qbo_raw_entities raw
      WHERE raw.org_id = ${orgId}
        AND ${activeRealmId} <> ''
        AND raw.realm_id = ${activeRealmId}
        AND raw.entity_type = 'Budget'
    ),
    detail_usage AS (
      SELECT
        budget_rows.id,
        COUNT(detail.value)::INT AS detail_count,
        COALESCE(SUM(
          CASE WHEN detail.value->>'Amount' ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (detail.value->>'Amount')::NUMERIC ELSE 0 END
        ), 0)::FLOAT AS budget_amount,
        COUNT(DISTINCT detail.value->'AccountRef'->>'value') FILTER (WHERE detail.value->'AccountRef'->>'value' IS NOT NULL)::INT AS account_count,
        COUNT(DISTINCT detail.value->'CustomerRef'->>'value') FILTER (WHERE detail.value->'CustomerRef'->>'value' IS NOT NULL)::INT AS customer_count,
        COUNT(DISTINCT detail.value->'ClassRef'->>'value') FILTER (WHERE detail.value->'ClassRef'->>'value' IS NOT NULL)::INT AS class_count,
        COUNT(DISTINCT detail.value->'DepartmentRef'->>'value') FILTER (WHERE detail.value->'DepartmentRef'->>'value' IS NOT NULL)::INT AS department_count
      FROM budget_rows
      LEFT JOIN LATERAL jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(budget_rows.payload_json->'BudgetDetail') = 'array' THEN budget_rows.payload_json->'BudgetDetail'
          WHEN jsonb_typeof(budget_rows.payload_json->'BudgetLine') = 'array' THEN budget_rows.payload_json->'BudgetLine'
          ELSE '[]'::jsonb
        END
      ) AS detail(value) ON TRUE
      GROUP BY budget_rows.id
    ),
    latest_report AS (
      SELECT DISTINCT ON (org_id)
        org_id,
        report_name,
        created_at,
        COALESCE(
          summary_json->'metrics'->>'totalExpenses',
          summary_json->'metrics'->>'totalIncome',
          summary_json->'metrics'->>'netIncome',
          summary_json->'metrics'->>'total'
        ) AS actual_amount_text
      FROM qbo_report_snapshots
      WHERE org_id = ${orgId}
        AND realm_id = ${activeRealmId}
        AND report_name IN ('ProfitAndLoss', 'ProfitAndLossDetail')
      ORDER BY org_id, created_at DESC
    )
    SELECT
      budget_rows.*,
      COALESCE(detail_usage.detail_count, 0)::INT AS detail_count,
      COALESCE(detail_usage.budget_amount, 0)::FLOAT AS budget_amount,
      COALESCE(detail_usage.account_count, 0)::INT AS account_count,
      COALESCE(detail_usage.customer_count, 0)::INT AS customer_count,
      COALESCE(detail_usage.class_count, 0)::INT AS class_count,
      COALESCE(detail_usage.department_count, 0)::INT AS department_count,
      latest_report.report_name,
      latest_report.created_at AS report_created_at,
      CASE WHEN latest_report.actual_amount_text ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN latest_report.actual_amount_text::NUMERIC ELSE 0 END::FLOAT AS actual_amount
    FROM budget_rows
    LEFT JOIN detail_usage ON detail_usage.id = budget_rows.id
    LEFT JOIN latest_report ON latest_report.org_id = budget_rows.org_id
    WHERE (${deleted}::BOOLEAN OR budget_rows.deleted = FALSE)
      AND (${normalizedCursor}::BIGINT IS NULL OR budget_rows.id < ${normalizedCursor}::BIGINT)
      AND (
        ${normalizedSearch} = ''
        OR budget_rows.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR budget_rows.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR budget_rows.payload_json->>'Name' ILIKE '%' || ${normalizedSearch} || '%'
        OR budget_rows.payload_json->>'BudgetName' ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedBudgetFilter} = ''
        OR (${normalizedBudgetFilter} = 'active' AND budget_rows.deleted = FALSE AND COALESCE(budget_rows.active, TRUE) = TRUE)
        OR (${normalizedBudgetFilter} = 'deleted' AND budget_rows.deleted = TRUE)
        OR (${normalizedBudgetFilter} = 'over_budget' AND COALESCE(detail_usage.budget_amount, 0) > 0 AND (
          CASE WHEN latest_report.actual_amount_text ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN latest_report.actual_amount_text::NUMERIC ELSE 0 END
        ) > COALESCE(detail_usage.budget_amount, 0))
        OR (${normalizedBudgetFilter} = 'missing_period' AND (budget_rows.start_date IS NULL OR budget_rows.end_date IS NULL))
        OR (${normalizedBudgetFilter} = 'missing_detail' AND COALESCE(detail_usage.detail_count, 0) = 0)
        OR (${normalizedBudgetFilter} = 'class_department' AND (COALESCE(detail_usage.class_count, 0) > 0 OR COALESCE(detail_usage.department_count, 0) > 0))
        OR (${normalizedBudgetFilter} = 'customer_job' AND COALESCE(detail_usage.customer_count, 0) > 0)
      )
    ORDER BY budget_rows.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapBudgetInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.deleted) memo.deleted += 1;
    if (item.active !== false && !item.deleted) memo.active += 1;
    if (item.controls.overBudget) memo.overBudget += 1;
    if (!item.startDate || !item.endDate) memo.missingPeriod += 1;
    if (!item.metrics.detailCount) memo.missingDetail += 1;
    if (item.controls.hasClassOrDepartmentBudget) memo.classDepartment += 1;
    if (item.controls.hasCustomerBudget) memo.customerJob += 1;
    memo.budgetAmount += item.metrics.budgetAmount;
    memo.actualAmount += item.metrics.actualAmount;
    memo.varianceAmount += item.metrics.varianceAmount;
    return memo;
  }, {
    total: 0,
    active: 0,
    deleted: 0,
    overBudget: 0,
    missingPeriod: 0,
    missingDetail: 0,
    classDepartment: 0,
    customerJob: 0,
    budgetAmount: 0,
    actualAmount: 0,
    varianceAmount: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      budgetFilter: normalizedBudgetFilter,
      includeDeleted: deleted,
    },
  };
}

export async function listQboRecurringTemplateInsights({
  orgId = QBO_ORG_ID,
  limit = 75,
  cursor = null,
  search = "",
  recurringFilter = "",
  includeDeleted = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.min(Math.max(Number(limit) || 75, 1), 150);
  const normalizedCursor = cursor ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim();
  const normalizedRecurringFilter = new Set([
    "",
    "active",
    "inactive",
    "deleted",
    "duplicates",
    "missing_next",
    "stale",
    "missing_amount",
    "vendor",
    "customer",
    "receipt_review",
  ]).has(String(recurringFilter || "")) ? String(recurringFilter || "") : "";
  const deleted = Boolean(includeDeleted);

  const rows = await sql`
    WITH recurring_rows AS (
      SELECT
        raw.*,
        COALESCE(raw.payload_json->>'Name', raw.payload_json->>'TemplateName', raw.display_name, raw.qbo_id) AS template_name,
        COALESCE(raw.payload_json->>'TxnType', raw.payload_json->>'TransactionType', raw.payload_json->>'Type') AS txn_type,
        COALESCE(raw.payload_json->'VendorRef'->>'value', raw.payload_json->'EntityRef'->>'value') AS vendor_id,
        raw.payload_json->'CustomerRef'->>'value' AS customer_id,
        COALESCE(raw.payload_json->'AccountRef'->>'value', raw.payload_json->'DepositToAccountRef'->>'value') AS account_id,
        COALESCE(raw.payload_json->>'NextDate', raw.payload_json->'ScheduleInfo'->>'NextDate', raw.payload_json->'RecurData'->>'NextDate') AS next_date,
        COALESCE(raw.payload_json->>'PreviousDate', raw.payload_json->'ScheduleInfo'->>'PreviousDate', raw.payload_json->'RecurData'->>'PreviousDate') AS previous_date,
        raw.payload_json->>'Active' AS active_text
      FROM qbo_raw_entities raw
      WHERE raw.org_id = ${orgId}
        AND ${activeRealmId} <> ''
        AND raw.realm_id = ${activeRealmId}
        AND raw.entity_type = 'RecurringTransaction'
    ),
    line_usage AS (
      SELECT
        recurring_rows.id,
        COUNT(line.value)::INT AS line_count,
        COALESCE(SUM(
          CASE WHEN line.value->>'Amount' ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (line.value->>'Amount')::NUMERIC ELSE 0 END
        ), 0)::FLOAT AS line_amount
      FROM recurring_rows
      LEFT JOIN LATERAL jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(recurring_rows.payload_json->'Line') = 'array' THEN recurring_rows.payload_json->'Line'
          ELSE '[]'::jsonb
        END
      ) AS line(value) ON TRUE
      GROUP BY recurring_rows.id
    ),
    duplicate_usage AS (
      SELECT
        id,
        COUNT(*) OVER (
          PARTITION BY
            LOWER(COALESCE(template_name, '')),
            COALESCE(txn_type, ''),
            COALESCE(vendor_id, customer_id, account_id, ''),
            COALESCE(line_usage.line_amount, 0)
        ) AS duplicate_count
      FROM recurring_rows
      LEFT JOIN line_usage USING (id)
    )
    SELECT
      recurring_rows.*,
      COALESCE(line_usage.line_count, 0)::INT AS line_count,
      COALESCE(line_usage.line_amount, 0)::FLOAT AS template_amount,
      COALESCE(duplicate_usage.duplicate_count, 0)::INT AS duplicate_count,
      vendor.display_name AS vendor_name,
      customer.display_name AS customer_name,
      account.display_name AS account_name,
      CASE WHEN recurring_rows.txn_type IN ('Bill', 'Purchase', 'Expense') THEN TRUE ELSE FALSE END AS receipt_required
    FROM recurring_rows
    LEFT JOIN line_usage ON line_usage.id = recurring_rows.id
    LEFT JOIN duplicate_usage ON duplicate_usage.id = recurring_rows.id
    LEFT JOIN qbo_list_entity_index vendor
      ON vendor.org_id = recurring_rows.org_id
      AND vendor.realm_id = recurring_rows.realm_id
      AND vendor.entity_type = 'Vendor'
      AND vendor.qbo_id = recurring_rows.vendor_id
    LEFT JOIN qbo_list_entity_index customer
      ON customer.org_id = recurring_rows.org_id
      AND customer.realm_id = recurring_rows.realm_id
      AND customer.entity_type = 'Customer'
      AND customer.qbo_id = recurring_rows.customer_id
    LEFT JOIN qbo_list_entity_index account
      ON account.org_id = recurring_rows.org_id
      AND account.realm_id = recurring_rows.realm_id
      AND account.entity_type = 'Account'
      AND account.qbo_id = recurring_rows.account_id
    WHERE (${deleted}::BOOLEAN OR recurring_rows.deleted = FALSE)
      AND (${normalizedCursor}::BIGINT IS NULL OR recurring_rows.id < ${normalizedCursor}::BIGINT)
      AND (
        ${normalizedSearch} = ''
        OR recurring_rows.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR recurring_rows.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR recurring_rows.template_name ILIKE '%' || ${normalizedSearch} || '%'
        OR recurring_rows.txn_type ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR account.display_name ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedRecurringFilter} = ''
        OR (${normalizedRecurringFilter} = 'active' AND recurring_rows.deleted = FALSE AND COALESCE(recurring_rows.active, TRUE) = TRUE AND COALESCE(recurring_rows.active_text, 'true') <> 'false')
        OR (${normalizedRecurringFilter} = 'inactive' AND (COALESCE(recurring_rows.active, TRUE) = FALSE OR recurring_rows.active_text = 'false'))
        OR (${normalizedRecurringFilter} = 'deleted' AND recurring_rows.deleted = TRUE)
        OR (${normalizedRecurringFilter} = 'duplicates' AND COALESCE(duplicate_usage.duplicate_count, 0) > 1)
        OR (${normalizedRecurringFilter} = 'missing_next' AND recurring_rows.next_date IS NULL)
        OR (${normalizedRecurringFilter} = 'stale' AND recurring_rows.next_date ~ '^\\d{4}-\\d{2}-\\d{2}' AND LEFT(recurring_rows.next_date, 10)::DATE < CURRENT_DATE - INTERVAL '30 days')
        OR (${normalizedRecurringFilter} = 'missing_amount' AND COALESCE(line_usage.line_amount, 0) = 0)
        OR (${normalizedRecurringFilter} = 'vendor' AND recurring_rows.vendor_id IS NOT NULL)
        OR (${normalizedRecurringFilter} = 'customer' AND recurring_rows.customer_id IS NOT NULL)
        OR (${normalizedRecurringFilter} = 'receipt_review' AND recurring_rows.txn_type IN ('Bill', 'Purchase', 'Expense'))
      )
    ORDER BY recurring_rows.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapRecurringTemplateInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.active && !item.deleted) memo.active += 1;
    if (!item.active) memo.inactive += 1;
    if (item.deleted) memo.deleted += 1;
    if (item.vendorId) memo.vendorTemplates += 1;
    if (item.customerId) memo.customerTemplates += 1;
    if (item.controls.duplicateCandidate) memo.duplicates += 1;
    if (item.controls.staleTemplate) memo.stale += 1;
    if (!item.schedule.nextDate) memo.missingNext += 1;
    if (!item.metrics.amount) memo.missingAmount += 1;
    if (item.controls.receiptRequirementReview) memo.receiptReview += 1;
    memo.amount += item.metrics.amount;
    return memo;
  }, {
    total: 0,
    active: 0,
    inactive: 0,
    deleted: 0,
    vendorTemplates: 0,
    customerTemplates: 0,
    duplicates: 0,
    stale: 0,
    missingNext: 0,
    missingAmount: 0,
    receiptReview: 0,
    amount: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      recurringFilter: normalizedRecurringFilter,
      includeDeleted: deleted,
    },
  };
}

export async function listQboTrackingDimensionInsights({
  orgId = QBO_ORG_ID,
  dimensionType = "Class",
  limit = 75,
  cursor = null,
  search = "",
  dimensionFilter = "",
  includeInactive = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedDimensionType = dimensionType === "Department" ? "Department" : "Class";
  const normalizedLimit = Math.min(Math.max(Number(limit) || 75, 1), 150);
  const normalizedCursor = cursor ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim();
  const normalizedDimensionFilter = new Set([
    "",
    "used",
    "unused",
    "missing_mapping",
    "line_gaps",
    "missing_job",
    "missing_item",
    "missing_tax",
    "inactive",
  ]).has(String(dimensionFilter || "")) ? String(dimensionFilter || "") : "";
  const inactive = Boolean(includeInactive);

  const rows = await sql`
    WITH line_usage AS (
      SELECT
        ${normalizedDimensionType} AS entity_type,
        line.realm_id,
        CASE WHEN ${normalizedDimensionType} = 'Class' THEN line.class_ref_id ELSE line.department_ref_id END AS qbo_dimension_id,
        COUNT(*)::INT AS line_count,
        COUNT(DISTINCT txn.id)::INT AS transaction_count,
        COALESCE(SUM(line.amount), 0)::FLOAT AS line_amount,
        COALESCE(SUM(CASE
          WHEN txn.entity_type IN ('Invoice', 'SalesReceipt') THEN line.amount
          WHEN txn.entity_type IN ('CreditMemo', 'RefundReceipt') THEN -line.amount
          ELSE 0
        END), 0)::FLOAT AS revenue_amount,
        COALESCE(SUM(CASE
          WHEN txn.entity_type IN ('Bill', 'Purchase') THEN line.amount
          WHEN txn.entity_type = 'VendorCredit' THEN -line.amount
          ELSE 0
        END), 0)::FLOAT AS cost_amount,
        COUNT(*) FILTER (WHERE line.customer_ref_id IS NULL)::INT AS missing_customer,
        COUNT(*) FILTER (WHERE line.item_ref_id IS NULL)::INT AS missing_item,
        COUNT(*) FILTER (WHERE line.tax_code_ref_id IS NULL)::INT AS missing_tax_code
      FROM qbo_transaction_lines line
      JOIN qbo_transaction_index txn
        ON txn.org_id = line.org_id
        AND txn.realm_id = line.realm_id
        AND txn.entity_type = line.entity_type
        AND txn.qbo_id = line.qbo_id
      WHERE line.org_id = ${orgId}
        AND CASE WHEN ${normalizedDimensionType} = 'Class' THEN line.class_ref_id ELSE line.department_ref_id END IS NOT NULL
      GROUP BY line.realm_id, CASE WHEN ${normalizedDimensionType} = 'Class' THEN line.class_ref_id ELSE line.department_ref_id END
    ),
    mapping_usage AS (
      SELECT
        CASE WHEN ${normalizedDimensionType} = 'Class' THEN qbo_class_id ELSE qbo_department_id END AS qbo_dimension_id,
        COUNT(*)::INT AS local_mapping_count
      FROM usatii_job_qbo_links
      WHERE org_id = ${orgId}
        AND CASE WHEN ${normalizedDimensionType} = 'Class' THEN qbo_class_id ELSE qbo_department_id END IS NOT NULL
      GROUP BY CASE WHEN ${normalizedDimensionType} = 'Class' THEN qbo_class_id ELSE qbo_department_id END
    )
    SELECT
      dimension.id,
      dimension.realm_id,
      dimension.entity_type,
      dimension.qbo_id,
      dimension.display_name,
      dimension.name,
      dimension.fully_qualified_name,
      dimension.active,
      dimension.parent_ref_id,
      dimension.last_updated_time,
      COALESCE(line_usage.line_count, 0)::INT AS line_count,
      COALESCE(line_usage.transaction_count, 0)::INT AS transaction_count,
      COALESCE(line_usage.line_amount, 0)::FLOAT AS line_amount,
      COALESCE(line_usage.revenue_amount, 0)::FLOAT AS revenue_amount,
      COALESCE(line_usage.cost_amount, 0)::FLOAT AS cost_amount,
      COALESCE(line_usage.missing_customer, 0)::INT AS missing_customer,
      COALESCE(line_usage.missing_item, 0)::INT AS missing_item,
      COALESCE(line_usage.missing_tax_code, 0)::INT AS missing_tax_code,
      COALESCE(mapping_usage.local_mapping_count, 0)::INT AS local_mapping_count
    FROM qbo_list_entity_index dimension
    LEFT JOIN line_usage
      ON line_usage.entity_type = dimension.entity_type
      AND line_usage.realm_id = dimension.realm_id
      AND line_usage.qbo_dimension_id = dimension.qbo_id
    LEFT JOIN mapping_usage
      ON mapping_usage.qbo_dimension_id = dimension.qbo_id
    WHERE dimension.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND dimension.realm_id = ${activeRealmId}
      AND dimension.entity_type = ${normalizedDimensionType}
      AND (${inactive}::BOOLEAN OR dimension.active = TRUE)
      AND (${normalizedCursor}::BIGINT IS NULL OR dimension.id < ${normalizedCursor}::BIGINT)
      AND (
        ${normalizedSearch} = ''
        OR dimension.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR dimension.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR dimension.name ILIKE '%' || ${normalizedSearch} || '%'
        OR dimension.fully_qualified_name ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedDimensionFilter} = ''
        OR (${normalizedDimensionFilter} = 'used' AND COALESCE(line_usage.line_count, 0) > 0)
        OR (${normalizedDimensionFilter} = 'unused' AND COALESCE(line_usage.line_count, 0) = 0)
        OR (${normalizedDimensionFilter} = 'missing_mapping' AND ${normalizedDimensionType} = 'Class' AND COALESCE(mapping_usage.local_mapping_count, 0) = 0)
        OR (${normalizedDimensionFilter} = 'line_gaps' AND (
          COALESCE(line_usage.missing_customer, 0) > 0
          OR COALESCE(line_usage.missing_item, 0) > 0
          OR COALESCE(line_usage.missing_tax_code, 0) > 0
        ))
        OR (${normalizedDimensionFilter} = 'missing_job' AND COALESCE(line_usage.missing_customer, 0) > 0)
        OR (${normalizedDimensionFilter} = 'missing_item' AND COALESCE(line_usage.missing_item, 0) > 0)
        OR (${normalizedDimensionFilter} = 'missing_tax' AND COALESCE(line_usage.missing_tax_code, 0) > 0)
        OR (${normalizedDimensionFilter} = 'inactive' AND dimension.active = FALSE)
      )
    ORDER BY dimension.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapTrackingDimensionInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.active) memo.active += 1;
    if (!item.active) memo.inactive += 1;
    if (item.controls.used) memo.used += 1;
    if (!item.controls.used) memo.unused += 1;
    if (item.controls.needsCleanup) memo.cleanup += 1;
    if (item.usage.localMappingCount) memo.mapped += 1;
    memo.lineCount += item.usage.lineCount;
    memo.amount += item.usage.amount;
    memo.revenueAmount += item.usage.revenueAmount;
    memo.costAmount += item.usage.costAmount;
    memo.missingCustomer += item.usage.missingCustomer;
    memo.missingItem += item.usage.missingItem;
    memo.missingTaxCode += item.usage.missingTaxCode;
    return memo;
  }, {
    total: 0,
    active: 0,
    inactive: 0,
    used: 0,
    unused: 0,
    mapped: 0,
    cleanup: 0,
    lineCount: 0,
    amount: 0,
    revenueAmount: 0,
    costAmount: 0,
    missingCustomer: 0,
    missingItem: 0,
    missingTaxCode: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      dimensionType: normalizedDimensionType,
      dimensionFilter: normalizedDimensionFilter,
      includeInactive: inactive,
    },
  };
}

export async function listQboTaxReferenceInsights({
  orgId = QBO_ORG_ID,
  entityType = "TaxCode",
  limit = 75,
  cursor = null,
  search = "",
  taxFilter = "",
  includeInactive = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedEntityType = ["TaxCode", "TaxRate", "TaxAgency"].includes(String(entityType || "")) ? String(entityType) : "TaxCode";
  const normalizedLimit = Math.min(Math.max(Number(limit) || 75, 1), 150);
  const normalizedCursor = cursor ? String(cursor) : null;
  const normalizedSearch = String(search || "").trim();
  const normalizedTaxFilter = new Set([
    "",
    "used",
    "unused",
    "sales",
    "purchases",
    "line_gaps",
    "inactive",
  ]).has(String(taxFilter || "")) ? String(taxFilter || "") : "";
  const inactive = Boolean(includeInactive);

  const rows = await sql`
    WITH line_usage AS (
      SELECT
        line.realm_id,
        tax_code_ref_id AS qbo_tax_code_id,
        COUNT(*)::INT AS line_count,
        COUNT(DISTINCT txn.id)::INT AS transaction_count,
        COALESCE(SUM(line.amount), 0)::FLOAT AS line_amount,
        COUNT(*) FILTER (WHERE txn.entity_type IN ('Invoice', 'SalesReceipt'))::INT AS sales_line_count,
        COUNT(*) FILTER (WHERE txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'VendorCredit'))::INT AS purchase_line_count,
        COUNT(*) FILTER (WHERE line.customer_ref_id IS NULL)::INT AS missing_customer,
        COUNT(*) FILTER (WHERE line.item_ref_id IS NULL)::INT AS missing_item
      FROM qbo_transaction_lines line
      JOIN qbo_transaction_index txn
        ON txn.org_id = line.org_id
        AND txn.realm_id = line.realm_id
        AND txn.entity_type = line.entity_type
        AND txn.qbo_id = line.qbo_id
      WHERE line.org_id = ${orgId}
        AND line.tax_code_ref_id IS NOT NULL
      GROUP BY line.realm_id, tax_code_ref_id
    )
    SELECT
      tax.id,
      tax.realm_id,
      tax.entity_type,
      tax.qbo_id,
      tax.display_name,
      tax.name,
      tax.active,
      tax.entity_type_label,
      tax.entity_subtype,
      tax.taxable,
      tax.parent_ref_id,
      tax.last_updated_time,
      tax.raw_json,
      COALESCE(line_usage.line_count, 0)::INT AS line_count,
      COALESCE(line_usage.transaction_count, 0)::INT AS transaction_count,
      COALESCE(line_usage.line_amount, 0)::FLOAT AS line_amount,
      COALESCE(line_usage.sales_line_count, 0)::INT AS sales_line_count,
      COALESCE(line_usage.purchase_line_count, 0)::INT AS purchase_line_count,
      COALESCE(line_usage.missing_customer, 0)::INT AS missing_customer,
      COALESCE(line_usage.missing_item, 0)::INT AS missing_item
    FROM qbo_list_entity_index tax
    LEFT JOIN line_usage
      ON tax.entity_type = 'TaxCode'
      AND line_usage.realm_id = tax.realm_id
      AND line_usage.qbo_tax_code_id = tax.qbo_id
    WHERE tax.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND tax.realm_id = ${activeRealmId}
      AND tax.entity_type = ${normalizedEntityType}
      AND (${inactive}::BOOLEAN OR tax.active = TRUE)
      AND (${normalizedCursor}::BIGINT IS NULL OR tax.id < ${normalizedCursor}::BIGINT)
      AND (
        ${normalizedSearch} = ''
        OR tax.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR tax.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR tax.name ILIKE '%' || ${normalizedSearch} || '%'
        OR tax.entity_type_label ILIKE '%' || ${normalizedSearch} || '%'
      )
      AND (
        ${normalizedTaxFilter} = ''
        OR (${normalizedTaxFilter} = 'used' AND COALESCE(line_usage.line_count, 0) > 0)
        OR (${normalizedTaxFilter} = 'unused' AND COALESCE(line_usage.line_count, 0) = 0)
        OR (${normalizedTaxFilter} = 'sales' AND COALESCE(line_usage.sales_line_count, 0) > 0)
        OR (${normalizedTaxFilter} = 'purchases' AND COALESCE(line_usage.purchase_line_count, 0) > 0)
        OR (${normalizedTaxFilter} = 'line_gaps' AND (COALESCE(line_usage.missing_customer, 0) > 0 OR COALESCE(line_usage.missing_item, 0) > 0))
        OR (${normalizedTaxFilter} = 'inactive' AND tax.active = FALSE)
      )
    ORDER BY tax.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const items = rows.slice(0, normalizedLimit).map(mapTaxReferenceInsight);
  const hasNextPage = rows.length > normalizedLimit;
  const summary = items.reduce((memo, item) => {
    memo.total += 1;
    if (item.active) memo.active += 1;
    if (!item.active) memo.inactive += 1;
    if (item.controls.used) memo.used += 1;
    if (!item.controls.used) memo.unused += 1;
    memo.lineCount += item.usage.lineCount;
    memo.salesLineCount += item.usage.salesLineCount;
    memo.purchaseLineCount += item.usage.purchaseLineCount;
    memo.amount += item.usage.amount;
    memo.lineGaps += item.usage.missingCustomer || item.usage.missingItem ? 1 : 0;
    return memo;
  }, {
    total: 0,
    active: 0,
    inactive: 0,
    used: 0,
    unused: 0,
    lineCount: 0,
    salesLineCount: 0,
    purchaseLineCount: 0,
    amount: 0,
    lineGaps: 0,
  });

  return {
    items,
    summary,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      search: normalizedSearch,
      entityType: normalizedEntityType,
      taxFilter: normalizedTaxFilter,
      includeInactive: inactive,
    },
  };
}

export async function listAccountingReferenceRows({view,search="",cursor=null,itemType="",category=""}) {
  const entityType = { contractors:"Vendor", forms1099:"Vendor", taxCategories:"Item" }[view];
  if (!entityType) throw Error("Unsupported accounting register.");
  await ensureQboSchema();
  const sql=getSqlClient(), realm=await getConnectedQboRealmId(QBO_ORG_ID);
  const after=/^\d+$/.test(String(cursor)) ? cursor : null;
  const rows=await sql`
    WITH filtered AS (SELECT id, qbo_id AS "qboId", display_name AS "displayName", entity_type AS "entityType",
      payload_json->>'CompanyName' AS company, payload_json->>'Type' AS type,
      coalesce(payload_json->'TaxClassificationRef'->>'name', payload_json->'TaxClassificationRef'->>'value') AS category,
      payload_json->>'Taxable' AS taxable, active
    FROM qbo_raw_entities WHERE org_id=${QBO_ORG_ID} AND realm_id=${realm}
      AND entity_type=${entityType} AND NOT deleted AND active IS DISTINCT FROM false
      AND (${entityType}<>'Item' OR payload_json->>'Type' IS DISTINCT FROM 'Category')
      AND (${entityType}='Item' OR payload_json->>'Vendor1099'='true')
      AND (${itemType}='' OR payload_json->>'Type'=${itemType})
      AND (${category}='' OR coalesce(payload_json->'TaxClassificationRef'->>'name',payload_json->'TaxClassificationRef'->>'value')=${category})
      AND display_name ILIKE '%'||${String(search).slice(0,120)}||'%'
    )
    SELECT filtered.*, (SELECT count(*)::int FROM filtered) AS total FROM filtered
    WHERE (${after}::bigint IS NULL OR (lower("displayName"),id) > (
        SELECT lower(previous.display_name),previous.id FROM qbo_raw_entities previous
        WHERE previous.id=${after}::bigint AND previous.realm_id=${realm} AND previous.org_id=${QBO_ORG_ID}
      ))
    ORDER BY lower("displayName"),id LIMIT 11`;
  const categories = view === "taxCategories" ? await sql`
    SELECT DISTINCT coalesce(payload_json->'TaxClassificationRef'->>'name',payload_json->'TaxClassificationRef'->>'value') AS name
    FROM qbo_raw_entities WHERE org_id=${QBO_ORG_ID} AND realm_id=${realm} AND entity_type='Item'
      AND NOT deleted AND active IS DISTINCT FROM false AND payload_json ? 'TaxClassificationRef'
    ORDER BY name` : [];
  return {total:rows[0]?.total || 0,categories:categories.map(row=>row.name).filter(Boolean),items:rows.slice(0,10),nextCursor:rows.length>10 ? String(rows[9].id) : null};
}

export async function listQboRawEntities({
  orgId = QBO_ORG_ID,
  entityType = "Budget",
  limit = 50,
  cursor = null,
  search = "",
  includeDeleted = false,
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.max(1, Math.min(50, Number(limit) || 25));
  const normalizedCursor = /^\d+$/.test(String(cursor || "")) ? String(cursor) : null;
  const normalizedEntityType = QBO_CORE_ENTITY_TYPES.includes(String(entityType || "").trim())
    ? String(entityType).trim()
    : "Budget";
  const normalizedSearch = String(search || "").trim().slice(0, 120);

  const rows = await sql`
    SELECT
      id, realm_id, entity_type, qbo_id, sync_token, display_name, txn_date,
      doc_number, total_amount, balance, active, status, deleted, sparse, source,
      create_time, last_updated_time, first_seen_at, last_seen_at, last_synced_at,
      CASE WHEN entity_type = 'Attachable' THEN payload_json->>'FileName' END AS file_name,
      CASE WHEN entity_type = 'Attachable' THEN payload_json->>'ContentType' END AS content_type,
      CASE WHEN entity_type = 'Attachable' THEN payload_json->'AttachableRef' END AS attachment_refs
    FROM qbo_raw_entities
    WHERE org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND realm_id = ${activeRealmId}
      AND entity_type = ${normalizedEntityType}
      AND (${normalizedCursor}::BIGINT IS NULL OR id < ${normalizedCursor}::BIGINT)
      AND (${Boolean(includeDeleted)} OR deleted = FALSE)
      AND (
        ${normalizedSearch} = ''
        OR qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR doc_number ILIKE '%' || ${normalizedSearch} || '%'
        OR (entity_type = 'Attachable' AND payload_json->>'FileName' ILIKE '%' || ${normalizedSearch} || '%')
        OR status ILIKE '%' || ${normalizedSearch} || '%'
      )
    ORDER BY id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const hasNextPage = rows.length > normalizedLimit;
  const items = rows.slice(0, normalizedLimit).map(row => row.entity_type === "Attachable" ? {
    ...mapRawEntity(row),
    displayName: row.file_name || row.display_name || row.qbo_id,
    contentType: row.content_type,
    references: normalizeQboAttachableReferences({ AttachableRef: row.attachment_refs }),
  } : mapRawEntity(row));
  return {
    items,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      entityType: normalizedEntityType,
      search: normalizedSearch,
      includeDeleted: Boolean(includeDeleted),
    },
  };
}

export async function listQboReceiptEvidence({
  orgId = QBO_ORG_ID,
  limit = 50,
  cursor = null,
  status = "",
  search = "",
} = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const activeRealmId = await getConnectedQboRealmId(orgId);
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  const normalizedCursor = /^\d+$/.test(String(cursor || "")) ? String(cursor) : null;
  const normalizedStatus = String(status || "").trim().slice(0, 64);
  const normalizedSearch = String(search || "").trim().slice(0, 120);

  const rows = await sql`
    SELECT
      receipt.*,
      txn.doc_number,
      txn.txn_date,
      txn.total_amount,
      vendor.display_name AS vendor_name,
      customer.display_name AS customer_name
    FROM qbo_receipt_evidence receipt
    LEFT JOIN qbo_transaction_index txn
      ON txn.org_id = receipt.org_id
      AND txn.id = receipt.transaction_index_id
    LEFT JOIN qbo_list_entity_index vendor
      ON vendor.org_id = txn.org_id
      AND vendor.realm_id = txn.realm_id
      AND vendor.entity_type = 'Vendor'
      AND vendor.qbo_id = txn.vendor_id
    LEFT JOIN qbo_list_entity_index customer
      ON customer.org_id = txn.org_id
      AND customer.realm_id = txn.realm_id
      AND customer.entity_type = 'Customer'
      AND customer.qbo_id = txn.customer_id
    WHERE receipt.org_id = ${orgId}
      AND ${activeRealmId} <> ''
      AND receipt.realm_id = ${activeRealmId}
      AND (${normalizedCursor}::BIGINT IS NULL OR receipt.id < ${normalizedCursor}::BIGINT)
      AND (${normalizedStatus} = '' OR receipt.upload_to_quickbooks_status = ${normalizedStatus})
      AND (
        ${normalizedSearch} = ''
        OR receipt.file_name ILIKE '%' || ${normalizedSearch} || '%'
        OR receipt.qbo_id ILIKE '%' || ${normalizedSearch} || '%'
        OR txn.doc_number ILIKE '%' || ${normalizedSearch} || '%'
        OR vendor.display_name ILIKE '%' || ${normalizedSearch} || '%'
        OR customer.display_name ILIKE '%' || ${normalizedSearch} || '%'
      )
    ORDER BY receipt.id DESC
    LIMIT ${normalizedLimit + 1}
  `;

  const hasNextPage = rows.length > normalizedLimit;
  const items = rows.slice(0, normalizedLimit).map(mapReceiptEvidence);
  return {
    items,
    pageInfo: {
      hasNextPage,
      nextCursor: hasNextPage ? String(rows[normalizedLimit - 1].id) : null,
      limit: normalizedLimit,
    },
    filters: {
      status: normalizedStatus,
      search: normalizedSearch,
    },
  };
}

async function buildQboDashboardSnapshot({ orgId = QBO_ORG_ID } = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const connection = await getLatestQboConnection({ orgId });
  const activeRealmId = connection?.status === "connected" && !connection?.disconnectedAt
    ? connection.realmId
    : "";
  const [rawCounts, listCounts, companyConfigRows, txnRows, workflowRows, dailySummaryRows, lineCoverageRows, suspiciousSignalRows, missingDataRows, receiptEvidenceRows, lastHandoffRows, vendorRows, customerRows, attentionRows, reportSnapshots, approvalCounts, recentSyncRuns, recentTransactions, pendingApprovals, webhookRows, auditRows, closePeriodRows, closeImpactRows, exceptionRuleRows, exceptionRuleSummaryRows, exceptionMatchRows, exceptionReviewSummaryRows] =
    await Promise.all([
      sql`
        SELECT entity_type, COUNT(*)::INT AS count
        FROM qbo_raw_entities
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
        GROUP BY entity_type
        ORDER BY entity_type ASC
      `,
      sql`
        SELECT entity_type, COUNT(*)::INT AS count
        FROM qbo_list_entity_index
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
        GROUP BY entity_type
        ORDER BY entity_type ASC
      `,
      sql`
        SELECT DISTINCT ON (entity_type) *
        FROM qbo_raw_entities
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId} AND entity_type IN ('CompanyInfo', 'Preferences')
        ORDER BY entity_type, COALESCE(last_updated_time, last_synced_at) DESC
      `,
      sql`
        SELECT
          COUNT(*)::INT AS total_transactions,
          COALESCE(SUM(total_amount), 0)::FLOAT AS total_amount,
          COUNT(*) FILTER (WHERE receipt_status IN ('missing', 'required'))::INT AS missing_receipts,
          COUNT(*) FILTER (WHERE missing_data_status IN ('missing', 'needs_review'))::INT AS missing_data,
          COUNT(*) FILTER (WHERE suspicious_status IN ('flagged', 'needs_review'))::INT AS suspicious,
          COUNT(*) FILTER (WHERE approval_status IN ('pending', 'required'))::INT AS pending_writeback
        FROM qbo_transaction_index
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
      `,
      sql`
        SELECT
          COUNT(*) FILTER (WHERE entity_type IN ('Bill', 'Purchase', 'PurchaseOrder') AND receipt_status = 'missing')::INT AS missing_receipts,
          COUNT(*) FILTER (WHERE missing_data_status IN ('missing', 'needs_review'))::INT AS missing_data,
          COUNT(*) FILTER (WHERE suspicious_status IN ('flagged', 'needs_review'))::INT AS suspicious,
          COUNT(*) FILTER (WHERE local_project_id IS NULL AND entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate'))::INT AS unassigned_jobs,
          COUNT(*) FILTER (WHERE entity_type = 'Bill' AND paid_status = 'open')::INT AS open_bills,
          COUNT(*) FILTER (WHERE entity_type = 'Invoice' AND paid_status = 'open')::INT AS open_invoices,
          COALESCE(SUM(CASE
            WHEN entity_type IN ('Invoice', 'SalesReceipt') THEN total_amount
            WHEN entity_type IN ('CreditMemo', 'RefundReceipt') THEN -total_amount
            ELSE 0
          END), 0)::FLOAT AS invoice_total,
          COALESCE(SUM(CASE
            WHEN entity_type IN ('Bill', 'Purchase') THEN total_amount
            WHEN entity_type = 'VendorCredit' THEN -total_amount
            ELSE 0
          END), 0)::FLOAT AS cost_total
        FROM qbo_transaction_index
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
      `,
      sql`
        SELECT
          COUNT(*) FILTER (WHERE txn_date = CURRENT_DATE)::INT AS transactions_today,
          COUNT(*) FILTER (WHERE DATE(created_at) = CURRENT_DATE)::INT AS imported_today,
          COUNT(*) FILTER (WHERE DATE(last_updated_time) = CURRENT_DATE)::INT AS updated_today,
          COUNT(*) FILTER (WHERE entity_type = 'Bill' AND txn_date = CURRENT_DATE)::INT AS bills_today,
          COUNT(*) FILTER (WHERE entity_type = 'Invoice' AND txn_date = CURRENT_DATE)::INT AS invoices_today,
          COUNT(*) FILTER (WHERE entity_type IN ('Payment', 'SalesReceipt', 'Deposit') AND txn_date = CURRENT_DATE)::INT AS money_in_count,
          COALESCE(SUM(total_amount) FILTER (WHERE entity_type IN ('Payment', 'SalesReceipt', 'Deposit') AND txn_date = CURRENT_DATE), 0)::FLOAT AS money_in_amount,
          COUNT(*) FILTER (WHERE entity_type IN ('BillPayment', 'Purchase', 'RefundReceipt') AND txn_date = CURRENT_DATE)::INT AS money_out_count,
          COALESCE(SUM(total_amount) FILTER (WHERE entity_type IN ('BillPayment', 'Purchase', 'RefundReceipt') AND txn_date = CURRENT_DATE), 0)::FLOAT AS money_out_amount,
          COUNT(*) FILTER (WHERE receipt_status IN ('missing', 'required') AND txn_date = CURRENT_DATE)::INT AS missing_receipts_today,
          COUNT(*) FILTER (WHERE missing_data_status IN ('missing', 'needs_review') AND txn_date = CURRENT_DATE)::INT AS missing_data_today,
          COUNT(*) FILTER (WHERE suspicious_status IN ('flagged', 'needs_review') AND txn_date = CURRENT_DATE)::INT AS suspicious_today,
          COUNT(*) FILTER (WHERE local_project_id IS NULL AND entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate') AND txn_date = CURRENT_DATE)::INT AS unassigned_jobs_today
        FROM qbo_transaction_index
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
      `,
      sql`
        SELECT
          COUNT(*)::INT AS line_count,
          COALESCE(SUM(amount), 0)::FLOAT AS line_amount,
          COUNT(*) FILTER (WHERE account_ref_id IS NULL)::INT AS missing_account,
          COUNT(*) FILTER (WHERE item_ref_id IS NULL)::INT AS missing_item,
          COUNT(*) FILTER (WHERE customer_ref_id IS NULL)::INT AS missing_customer,
          COUNT(*) FILTER (WHERE class_ref_id IS NULL)::INT AS missing_class,
          COUNT(*) FILTER (WHERE department_ref_id IS NULL)::INT AS missing_department,
          COUNT(*) FILTER (WHERE tax_code_ref_id IS NULL)::INT AS missing_tax_code,
          COUNT(*) FILTER (WHERE billable_status IS NULL)::INT AS missing_billable_status
        FROM qbo_transaction_lines
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
      `,
      sql`
        SELECT
          COUNT(*) FILTER (WHERE txn.suspicious_status IN ('flagged', 'needs_review'))::INT AS flagged_count,
          COUNT(*) FILTER (WHERE txn.receipt_status IN ('missing', 'required'))::INT AS receipt_risk_count,
          COUNT(*) FILTER (WHERE txn.local_project_id IS NULL AND txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate'))::INT AS unassigned_risk_count,
          COUNT(*) FILTER (WHERE txn.total_amount >= 1000)::INT AS high_amount_count,
          COUNT(*) FILTER (WHERE txn.total_amount >= 100 AND MOD(ABS(txn.total_amount), 100) = 0)::INT AS round_amount_count,
          COUNT(*) FILTER (WHERE EXTRACT(DOW FROM txn.txn_date) IN (0, 6))::INT AS weekend_count,
          COUNT(*) FILTER (WHERE txn.entity_type = 'JournalEntry' AND ABS(COALESCE(txn.total_amount, 0)) >= 1000)::INT AS journal_entry_review_count,
          COUNT(*) FILTER (WHERE duplicates.duplicate_count > 1)::INT AS duplicate_candidate_count
        FROM qbo_transaction_index txn
        LEFT JOIN (
          SELECT
            org_id,
            realm_id,
            COALESCE(vendor_id, customer_id, account_id, '') AS party_key,
            txn_date,
            total_amount,
            COUNT(*)::INT AS duplicate_count
          FROM qbo_transaction_index
          WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
            AND txn_date IS NOT NULL
            AND total_amount IS NOT NULL
          GROUP BY org_id, realm_id, COALESCE(vendor_id, customer_id, account_id, ''), txn_date, total_amount
          HAVING COUNT(*) > 1
        ) duplicates
          ON duplicates.org_id = txn.org_id
          AND duplicates.realm_id = txn.realm_id
          AND duplicates.party_key = COALESCE(txn.vendor_id, txn.customer_id, txn.account_id, '')
          AND duplicates.txn_date = txn.txn_date
          AND duplicates.total_amount = txn.total_amount
        WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
      `,
      sql`
        SELECT
          COUNT(*) FILTER (WHERE entity_type IN ('Bill', 'BillPayment', 'Purchase', 'PurchaseOrder', 'VendorCredit') AND vendor_id IS NULL)::INT AS missing_vendor,
          COUNT(*) FILTER (WHERE entity_type IN ('Invoice', 'Estimate', 'SalesReceipt', 'Payment', 'CreditMemo', 'RefundReceipt') AND customer_id IS NULL)::INT AS missing_customer,
          COUNT(*) FILTER (WHERE local_project_id IS NULL AND entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate'))::INT AS unassigned_jobs,
          COUNT(*) FILTER (WHERE account_id IS NULL)::INT AS missing_account,
          COUNT(*) FILTER (WHERE payment_method_id IS NULL AND entity_type IN ('Purchase', 'Payment', 'SalesReceipt', 'RefundReceipt'))::INT AS missing_payment_method,
          COUNT(*) FILTER (WHERE COALESCE(NULLIF(private_note, ''), NULLIF(memo, '')) IS NULL)::INT AS missing_memo,
          COUNT(*) FILTER (WHERE employee_id IS NULL AND entity_type IN ('Purchase', 'BillPayment'))::INT AS missing_employee
        FROM qbo_transaction_index
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
      `,
      sql`
        SELECT
          COUNT(*)::INT AS receipt_count,
          COUNT(*) FILTER (WHERE upload_to_quickbooks_status = 'queued_for_approval')::INT AS queued_for_approval,
          COUNT(*) FILTER (WHERE upload_to_quickbooks_status = 'uploaded')::INT AS uploaded,
          COUNT(*) FILTER (WHERE upload_to_quickbooks_status = 'failed')::INT AS failed,
          MAX(uploaded_at) AS last_uploaded_at
        FROM qbo_receipt_evidence
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
      `,
      sql`
        SELECT actor_user_id, created_at, metadata_json
        FROM qbo_audit_events
        WHERE org_id = ${orgId}
          AND action = 'qbo.accountant_handoff_export'
          AND result = 'success'
        ORDER BY created_at DESC
        LIMIT 1
      `,
      sql`
        SELECT
          txn.vendor_id,
          vendor.display_name AS vendor_name,
          COUNT(*)::INT AS transaction_count,
          COALESCE(SUM(txn.total_amount), 0)::FLOAT AS total_amount,
          COUNT(*) FILTER (WHERE txn.receipt_status = 'missing')::INT AS missing_receipts,
          COUNT(*) FILTER (WHERE txn.suspicious_status IN ('flagged', 'needs_review'))::INT AS suspicious_count
        FROM qbo_transaction_index txn
        LEFT JOIN qbo_list_entity_index vendor
          ON vendor.org_id = txn.org_id
          AND vendor.realm_id = txn.realm_id
          AND vendor.entity_type = 'Vendor'
          AND vendor.qbo_id = txn.vendor_id
        WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId} AND txn.vendor_id IS NOT NULL
        GROUP BY txn.vendor_id, vendor.display_name
        ORDER BY COALESCE(SUM(txn.total_amount), 0) DESC
        LIMIT 12
      `,
      sql`
        SELECT
          txn.customer_id,
          customer.display_name AS customer_name,
          COUNT(*)::INT AS transaction_count,
          COALESCE(SUM(CASE
            WHEN txn.entity_type IN ('Invoice', 'SalesReceipt') THEN txn.total_amount
            WHEN txn.entity_type IN ('CreditMemo', 'RefundReceipt') THEN -txn.total_amount
            ELSE 0
          END), 0)::FLOAT AS revenue,
          COALESCE(SUM(CASE
            WHEN txn.entity_type IN ('Bill', 'Purchase') THEN txn.total_amount
            WHEN txn.entity_type = 'VendorCredit' THEN -txn.total_amount
            ELSE 0
          END), 0)::FLOAT AS costs,
          COUNT(*) FILTER (WHERE txn.local_project_id IS NULL)::INT AS unassigned_count
        FROM qbo_transaction_index txn
        LEFT JOIN qbo_list_entity_index customer
          ON customer.org_id = txn.org_id
          AND customer.realm_id = txn.realm_id
          AND customer.entity_type = 'Customer'
          AND customer.qbo_id = txn.customer_id
        WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId} AND txn.customer_id IS NOT NULL
        GROUP BY txn.customer_id, customer.display_name
        ORDER BY COALESCE(SUM(txn.total_amount), 0) DESC
        LIMIT 12
      `,
      sql`
        SELECT *
        FROM (
          SELECT
            10::INT AS priority,
            'overdue_bill' AS kind,
            txn.id::TEXT AS source_id,
            'Overdue bill' AS title,
            COALESCE(vendor.display_name, (
              SELECT raw.payload_json->'VendorRef'->>'name' FROM qbo_raw_entities raw
              WHERE raw.org_id = txn.org_id AND raw.realm_id = txn.realm_id
                AND raw.entity_type = txn.entity_type AND raw.qbo_id = txn.qbo_id LIMIT 1
            ), txn.vendor_id, txn.doc_number, txn.qbo_id) AS detail,
            txn.entity_type,
            txn.qbo_id,
            txn.id AS transaction_id,
            NULL::BIGINT AS approval_id,
            txn.open_balance AS amount,
            txn.due_date,
            txn.paid_status AS status,
            COALESCE(txn.last_updated_time, txn.updated_at) AS created_at
          FROM qbo_transaction_index txn
          LEFT JOIN qbo_list_entity_index vendor
            ON vendor.org_id = txn.org_id
            AND vendor.realm_id = txn.realm_id
            AND vendor.entity_type = 'Vendor'
            AND vendor.qbo_id = txn.vendor_id
          WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
            AND txn.entity_type = 'Bill'
            AND txn.paid_status = 'open'
            AND txn.due_date IS NOT NULL
            AND txn.due_date < CURRENT_DATE

          UNION ALL

          SELECT
            15::INT AS priority,
            'overdue_invoice' AS kind,
            txn.id::TEXT AS source_id,
            'Overdue invoice' AS title,
            COALESCE(customer.display_name, txn.customer_id, txn.doc_number, txn.qbo_id) AS detail,
            txn.entity_type,
            txn.qbo_id,
            txn.id AS transaction_id,
            NULL::BIGINT AS approval_id,
            txn.open_balance AS amount,
            txn.due_date,
            txn.paid_status AS status,
            COALESCE(txn.last_updated_time, txn.updated_at) AS created_at
          FROM qbo_transaction_index txn
          LEFT JOIN qbo_list_entity_index customer
            ON customer.org_id = txn.org_id
            AND customer.realm_id = txn.realm_id
            AND customer.entity_type = 'Customer'
            AND customer.qbo_id = txn.customer_id
          WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
            AND txn.entity_type = 'Invoice'
            AND txn.paid_status = 'open'
            AND txn.due_date IS NOT NULL
            AND txn.due_date < CURRENT_DATE

          UNION ALL

          SELECT
            20::INT AS priority,
            'bill_due_soon' AS kind,
            txn.id::TEXT AS source_id,
            'Bill due soon' AS title,
            COALESCE(vendor.display_name, (
              SELECT raw.payload_json->'VendorRef'->>'name' FROM qbo_raw_entities raw
              WHERE raw.org_id = txn.org_id AND raw.realm_id = txn.realm_id
                AND raw.entity_type = txn.entity_type AND raw.qbo_id = txn.qbo_id LIMIT 1
            ), txn.vendor_id, txn.doc_number, txn.qbo_id) AS detail,
            txn.entity_type,
            txn.qbo_id,
            txn.id AS transaction_id,
            NULL::BIGINT AS approval_id,
            txn.open_balance AS amount,
            txn.due_date,
            txn.paid_status AS status,
            COALESCE(txn.last_updated_time, txn.updated_at) AS created_at
          FROM qbo_transaction_index txn
          LEFT JOIN qbo_list_entity_index vendor
            ON vendor.org_id = txn.org_id
            AND vendor.realm_id = txn.realm_id
            AND vendor.entity_type = 'Vendor'
            AND vendor.qbo_id = txn.vendor_id
          WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
            AND txn.entity_type = 'Bill'
            AND txn.paid_status = 'open'
            AND txn.due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '7 days'

          UNION ALL

          SELECT
            30::INT AS priority,
            'missing_receipt' AS kind,
            txn.id::TEXT AS source_id,
            'Missing receipt' AS title,
            COALESCE(vendor.display_name, (
              SELECT raw.payload_json->'VendorRef'->>'name' FROM qbo_raw_entities raw
              WHERE raw.org_id = txn.org_id AND raw.realm_id = txn.realm_id
                AND raw.entity_type = txn.entity_type AND raw.qbo_id = txn.qbo_id LIMIT 1
            ), txn.vendor_id, txn.doc_number, txn.qbo_id) AS detail,
            txn.entity_type,
            txn.qbo_id,
            txn.id AS transaction_id,
            NULL::BIGINT AS approval_id,
            txn.total_amount AS amount,
            txn.due_date,
            txn.receipt_status AS status,
            COALESCE(txn.last_updated_time, txn.updated_at) AS created_at
          FROM qbo_transaction_index txn
          LEFT JOIN qbo_list_entity_index vendor
            ON vendor.org_id = txn.org_id
            AND vendor.realm_id = txn.realm_id
            AND vendor.entity_type = 'Vendor'
            AND vendor.qbo_id = txn.vendor_id
          WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
            AND txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'VendorCredit', 'RefundReceipt')
            AND txn.receipt_status IN ('missing', 'required')

          UNION ALL

          SELECT
            40::INT AS priority,
            'unassigned_job' AS kind,
            txn.id::TEXT AS source_id,
            'Missing job assignment' AS title,
            COALESCE(customer.display_name, vendor.display_name, txn.doc_number, txn.qbo_id) AS detail,
            txn.entity_type,
            txn.qbo_id,
            txn.id AS transaction_id,
            NULL::BIGINT AS approval_id,
            txn.total_amount AS amount,
            txn.due_date,
            COALESCE(txn.missing_data_status, 'needs_review') AS status,
            COALESCE(txn.last_updated_time, txn.updated_at) AS created_at
          FROM qbo_transaction_index txn
          LEFT JOIN qbo_list_entity_index customer
            ON customer.org_id = txn.org_id
            AND customer.realm_id = txn.realm_id
            AND customer.entity_type = 'Customer'
            AND customer.qbo_id = txn.customer_id
          LEFT JOIN qbo_list_entity_index vendor
            ON vendor.org_id = txn.org_id
            AND vendor.realm_id = txn.realm_id
            AND vendor.entity_type = 'Vendor'
            AND vendor.qbo_id = txn.vendor_id
          WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
            AND txn.entity_type IN ('Bill', 'Purchase', 'PurchaseOrder', 'Invoice', 'Estimate')
            AND txn.local_project_id IS NULL

          UNION ALL

          SELECT
            50::INT AS priority,
            'suspicious_charge' AS kind,
            txn.id::TEXT AS source_id,
            'Suspicious charge' AS title,
            COALESCE(vendor.display_name, customer.display_name, txn.doc_number, txn.qbo_id) AS detail,
            txn.entity_type,
            txn.qbo_id,
            txn.id AS transaction_id,
            NULL::BIGINT AS approval_id,
            txn.total_amount AS amount,
            txn.due_date,
            txn.suspicious_status AS status,
            COALESCE(txn.last_updated_time, txn.updated_at) AS created_at
          FROM qbo_transaction_index txn
          LEFT JOIN qbo_list_entity_index vendor
            ON vendor.org_id = txn.org_id
            AND vendor.realm_id = txn.realm_id
            AND vendor.entity_type = 'Vendor'
            AND vendor.qbo_id = txn.vendor_id
          LEFT JOIN qbo_list_entity_index customer
            ON customer.org_id = txn.org_id
            AND customer.realm_id = txn.realm_id
            AND customer.entity_type = 'Customer'
            AND customer.qbo_id = txn.customer_id
          WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
            AND txn.suspicious_status IN ('flagged', 'needs_review')

          UNION ALL

          SELECT
            22::INT AS priority,
            'open_vendor_credit' AS kind,
            txn.id::TEXT AS source_id,
            'Open vendor credit' AS title,
            COALESCE(vendor.display_name, (
              SELECT raw.payload_json->'VendorRef'->>'name' FROM qbo_raw_entities raw
              WHERE raw.org_id = txn.org_id AND raw.realm_id = txn.realm_id
                AND raw.entity_type = txn.entity_type AND raw.qbo_id = txn.qbo_id LIMIT 1
            ), txn.vendor_id, txn.doc_number, txn.qbo_id) AS detail,
            txn.entity_type,
            txn.qbo_id,
            txn.id AS transaction_id,
            NULL::BIGINT AS approval_id,
            COALESCE(NULLIF(txn.open_balance, 0), txn.total_amount) AS amount,
            txn.due_date,
            COALESCE(txn.paid_status, 'open_credit') AS status,
            COALESCE(txn.last_updated_time, txn.updated_at) AS created_at
          FROM qbo_transaction_index txn
          LEFT JOIN qbo_list_entity_index vendor
            ON vendor.org_id = txn.org_id
            AND vendor.realm_id = txn.realm_id
            AND vendor.entity_type = 'Vendor'
            AND vendor.qbo_id = txn.vendor_id
          WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
            AND txn.entity_type = 'VendorCredit'
            AND COALESCE(txn.open_balance, txn.total_amount, 0) <> 0

          UNION ALL

          SELECT
            25::INT AS priority,
            'unapplied_payment' AS kind,
            txn.id::TEXT AS source_id,
            'Unapplied payment' AS title,
            COALESCE(customer.display_name, txn.customer_id, txn.doc_number, txn.qbo_id) AS detail,
            txn.entity_type,
            txn.qbo_id,
            txn.id AS transaction_id,
            NULL::BIGINT AS approval_id,
            COALESCE(NULLIF(txn.open_balance, 0), txn.total_amount) AS amount,
            txn.due_date,
            COALESCE(txn.paid_status, 'unapplied') AS status,
            COALESCE(txn.last_updated_time, txn.updated_at) AS created_at
          FROM qbo_transaction_index txn
          LEFT JOIN qbo_list_entity_index customer
            ON customer.org_id = txn.org_id
            AND customer.realm_id = txn.realm_id
            AND customer.entity_type = 'Customer'
            AND customer.qbo_id = txn.customer_id
          WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
            AND txn.entity_type = 'Payment'
            AND COALESCE(txn.open_balance, 0) <> 0

          UNION ALL

          SELECT
            35::INT AS priority,
            'estimate_not_invoiced' AS kind,
            txn.id::TEXT AS source_id,
            'Estimate not invoiced' AS title,
            COALESCE(customer.display_name, txn.customer_id, txn.doc_number, txn.qbo_id) AS detail,
            txn.entity_type,
            txn.qbo_id,
            txn.id AS transaction_id,
            NULL::BIGINT AS approval_id,
            txn.total_amount AS amount,
            txn.due_date,
            COALESCE(txn.paid_status, txn.posting_status, 'open_estimate') AS status,
            COALESCE(txn.last_updated_time, txn.updated_at) AS created_at
          FROM qbo_transaction_index txn
          LEFT JOIN qbo_list_entity_index customer
            ON customer.org_id = txn.org_id
            AND customer.realm_id = txn.realm_id
            AND customer.entity_type = 'Customer'
            AND customer.qbo_id = txn.customer_id
          WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
            AND txn.entity_type = 'Estimate'
            AND COALESCE(txn.posting_status, txn.paid_status, '') NOT IN ('Closed', 'closed', 'Rejected', 'rejected', 'converted')
            AND NOT EXISTS (
              SELECT 1
              FROM qbo_transaction_index invoice
              WHERE invoice.org_id = txn.org_id
                AND invoice.realm_id = txn.realm_id
                AND invoice.entity_type = 'Invoice'
                AND invoice.customer_id = txn.customer_id
                AND invoice.total_amount = txn.total_amount
            )

          UNION ALL

          SELECT
            45::INT AS priority,
            'negative_margin' AS kind,
            margin.realm_id || ':' || margin.customer_id AS source_id,
            'Job/customer negative margin' AS title,
            COALESCE(customer.display_name, margin.customer_id) AS detail,
            NULL::TEXT AS entity_type,
            margin.customer_id AS qbo_id,
            NULL::BIGINT AS transaction_id,
            NULL::BIGINT AS approval_id,
            margin.margin AS amount,
            NULL::DATE AS due_date,
            'negative_margin' AS status,
            margin.last_activity_at AS created_at
          FROM (
            SELECT
              txn.realm_id,
              txn.customer_id,
              COALESCE(SUM(CASE
                WHEN txn.entity_type IN ('Invoice', 'SalesReceipt') THEN txn.total_amount
                WHEN txn.entity_type IN ('CreditMemo', 'RefundReceipt') THEN -txn.total_amount
                ELSE 0
              END), 0) -
                COALESCE(SUM(CASE
                  WHEN txn.entity_type IN ('Bill', 'Purchase') THEN txn.total_amount
                  WHEN txn.entity_type = 'VendorCredit' THEN -txn.total_amount
                  ELSE 0
                END), 0) AS margin,
              MAX(COALESCE(txn.last_updated_time, txn.updated_at)) AS last_activity_at
            FROM qbo_transaction_index txn
            WHERE txn.org_id = ${orgId} AND txn.realm_id = ${activeRealmId}
              AND txn.customer_id IS NOT NULL
              AND txn.entity_type IN ('Invoice', 'SalesReceipt', 'Bill', 'Purchase', 'VendorCredit', 'RefundReceipt')
            GROUP BY txn.realm_id, txn.customer_id
          ) margin
          LEFT JOIN qbo_list_entity_index customer
            ON customer.org_id = ${orgId}
            AND customer.realm_id = margin.realm_id
            AND customer.entity_type = 'Customer'
            AND customer.qbo_id = margin.customer_id
          WHERE margin.margin < 0

          UNION ALL

          SELECT
            CASE WHEN approval.status = 'approved' THEN 5 ELSE 60 END::INT AS priority,
            'writeback_action' AS kind,
            approval.id::TEXT AS source_id,
            CASE WHEN approval.status = 'approved' THEN 'Approved writeback ready' ELSE 'Writeback waiting for review' END AS title,
            approval.summary AS detail,
            approval.entity_type,
            approval.qbo_id,
            NULL::BIGINT AS transaction_id,
            approval.id AS approval_id,
            NULL::NUMERIC AS amount,
            NULL::DATE AS due_date,
            approval.status,
            approval.created_at
          FROM qbo_approval_actions approval
          WHERE approval.org_id = ${orgId} AND approval.realm_id = ${activeRealmId}
            AND approval.status IN ('pending', 'approved', 'executing', 'failed')
        ) attention
        ORDER BY priority ASC, due_date ASC NULLS LAST, created_at DESC NULLS LAST
        LIMIT 40
      `,
      listQboReportSnapshots({ orgId, realmId: activeRealmId, latestOnly: true }),
      sql`
        SELECT status, COUNT(*)::INT AS count
        FROM qbo_approval_actions
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
        GROUP BY status
      `,
      sql`
        SELECT *
        FROM qbo_sync_runs
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
        ORDER BY created_at DESC
        LIMIT 12
      `,
      sql`
        SELECT *
        FROM qbo_transaction_index
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
        ORDER BY COALESCE(last_updated_time, updated_at) DESC
        LIMIT 30
      `,
      sql`
        SELECT *
        FROM qbo_approval_actions
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId} AND status IN ('pending', 'approved', 'executing', 'failed')
        ORDER BY created_at DESC
        LIMIT 30
      `,
      sql`
        SELECT *
        FROM qbo_webhook_events
        WHERE org_id = ${orgId} AND realm_id = ${activeRealmId}
        ORDER BY received_at DESC
        LIMIT 10
      `,
      sql`
        SELECT *
        FROM qbo_audit_events
        WHERE org_id = ${orgId}
          AND (realm_id = ${activeRealmId} OR realm_id IS NULL)
        ORDER BY created_at DESC
        LIMIT 20
      `,
      sql`
        SELECT *
        FROM qbo_close_periods
        WHERE org_id = ${orgId}
        ORDER BY period_end DESC, created_at DESC
        LIMIT 12
      `,
      sql`
        SELECT
          (
            SELECT MAX(period_end)
            FROM qbo_close_periods
            WHERE org_id = ${orgId} AND status = 'closed'
          ) AS latest_closed_period_end,
          (
            SELECT COUNT(DISTINCT txn.id)::INT
            FROM qbo_transaction_index txn
            JOIN qbo_close_periods period
              ON period.org_id = txn.org_id
              AND period.status = 'closed'
              AND txn.txn_date BETWEEN period.period_start AND period.period_end
            WHERE txn.org_id = ${orgId}
          ) AS closed_period_transaction_count,
          (
            SELECT COUNT(DISTINCT txn.id)::INT
            FROM qbo_transaction_index txn
            JOIN qbo_close_periods period
              ON period.org_id = txn.org_id
              AND period.status = 'closed'
              AND txn.txn_date BETWEEN period.period_start AND period.period_end
            WHERE txn.org_id = ${orgId}
              AND (
                txn.receipt_status IN ('missing', 'required')
                OR txn.missing_data_status IN ('missing', 'needs_review')
                OR txn.suspicious_status IN ('flagged', 'needs_review')
                OR txn.approval_status IN ('pending', 'required')
              )
          ) AS unresolved_closed_period_transaction_count,
          (
            SELECT COUNT(DISTINCT txn.id)::INT
            FROM qbo_transaction_index txn
            WHERE txn.org_id = ${orgId}
              AND txn.txn_date < CURRENT_DATE - INTERVAL '90 days'
              AND (
                txn.receipt_status IN ('missing', 'required')
                OR txn.missing_data_status IN ('missing', 'needs_review')
                OR txn.suspicious_status IN ('flagged', 'needs_review')
                OR txn.approval_status IN ('pending', 'required')
              )
          ) AS old_unresolved_transaction_count,
          (
            SELECT COUNT(DISTINCT approval.id)::INT
            FROM qbo_approval_actions approval
            JOIN qbo_transaction_index txn
              ON txn.org_id = approval.org_id
              AND txn.realm_id = approval.realm_id
              AND txn.entity_type = approval.entity_type
              AND txn.qbo_id = approval.qbo_id
            JOIN qbo_close_periods period
              ON period.org_id = txn.org_id
              AND period.status = 'closed'
              AND txn.txn_date BETWEEN period.period_start AND period.period_end
            WHERE approval.org_id = ${orgId}
              AND approval.status IN ('pending', 'approved', 'executing')
          ) AS pending_writebacks_in_closed_periods
      `,
      sql`
        SELECT *
        FROM qbo_exception_rules
        WHERE org_id = ${orgId}
        ORDER BY enabled DESC, updated_at DESC, id DESC
        LIMIT 50
      `,
      sql`
        SELECT
          COUNT(*)::INT AS total_rules,
          COUNT(*) FILTER (WHERE enabled)::INT AS enabled_rules,
          COUNT(*) FILTER (WHERE enabled AND severity = 'critical')::INT AS critical_rules,
          COUNT(*) FILTER (WHERE enabled AND severity = 'high')::INT AS high_rules,
          COUNT(*) FILTER (WHERE enabled AND action = 'send_to_accountant')::INT AS accountant_rules,
          COUNT(*) FILTER (WHERE enabled AND action = 'approval_required')::INT AS approval_rules
        FROM qbo_exception_rules
        WHERE org_id = ${orgId}
      `,
      qboExceptionMatchQuery(sql, { orgId, realmId: activeRealmId, limit: 20, status: "open" }),
      sql`
        SELECT
          COUNT(*) FILTER (WHERE status = 'resolved')::INT AS resolved_matches,
          COUNT(*) FILTER (WHERE status = 'rejected')::INT AS rejected_matches,
          COUNT(*) FILTER (WHERE status = 'sent_to_accountant')::INT AS sent_to_accountant_matches
        FROM qbo_exception_reviews
        WHERE org_id = ${orgId}
      `,
    ]);

  const rawEntityCounts = Object.fromEntries(rawCounts.map((row) => [row.entity_type, asNumber(row.count)]));
  const listEntityCounts = Object.fromEntries(listCounts.map((row) => [row.entity_type, asNumber(row.count)]));
  const approvalStatusCounts = Object.fromEntries(approvalCounts.map((row) => [row.status, asNumber(row.count)]));
  const totals = txnRows[0] || {};
  const workflow = workflowRows[0] || {};
  const dailySummary = dailySummaryRows[0] || {};
  const lineCoverage = lineCoverageRows[0] || {};
  const suspiciousSignals = suspiciousSignalRows[0] || {};
  const missingDataSignals = missingDataRows[0] || {};
  const receiptEvidence = receiptEvidenceRows[0] || {};
  const lastHandoffExport = lastHandoffRows[0] || null;
  const closeImpact = closeImpactRows[0] || {};
  const exceptionRuleSummary = exceptionRuleSummaryRows[0] || {};
  const exceptionReviewSummary = exceptionReviewSummaryRows[0] || {};
  const companyInfoRow = companyConfigRows.find((row) => row.entity_type === "CompanyInfo");
  const preferencesRow = companyConfigRows.find((row) => row.entity_type === "Preferences");
  const companyProfile = companyProfileFromRaw(companyInfoRow);
  const booksConfiguration = booksConfigurationFromRaw(preferencesRow);
  const config = getQboOAuthConfig();
  const encryptionConfigured = isQboTokenEncryptionConfigured();
  const configWarnings = qboConfigWarnings(config, { encryptionConfigured });
  const recentWebhookEvents = webhookRows.map((row) => ({
    id: String(row.id),
    realmId: row.realm_id,
    entityType: row.entity_type,
    eventType: row.event_type,
    eventTime: row.event_time,
    signatureValid: Boolean(row.signature_valid),
    receivedAt: row.received_at,
    processingStatus: row.processing_status,
    errorMessage: row.error_message,
  }));
  const cleanupIssueCount = asNumber(workflow.missing_receipts || totals.missing_receipts) +
    asNumber(workflow.missing_data || totals.missing_data) +
    asNumber(workflow.suspicious || totals.suspicious) +
    asNumber(totals.pending_writeback) +
    asNumber(approvalStatusCounts.pending);
  const reportFreshnessCount = reportSnapshots.filter((snapshot) => snapshot.createdAt).length;
  const readinessScore = Math.max(0, Math.min(100, 100 -
    Math.min(40, asNumber(workflow.missing_receipts || totals.missing_receipts) * 4) -
    Math.min(25, asNumber(workflow.missing_data || totals.missing_data) * 3) -
    Math.min(20, asNumber(workflow.suspicious || totals.suspicious) * 5) -
    Math.min(15, (asNumber(totals.pending_writeback) + asNumber(approvalStatusCounts.pending)) * 5)
  ));
  const latestSuccessfulSync = recentSyncRuns.find((run) => run.status === "completed");
  const reportNames = new Set(reportSnapshots.map((snapshot) => snapshot.reportName));
  const attentionKinds = new Set(attentionRows.map((row) => row.kind));
  const checklistItem = ({ id, title, detail, status, count = 0, target = "overview", action = "" }) => ({
    id,
    title,
    detail,
    status,
    count: asNumber(count),
    target,
    action,
  });
  const monthCloseChecklist = [
    checklistItem({
      id: "sync_quickbooks",
      title: "Sync QuickBooks",
      detail: latestSuccessfulSync ? `Last completed ${latestSuccessfulSync.finished_at || latestSuccessfulSync.created_at}` : "Run a manual import or worker job before close.",
      status: latestSuccessfulSync ? "completed" : "pending",
      target: "connection",
      action: "sync",
    }),
    checklistItem({
      id: "cdc_fallback",
      title: "Run CDC fallback",
      detail: connection?.lastCdcRunAt ? `CDC last ran ${connection.lastCdcRunAt}` : "Run CDC when webhooks or incremental imports may have missed changes.",
      status: connection?.lastCdcRunAt ? "completed" : "pending",
      target: "connection",
      action: "cdc",
    }),
    checklistItem({
      id: "refresh_reports",
      title: "Refresh close reports",
      detail: `${reportFreshnessCount} report snapshots are available.`,
      status: ["ProfitAndLoss", "BalanceSheet", "CashFlow", "AgedReceivables", "AgedPayables"].every((name) => reportNames.has(name)) ? "completed" : "pending",
      count: reportFreshnessCount,
      target: "reports",
      action: "reports",
    }),
    checklistItem({
      id: "review_missing_receipts",
      title: "Review missing receipts",
      detail: "Purchase-side transactions need receipt evidence or waiver.",
      status: asNumber(workflow.missing_receipts || totals.missing_receipts) ? "pending" : "completed",
      count: asNumber(workflow.missing_receipts || totals.missing_receipts),
      target: "receipts",
      action: "receipts",
    }),
    checklistItem({
      id: "review_unassigned_expenses",
      title: "Review unassigned expenses",
      detail: "Job-cost transactions should be linked to local jobs before margin review.",
      status: asNumber(workflow.unassigned_jobs) ? "pending" : "completed",
      count: asNumber(workflow.unassigned_jobs),
      target: "missingData",
      action: "jobs",
    }),
    checklistItem({
      id: "review_suspicious_charges",
      title: "Review suspicious charges",
      detail: "Rule matches, duplicate candidates, high charges, weekend activity, and journal risks.",
      status: asNumber(workflow.suspicious || totals.suspicious) || exceptionMatchRows.length ? "pending" : "completed",
      count: asNumber(workflow.suspicious || totals.suspicious) + exceptionMatchRows.length,
      target: "exceptions",
      action: "exceptions",
    }),
    checklistItem({
      id: "review_open_bills",
      title: "Review open bills",
      detail: "Confirm open AP, due dates, vendor credits, and bill evidence.",
      status: asNumber(workflow.open_bills) || attentionKinds.has("bill_due_soon") || attentionKinds.has("overdue_bill") ? "pending" : "completed",
      count: asNumber(workflow.open_bills),
      target: "bills",
      action: "bills",
    }),
    checklistItem({
      id: "review_overdue_invoices",
      title: "Review overdue invoices",
      detail: "Confirm AR aging, overdue invoices, and unapplied payments.",
      status: asNumber(workflow.open_invoices) || attentionKinds.has("overdue_invoice") || attentionKinds.has("unapplied_payment") ? "pending" : "completed",
      count: asNumber(workflow.open_invoices),
      target: "invoices",
      action: "invoices",
    }),
    checklistItem({
      id: "review_vendor_credits",
      title: "Review vendor credits",
      detail: "Open vendor credits should be applied, explained, or sent to accountant.",
      status: attentionKinds.has("open_vendor_credit") ? "pending" : "completed",
      count: attentionRows.filter((row) => row.kind === "open_vendor_credit").length,
      target: "creditsRefunds",
      action: "credits",
    }),
    checklistItem({
      id: "review_journal_entries",
      title: "Review journal entries",
      detail: "Large or unusual journal entries need accountant context.",
      status: asNumber(suspiciousSignals.journal_entry_review_count) ? "pending" : "completed",
      count: asNumber(suspiciousSignals.journal_entry_review_count),
      target: "journalEntries",
      action: "journals",
    }),
    checklistItem({
      id: "review_negative_margin",
      title: "Review jobs with negative margin",
      detail: "Negative job/customer margin should be explained before packet export.",
      status: attentionKinds.has("negative_margin") ? "pending" : "completed",
      count: attentionRows.filter((row) => row.kind === "negative_margin").length,
      target: "projects",
      action: "projects",
    }),
    checklistItem({
      id: "review_writebacks",
      title: "Review writeback approvals",
      detail: "Approved or pending QuickBooks mutations should be resolved before close.",
      status: asNumber(totals.pending_writeback) + asNumber(approvalStatusCounts.pending) + asNumber(approvalStatusCounts.approved) ? "pending" : "completed",
      count: asNumber(totals.pending_writeback) + asNumber(approvalStatusCounts.pending) + asNumber(approvalStatusCounts.approved),
      target: "approvals",
      action: "approvals",
    }),
    checklistItem({
      id: "generate_accountant_packet",
      title: "Generate accountant packet",
      detail: lastHandoffExport?.created_at ? `Last exported ${lastHandoffExport.created_at}` : "Export the close packet for human review.",
      status: lastHandoffExport?.created_at ? "completed" : "pending",
      target: "handoff",
      action: "handoff",
    }),
    checklistItem({
      id: "lock_reviewed_month",
      title: "Lock reviewed month locally",
      detail: closeImpact.latest_closed_period_end ? `Closed through ${closeImpact.latest_closed_period_end}` : "Create a local lock after cleanup and accountant review.",
      status: closeImpact.latest_closed_period_end ? "completed" : "pending",
      count: asNumber(closeImpact.pending_writebacks_in_closed_periods),
      target: "handoff",
      action: "lock",
    }),
  ];
  const monthCloseCompletedCount = monthCloseChecklist.filter((item) => item.status === "completed").length;
  const featureAvailability = qboFeatureAvailability({
    books: booksConfiguration,
    rawEntityCounts,
    listEntityCounts,
    reportSnapshots,
    lineCoverage,
  });

  return {
    generatedAt: new Date().toISOString(),
    config: {
      apiVersion: "v3",
      minorVersion: QBO_MINOR_VERSION,
      environment: config.environment,
      configured: config.configured,
      webhookConfigured: config.webhookConfigured,
      encryptionConfigured,
      warnings: configWarnings,
    },
    connection,
    companyProfile,
    booksConfiguration,
    featureAvailability,
    summary: {
      rawEntityCounts,
      listEntityCounts,
      transactionEntityTypes: QBO_TRANSACTION_ENTITY_TYPES,
      totalTransactions: asNumber(totals.total_transactions),
      totalAmount: asNumber(totals.total_amount),
      missingReceipts: asNumber(workflow.missing_receipts || totals.missing_receipts),
      missingData: asNumber(workflow.missing_data || totals.missing_data),
      suspiciousTransactions: asNumber(workflow.suspicious || totals.suspicious),
      unassignedJobs: asNumber(workflow.unassigned_jobs),
      openBills: asNumber(workflow.open_bills),
      openInvoices: asNumber(workflow.open_invoices),
      invoiceTotal: asNumber(workflow.invoice_total),
      costTotal: asNumber(workflow.cost_total),
      projectedMargin: asNumber(workflow.invoice_total) - asNumber(workflow.cost_total),
      pendingWriteback: asNumber(totals.pending_writeback) + asNumber(approvalStatusCounts.pending),
      approvalStatusCounts,
    },
    dailySummary: {
      date: new Date().toISOString().slice(0, 10),
      transactionsToday: asNumber(dailySummary.transactions_today),
      importedToday: asNumber(dailySummary.imported_today),
      updatedToday: asNumber(dailySummary.updated_today),
      billsToday: asNumber(dailySummary.bills_today),
      invoicesToday: asNumber(dailySummary.invoices_today),
      moneyInCount: asNumber(dailySummary.money_in_count),
      moneyInAmount: asNumber(dailySummary.money_in_amount),
      moneyOutCount: asNumber(dailySummary.money_out_count),
      moneyOutAmount: asNumber(dailySummary.money_out_amount),
      missingReceiptsToday: asNumber(dailySummary.missing_receipts_today),
      missingDataToday: asNumber(dailySummary.missing_data_today),
      suspiciousToday: asNumber(dailySummary.suspicious_today),
      unassignedJobsToday: asNumber(dailySummary.unassigned_jobs_today),
    },
    vendorSpend: vendorRows.map((row) => ({
      vendorId: row.vendor_id,
      vendorName: row.vendor_name,
      transactionCount: asNumber(row.transaction_count),
      totalAmount: asNumber(row.total_amount),
      missingReceipts: asNumber(row.missing_receipts),
      suspiciousCount: asNumber(row.suspicious_count),
    })),
    projectMargins: customerRows.map((row) => ({
      customerId: row.customer_id,
      customerName: row.customer_name,
      transactionCount: asNumber(row.transaction_count),
      revenue: asNumber(row.revenue),
      costs: asNumber(row.costs),
      margin: asNumber(row.revenue) - asNumber(row.costs),
      unassignedCount: asNumber(row.unassigned_count),
    })),
    attentionQueue: attentionRows.map(mapAttentionItem),
    reportSnapshots,
    cashPosition: cashPositionFromReports(reportSnapshots),
    accountantPacket: {
      readinessScore,
      cleanupIssueCount,
      reportFreshnessCount,
      lastExportAt: lastHandoffExport?.created_at || null,
      lastExportedByUserId: lastHandoffExport?.actor_user_id ? String(lastHandoffExport.actor_user_id) : null,
      lastExportLimit: lastHandoffExport?.metadata_json?.limit || null,
      evidence: {
        receiptCount: asNumber(receiptEvidence.receipt_count),
        queuedForApproval: asNumber(receiptEvidence.queued_for_approval),
        uploaded: asNumber(receiptEvidence.uploaded),
        failed: asNumber(receiptEvidence.failed),
        lastUploadedAt: receiptEvidence.last_uploaded_at || null,
      },
      blockers: {
        missingReceipts: asNumber(workflow.missing_receipts || totals.missing_receipts),
        missingData: asNumber(workflow.missing_data || totals.missing_data),
        suspiciousTransactions: asNumber(workflow.suspicious || totals.suspicious),
        pendingWriteback: asNumber(totals.pending_writeback) + asNumber(approvalStatusCounts.pending),
        oldUnresolvedTransactions: asNumber(closeImpact.old_unresolved_transaction_count),
        pendingWritebacksInClosedPeriods: asNumber(closeImpact.pending_writebacks_in_closed_periods),
      },
    },
    closeControls: {
      periods: closePeriodRows.map(mapClosePeriod),
      latestClosedPeriodEnd: closeImpact.latest_closed_period_end || null,
      closedPeriodTransactionCount: asNumber(closeImpact.closed_period_transaction_count),
      unresolvedClosedPeriodTransactionCount: asNumber(closeImpact.unresolved_closed_period_transaction_count),
      oldUnresolvedTransactionCount: asNumber(closeImpact.old_unresolved_transaction_count),
      pendingWritebacksInClosedPeriods: asNumber(closeImpact.pending_writebacks_in_closed_periods),
    },
    monthClose: {
      checklist: monthCloseChecklist,
      completedCount: monthCloseCompletedCount,
      totalCount: monthCloseChecklist.length,
      openCount: monthCloseChecklist.length - monthCloseCompletedCount,
      readinessScore,
      ready: monthCloseCompletedCount === monthCloseChecklist.length,
    },
    exceptionRules: {
      rules: exceptionRuleRows.map(mapExceptionRule),
      matches: exceptionMatchRows.map(mapExceptionMatch),
      totalRules: asNumber(exceptionRuleSummary.total_rules),
      enabledRules: asNumber(exceptionRuleSummary.enabled_rules),
      criticalRules: asNumber(exceptionRuleSummary.critical_rules),
      highRules: asNumber(exceptionRuleSummary.high_rules),
      accountantRules: asNumber(exceptionRuleSummary.accountant_rules),
      approvalRules: asNumber(exceptionRuleSummary.approval_rules),
      openMatches: exceptionMatchRows.length,
      resolvedMatches: asNumber(exceptionReviewSummary.resolved_matches),
      rejectedMatches: asNumber(exceptionReviewSummary.rejected_matches),
      sentToAccountantMatches: asNumber(exceptionReviewSummary.sent_to_accountant_matches),
    },
    suspiciousSignals: {
      flaggedCount: asNumber(suspiciousSignals.flagged_count),
      receiptRiskCount: asNumber(suspiciousSignals.receipt_risk_count),
      unassignedRiskCount: asNumber(suspiciousSignals.unassigned_risk_count),
      highAmountCount: asNumber(suspiciousSignals.high_amount_count),
      roundAmountCount: asNumber(suspiciousSignals.round_amount_count),
      weekendCount: asNumber(suspiciousSignals.weekend_count),
      journalEntryReviewCount: asNumber(suspiciousSignals.journal_entry_review_count),
      duplicateCandidateCount: asNumber(suspiciousSignals.duplicate_candidate_count),
    },
    missingDataSignals: {
      missingVendor: asNumber(missingDataSignals.missing_vendor),
      missingCustomer: asNumber(missingDataSignals.missing_customer),
      unassignedJobs: asNumber(missingDataSignals.unassigned_jobs),
      missingAccount: asNumber(missingDataSignals.missing_account),
      missingPaymentMethod: asNumber(missingDataSignals.missing_payment_method),
      missingMemo: asNumber(missingDataSignals.missing_memo),
      missingEmployee: asNumber(missingDataSignals.missing_employee),
    },
    lineCoverage: {
      lineCount: asNumber(lineCoverage.line_count),
      lineAmount: asNumber(lineCoverage.line_amount),
      missingAccount: asNumber(lineCoverage.missing_account),
      missingItem: asNumber(lineCoverage.missing_item),
      missingCustomer: asNumber(lineCoverage.missing_customer),
      missingClass: asNumber(lineCoverage.missing_class),
      missingDepartment: asNumber(lineCoverage.missing_department),
      missingTaxCode: asNumber(lineCoverage.missing_tax_code),
      missingBillableStatus: asNumber(lineCoverage.missing_billable_status),
    },
    recentSyncRuns: recentSyncRuns.map(mapSyncRun),
    recentTransactions: recentTransactions.map(mapTransaction),
    pendingApprovals: pendingApprovals.map(mapApprovalAction),
    recentWebhookEvents,
    recentAuditEvents: auditRows.map(mapAuditEvent),
    syncHealthWarnings: qboSyncHealthWarnings({
      connection,
      recentSyncRuns,
      recentWebhookEvents: webhookRows,
      configWarnings,
    }),
  };
}

export async function getQboDashboardSnapshot({ orgId = QBO_ORG_ID, force = false, maxAgeMs = 15_000 } = {}) {
  const scopedOrgId = String(orgId || QBO_ORG_ID);
  const key = `${playgroundContext()?.mode || "company"}:${scopedOrgId}`;
  const cached = dashboardSnapshotCache.get(key);
  if (!force && cached && Date.now() - cached.createdAt < Math.max(0, Number(maxAgeMs) || 0)) {
    return cached.value;
  }
  const existing = dashboardSnapshotPromises.get(key);
  if (existing) return existing;

  const pending = buildQboDashboardSnapshot({ orgId: scopedOrgId });
  dashboardSnapshotPromises.set(key, pending);
  try {
    const value = await pending;
    dashboardSnapshotCache.set(key, { createdAt: Date.now(), value });
    return value;
  } finally {
    if (dashboardSnapshotPromises.get(key) === pending) {
      dashboardSnapshotPromises.delete(key);
    }
  }
}

export async function getQboApprovalQueueSnapshot({ orgId = QBO_ORG_ID, limit = 30 } = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const normalizedLimit = Math.max(1, Math.min(100, Number(limit) || 30));
  const [countRows, approvalRows] = await Promise.all([
    sql`
      SELECT status, COUNT(*)::integer AS count
      FROM qbo_approval_actions
      WHERE org_id = ${orgId}
      GROUP BY status
    `,
    sql`
      SELECT
        id, org_id, realm_id, entity_type, qbo_id, action_type, risk_level,
        summary, requested_by_user_id, reviewed_by_user_id, status,
        request_payload_json, result_payload_json, requested_at, reviewed_at,
        executed_at, created_at, updated_at
      FROM qbo_approval_actions
      WHERE org_id = ${orgId}
        AND status IN ('pending', 'approved', 'executing', 'failed')
      ORDER BY created_at DESC
      LIMIT ${normalizedLimit}
    `,
  ]);
  return {
    pendingApprovals: approvalRows.map(mapApprovalAction),
    approvalStatusCounts: Object.fromEntries(
      countRows.map((row) => [row.status, asNumber(row.count)]),
    ),
  };
}

export async function getQboConnectionStatus({ orgId = QBO_ORG_ID } = {}) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const [connection, syncRows, webhookRows] = await Promise.all([
    getLatestQboConnection({ orgId }),
    sql`
      SELECT
        id, org_id, realm_id, job_type, status, requested_by_user_id,
        entity_types, started_at, finished_at, error_message, object_count,
        metadata_json, source, created_at
      FROM qbo_sync_runs
      WHERE org_id = ${orgId}
      ORDER BY created_at DESC
      LIMIT 5
    `,
    sql`
      SELECT
        id, realm_id, entity_type, event_type, event_time, signature_valid,
        received_at, processing_status, error_message
      FROM qbo_webhook_events
      WHERE org_id = ${orgId}
      ORDER BY received_at DESC
      LIMIT 5
    `,
  ]);
  const config = getQboOAuthConfig();
  const encryptionConfigured = isQboTokenEncryptionConfigured();
  const configWarnings = qboConfigWarnings(config, { encryptionConfigured });
  const recentWebhookEvents = webhookRows.map((row) => ({
    id: String(row.id),
    realmId: row.realm_id,
    entityType: row.entity_type,
    eventType: row.event_type,
    eventTime: row.event_time,
    signatureValid: Boolean(row.signature_valid),
    receivedAt: row.received_at,
    processingStatus: row.processing_status,
    errorMessage: row.error_message,
  }));
  return {
    generatedAt: new Date().toISOString(),
    config: {
      environment: config.environment,
      configured: config.configured,
      webhookConfigured: config.webhookConfigured,
      encryptionConfigured,
      warnings: configWarnings,
    },
    connection,
    syncHealth: {
      lastSuccessfulSync: connection?.lastSuccessfulSync || null,
      lastWebhookReceivedAt: connection?.lastWebhookReceivedAt || null,
      lastCdcRunAt: connection?.lastCdcRunAt || null,
      warnings: qboSyncHealthWarnings({
        connection,
        recentSyncRuns: syncRows,
        recentWebhookEvents: webhookRows,
        configWarnings,
      }),
      recentSyncRuns: syncRows.map(mapSyncRun),
      recentWebhookEvents,
    },
  };
}

export async function getAccountingChartData({ dimension, period, entity, currency, bucket, cursor, distribution=false }) {
  await ensureQboSchema();
  const sql = getSqlClient();
  const realm = await getConnectedQboRealmId(QBO_ORG_ID);
  if (!realm) return { rows:[], connected:false };
  const days = period === "all" ? null : Number(period);
  const rows = await sql`
    WITH filtered AS (
      SELECT t.*, CASE
        WHEN ${dimension} IN ('month','week','day') THEN to_char(date_trunc(${["month","week","day"].includes(dimension) ? dimension : "day"}, t.txn_date), 'YYYY-MM-DD')
        WHEN ${dimension}='due' THEN to_char(t.due_date,'YYYY-MM-DD')
        WHEN ${dimension}='entity' THEN t.entity_type
        WHEN ${dimension}='vendor' THEN COALESCE(p.display_name, t.vendor_id, 'Unassigned')
        WHEN ${dimension}='customer' THEN COALESCE(p.display_name, t.customer_id, 'Unassigned')
        WHEN ${dimension}='project' THEN COALESCE(t.local_project_id,'Unassigned')
        WHEN ${dimension}='aging' THEN CASE WHEN t.due_date IS NULL THEN 'Unknown due date' WHEN t.due_date >= CURRENT_DATE THEN 'Current'
          WHEN CURRENT_DATE-t.due_date <= 30 THEN '1–30 days' WHEN CURRENT_DATE-t.due_date <= 60 THEN '31–60 days'
          WHEN CURRENT_DATE-t.due_date <= 90 THEN '61–90 days' ELSE '91+ days' END
        ELSE CASE WHEN abs(t.total_amount)<100 THEN 'Under 100' WHEN abs(t.total_amount)<1000 THEN '100–999'
          WHEN abs(t.total_amount)<10000 THEN '1k–9,999' WHEN abs(t.total_amount)<100000 THEN '10k–99,999' ELSE '100k+' END END AS bucket
      FROM qbo_transaction_index t LEFT JOIN qbo_list_entity_index p ON p.org_id=t.org_id AND p.realm_id=t.realm_id
        AND ((${dimension}='vendor' AND p.entity_type='Vendor' AND p.qbo_id=t.vendor_id)
          OR (${dimension}='customer' AND p.entity_type='Customer' AND p.qbo_id=t.customer_id))
      WHERE t.org_id=${QBO_ORG_ID} AND t.realm_id=${realm} AND (${entity}='' OR t.entity_type=${entity})
        AND t.currency=${currency} AND (${days}::int IS NULL OR t.txn_date BETWEEN CURRENT_DATE-(${days}::int-1) AND CURRENT_DATE)
    ), selected AS (
      SELECT * FROM filtered WHERE ${bucket}::text IS NOT NULL AND COALESCE(bucket,'Undated')=${bucket} AND (${cursor}::bigint IS NULL OR id < ${cursor}::bigint)
      ORDER BY id DESC LIMIT 51
    ), chart_rows AS (
      SELECT * FROM filtered WHERE ${bucket}::text IS NULL UNION ALL SELECT * FROM selected
    )
    SELECT COALESCE(bucket,'Undated') AS label, count(*)::int AS count,
      percentile_cont(ARRAY[0,0.25,0.5,0.75,1]) WITHIN GROUP (ORDER BY total_amount) FILTER (WHERE ${distribution}::boolean) AS quantiles,
      sum(CASE WHEN entity_type IN ('Invoice','SalesReceipt') THEN total_amount WHEN entity_type IN ('CreditMemo','RefundReceipt') THEN -total_amount ELSE 0 END)::float8 AS revenue,
      sum(CASE WHEN entity_type IN ('Bill','Purchase') THEN total_amount WHEN entity_type='VendorCredit' THEN -total_amount ELSE 0 END)::float8 AS costs,
      sum(CASE WHEN entity_type IN ('Payment','SalesReceipt') THEN total_amount ELSE 0 END)::float8 AS collections,
      sum(CASE WHEN entity_type IN ('BillPayment','Purchase','RefundReceipt') THEN total_amount ELSE 0 END)::float8 AS disbursements,
      sum(CASE WHEN entity_type='Invoice' THEN open_balance ELSE 0 END)::float8 AS receivables,
      sum(CASE WHEN entity_type='Bill' THEN open_balance ELSE 0 END)::float8 AS payables,
      sum(total_amount)::float8 AS amount, count(*) FILTER (WHERE suspicious_status IN ('flagged','needs_review'))::int AS flagged,
      count(*) FILTER (WHERE receipt_status IN ('required','missing'))::int AS missing
      , CASE WHEN ${bucket}::text IS NOT NULL THEN jsonb_agg(jsonb_build_object('id',id::text,'docNumber',COALESCE(doc_number,qbo_id),
        'entityType',entity_type,'date',txn_date,'amount',total_amount) ORDER BY id DESC) FILTER (WHERE ${bucket}::text IS NOT NULL) END AS records
    FROM chart_rows GROUP BY bucket ORDER BY bucket`;
  return { rows:rows.map(r => ({ ...r, margin:r.revenue-r.costs })), connected:true, asOf:new Date().toISOString() };
}
