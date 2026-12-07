import "server-only";
import { z } from "zod";
import { invoiceDraftSchema, invoiceTemplateSchema } from "@/lib/invoices/model";
import { adpManagementSchema } from "@/lib/adp/http";
import { timeReadRangeSchema } from "@/lib/adp/model";
import { canManageAdp } from "@/lib/adp/sync";
import { QBO_CDC_ENTITY_TYPES, QBO_CORE_ENTITY_TYPES, QBO_LIST_ENTITY_TYPES, QBO_REPORT_TYPES, QBO_SEND_ENTITY_TYPES, QBO_SIMPLIFIED_DELETE_ENTITY_TYPES, QBO_VOID_ENTITY_TYPES } from "@/lib/qbo/constants";

const id = z.string().trim().min(1).max(160);
const note = z.string().trim().max(4000);
const limit = z.number().int().min(1).max(100).default(30);
const revision = z.string().regex(/^\d{1,19}$/);
const source = { customerId: id.optional(), workflowItemId: z.uuid().optional() };
const invoiceAccess = ({ pages }) => pages.invoices?.view === true;
const payrollAccess = ({ acl }) => canManageAdp(acl);
const read = (description, args, run) => ({ page: "accounting", description, args, run });
const write = (description, args, run) => ({ ...read(description, args, run), write: true, eligible: ({ pages }) => pages.accounting?.view === true });
const invoicing = (description, args, run, write = false) => ({ page: "invoices", eligible: invoiceAccess, description, args, run, write });
const payroll = (description, args, run, write = false) => ({ page: "payroll", eligible: payrollAccess, description, args, run, write });
const adpSchema = operation => adpManagementSchema.options.find(schema => schema.shape.operation.value === operation);
const adpOperation = async (_context, args) => {
  const { runAdpManagementOperation } = await import("@/lib/adp/http");
  const result = await runAdpManagementOperation(args);
  return result instanceof Response ? { csv: await result.text() } : result;
};

const insights = {
  accounts: ["listQboAccountInsights", "accountType", "localCategory", "usageFilter", "includeInactive"],
  customers: ["listQboCustomerProjectInsights", "projectFilter", "includeInactive"],
  vendors: ["listQboVendorPayablesInsights", "vendorFilter", "includeInactive"],
  receivables: ["listQboSalesReceivablesInsights", "view", "salesFilter"],
  payables: ["listQboApOperationsInsights", "view", "apFilter"],
  cash: ["listQboCashMovementInsights", "cashFilter"],
  journal: ["listQboJournalEntryInsights", "journalFilter"],
  items: ["listQboItemServiceInsights", "itemFilter", "includeInactive"],
  employees: ["listQboEmployeeLaborInsights", "employeeFilter", "includeInactive"],
  time: ["listQboTimeLaborInsights", "timeFilter", "includeDeleted"],
  budgets: ["listQboBudgetInsights", "budgetFilter", "includeDeleted"],
  recurring: ["listQboRecurringTemplateInsights", "recurringFilter", "includeDeleted"],
  dimensions: ["listQboTrackingDimensionInsights", "dimensionType", "dimensionFilter", "includeInactive"],
  tax: ["listQboTaxReferenceInsights", "entityType", "taxFilter", "includeInactive"],
};

export const accountingOperations = {
  list_accounting_insights: read("Read a paginated Accounting dashboard view. Areas include accounts, customers, vendors, receivables, payables, cash, journal, items, employees, time, budgets, recurring, dimensions, and tax.", z.strictObject({
    area: z.enum(Object.keys(insights)), search: id.optional(), cursor: z.string().max(4096).optional(), limit,
    filters: z.record(z.string(), z.union([z.string().max(160), z.boolean()])).optional(),
  }), async (_context, { area, filters = {}, ...args }) => {
    const [method, ...allowed] = insights[area];
    for (const [key, value] of Object.entries(filters)) {
      if (!allowed.includes(key) || typeof value !== (key.startsWith("include") ? "boolean" : "string")) throw new Error("Unsupported filter for this Accounting view: " + key);
    }
    const store = await import("@/lib/qbo/store");
    return store[method]({ ...args, ...filters });
  }),
  list_accounting_report_snapshots: read("List cached QuickBooks report snapshots.", z.strictObject({ reportTypes: z.array(z.enum(QBO_REPORT_TYPES)).max(QBO_REPORT_TYPES.length).optional(), latestOnly: z.boolean().optional(), limit }), async (_context, args) => {
    const { listQboReportSnapshots } = await import("@/lib/qbo/store");
    return { reports: await listQboReportSnapshots(args) };
  }),
  list_accounting_receipts: read("List receipt evidence for QuickBooks transactions.", z.strictObject({ search: id.optional(), status: id.optional(), cursor: z.string().max(4096).optional(), limit }), async (_context, args) => {
    const { listQboReceiptEvidence } = await import("@/lib/qbo/store");
    return listQboReceiptEvidence(args);
  }),
  submit_accounting_receipt: {
    ...write("Submit a Library document as receipt evidence on a QuickBooks transaction and queue it for approval. Upload a new local file to the Library first.", z.strictObject({
      transactionId: revision, libraryFileId: revision, contentType: z.string().trim().max(160).optional(),
    }), async ({ user }, { transactionId, libraryFileId, contentType }) => {
      const { getLibraryFile } = await import("@/lib/library-store");
      const { readCustomerObject } = await import("@/lib/customer-r2");
      const { getQboTransactionDetail } = await import("@/lib/qbo/store");
      const { isSupportedQboReceiptContentType, validateQboReceiptFile, uploadQboReceiptToVercelBlob } = await import("@/lib/qbo/receipts");
      const { submitQboReceiptForApproval } = await import("@/lib/qbo/receipt-workflow");
      const file = await getLibraryFile(libraryFileId, { actor: user });
      if (!file || file.private) throw new Error("Choose a shared Library file for this Accounting receipt.");
      if (!await getQboTransactionDetail({ id: transactionId })) throw new Error("QuickBooks transaction not found.");
      const type = contentType || file.mimeType;
      if (file.sizeBytes <= 0 || file.sizeBytes > 15 * 1024 * 1024 || !isSupportedQboReceiptContentType(type)) {
        throw new Error("Choose a supported receipt file up to 15 MiB. Supply its MIME type if the upload was saved as binary.");
      }
      const receiptFile = new File([await readCustomerObject(file.storageKey)], file.name, { type });
      const valid = validateQboReceiptFile(receiptFile);
      if (!valid.ok) throw new Error(valid.message);
      const uploaded = await uploadQboReceiptToVercelBlob(receiptFile);
      const { receipt, approval } = await submitQboReceiptForApproval({ transactionId, uploaded, actorUserId: user.id });
      return { receiptId: receipt.id, approvalId: approval.id, status: approval.status, reviewUrl: "https://usatii.com/dashboard/?tab=accounting" };
    }),
    eligible: ({ pages }) => pages.accounting?.view === true && pages.library?.view === true,
  },
  list_accounting_approvals: read("List pending QuickBooks approvals and status counts.", z.strictObject({ limit }), async (_context, args) => {
    const { getQboApprovalQueueSnapshot } = await import("@/lib/qbo/store");
    return getQboApprovalQueueSnapshot(args);
  }),
  read_accounting_approval: read("Read the status and details of an exact QuickBooks approval.", z.strictObject({ approvalId: revision }), async (_context, { approvalId }) => {
    const { getQboApprovalAction } = await import("@/lib/qbo/store");
    const action = await getQboApprovalAction({ id: approvalId });
    if (!action) throw new Error("QuickBooks approval not found.");
    return { action };
  }),
  queue_quickbooks_record_change: write("Queue a QuickBooks update, delete, void, or email for human approval in Accounting. Read the exact entity first. Supply a recipient only when the user requests sending the document.", z.strictObject({
    actionType: z.enum(["update", "delete", "void", "send"]), entityType: z.enum(QBO_CORE_ENTITY_TYPES),
    qboId: id.regex(/^[A-Za-z0-9_-]+$/), proposed: z.record(z.string(), z.unknown()).optional(),
    sendTo: z.email().max(254).optional(), summary: z.string().trim().min(1).max(500),
  }), async ({ user }, { actionType, entityType, qboId, proposed, sendTo, summary }) => {
    const { getLatestQboConnection, getQboRawEntity, queueQboApprovalAction } = await import("@/lib/qbo/store");
    const { qboApprovalPeriodRisk } = await import("@/lib/qbo/approval-period");
    const supported = { delete: [...QBO_LIST_ENTITY_TYPES, ...QBO_SIMPLIFIED_DELETE_ENTITY_TYPES], void: QBO_VOID_ENTITY_TYPES, send: QBO_SEND_ENTITY_TYPES };
    if (supported[actionType] && !supported[actionType].includes(entityType)) throw new Error("QuickBooks does not support that action for this entity.");
    if (actionType === "update" && (!proposed || !Object.keys(proposed).length || JSON.stringify(proposed).length > 40_000 ||
        ["Id", "SyncToken", "sparse"].some(field => Object.hasOwn(proposed, field)))) throw new Error("Supply a nonempty QuickBooks patch without Id, SyncToken, or sparse.");
    if ((actionType === "send") !== Boolean(sendTo)) throw new Error("Supply the exact approved email recipient for send actions only.");
    const connection = await getLatestQboConnection();
    if (connection?.status !== "connected") throw new Error("QuickBooks is not connected.");
    const target = { realmId: connection.realmId, entityType, qboId };
    const raw = await getQboRawEntity(target);
    if (!raw?.payload || raw.payload.SyncToken == null) throw new Error("Refresh the QuickBooks record before queueing a change.");
    const periodRisk = await qboApprovalPeriodRisk({ ...target, actionType });
    if (periodRisk?.closedPeriod || periodRisk?.oldUnresolved) {
      return { requiresPeriodReview: true, periodRisk, reviewUrl: "https://usatii.com/dashboard/?tab=accounting" };
    }
    const action = await queueQboApprovalAction({
      ...target, actionType, summary, requestedByUserId: user.id,
      requestPayload: { syncToken: String(raw.payload.SyncToken), ...(actionType === "update" && { proposed, before: Object.fromEntries(Object.keys(proposed).map(key => [key, raw.payload[key] ?? null])) }), ...(sendTo && { sendTo }) },
    });
    return { approvalId: action.id, status: action.status, reviewUrl: "https://usatii.com/dashboard/?tab=accounting" };
  }),
  execute_approved_quickbooks_action: write("Execute a QuickBooks action already approved by an authorized reviewer. Sending an approved email requires the user's explicit request.", z.strictObject({
    approvalId: revision, sendAuthorized: z.boolean().default(false),
  }), async ({ user }, { approvalId, sendAuthorized }) => {
    const { getQboApprovalAction } = await import("@/lib/qbo/store");
    const { executeQboApprovedAction } = await import("@/lib/qbo/client");
    const { qboApprovalPeriodRisk, qboApprovalPeriodError } = await import("@/lib/qbo/approval-period");
    const action = await getQboApprovalAction({ id: approvalId });
    if (!action || action.status !== "approved") throw new Error("The QuickBooks action must be approved before execution.");
    if (["send", "email"].includes(action.actionType) && !sendAuthorized) throw new Error("Explicit authorization is required to send this email.");
    const error = qboApprovalPeriodError(action, await qboApprovalPeriodRisk(action));
    if (error) throw new Error(error);
    const result = await executeQboApprovedAction({ approvalId, actorUserId: user.id });
    return { action: result.action, qboAttachableId: result.qboAttachableId };
  }),
  reject_quickbooks_approval: write("Reject a pending QuickBooks approval without executing a provider write.", z.strictObject({
    approvalId: revision, reviewerNote: z.string().trim().max(1000).optional(),
  }), async ({ user }, { approvalId, reviewerNote }) => {
    const { decideQboApprovalAction } = await import("@/lib/qbo/store");
    const action = await decideQboApprovalAction({ id: approvalId, status: "rejected", reviewedByUserId: user.id, resultPayload: { reviewerNote, directWriteback: false } });
    if (!action) throw new Error("QuickBooks approval is no longer pending.");
    return { action };
  }),
  add_accounting_transaction_note: write("Add an internal, review, or accountant note to a mirrored transaction.", z.strictObject({
    transactionId: revision, body: note.min(1), noteType: z.enum(["review", "accountant", "internal"]).optional(),
  }), async ({ user }, args) => {
    const { addQboTransactionNote } = await import("@/lib/qbo/store");
    return { note: await addQboTransactionNote({ ...args, createdByUserId: user.id }) };
  }),
  update_accounting_transaction_review: write("Update local review flags on a mirrored transaction. This does not post a QuickBooks write.", z.strictObject({
    id: revision,
    receiptStatus: z.enum(["unknown", "not_required", "attached", "missing", "required", "waived"]).optional(),
    approvalStatus: z.enum(["none", "pending", "required", "approved", "rejected"]).optional(),
    suspiciousStatus: z.enum(["not_reviewed", "not_flagged", "needs_review", "flagged", "cleared"]).optional(),
    missingDataStatus: z.enum(["not_reviewed", "complete", "needs_review", "missing", "cleared"]).optional(),
    localProjectId: id.optional(),
  }), async ({ user }, args) => {
    const { updateQboTransactionReview } = await import("@/lib/qbo/store");
    return { transaction: await updateQboTransactionReview({ ...args, actorUserId: user.id }) };
  }),
  list_accounting_exception_rules: read("List configured QuickBooks exception rules.", z.strictObject({ limit, includeDisabled: z.boolean().optional() }), async (_context, args) => {
    const { listQboExceptionRules } = await import("@/lib/qbo/store");
    return { rules: await listQboExceptionRules(args) };
  }),
  save_accounting_exception_rule: write("Create or update a local transaction exception rule.", z.strictObject({
    id: revision.optional(), name: id, description: z.string().max(1000).optional(), entityTypes: z.array(id).max(30).default([]),
    condition: z.record(z.string(), z.unknown()).default({}), severity: z.enum(["critical", "high", "medium", "low"]).default("medium"),
    action: z.enum(["review", "require_receipt", "assign_job", "approval_required", "send_to_accountant"]).default("review"), enabled: z.boolean().default(true),
  }), async ({ user }, args) => {
    const { upsertQboExceptionRule } = await import("@/lib/qbo/store");
    return { rule: await upsertQboExceptionRule({ ...args, createdByUserId: user.id }) };
  }),
  list_accounting_exception_matches: read("List transactions matched by accounting exception rules.", z.strictObject({ status: id.optional(), limit }), async (_context, args) => {
    const { listQboExceptionMatches } = await import("@/lib/qbo/store");
    return { matches: await listQboExceptionMatches(args) };
  }),
  review_accounting_exception_match: write("Record a disposition for a transaction exception match.", z.strictObject({
    ruleId: revision, transactionId: revision, status: z.enum(["pending", "resolved", "rejected", "sent_to_accountant"]), note: z.string().max(1000).optional(),
  }), async ({ user }, args) => {
    const { updateQboExceptionMatchReview } = await import("@/lib/qbo/store");
    return { review: await updateQboExceptionMatchReview({ ...args, reviewedByUserId: user.id }) };
  }),
  list_accounting_close_periods: read("List local accounting close periods.", z.strictObject({ limit }), async (_context, args) => {
    const { listQboClosePeriods } = await import("@/lib/qbo/store");
    return { periods: await listQboClosePeriods(args) };
  }),
  save_accounting_close_period: write("Record a local close-period status and supporting report references.", z.strictObject({
    periodStart: z.iso.date(), periodEnd: z.iso.date(), status: z.enum(["open", "reviewing", "closed", "reopened"]),
    exceptionsRemaining: z.number().int().nonnegative().optional(), reportSnapshotIds: z.array(revision).max(100).default([]), notes: note.optional(),
  }).refine(value => value.periodStart <= value.periodEnd, "The start must precede the end."), async ({ user }, args) => {
    const { upsertQboClosePeriod } = await import("@/lib/qbo/store");
    return { period: await upsertQboClosePeriod({ ...args, closedByUserId: user.id }) };
  }),
  save_accounting_account_mapping: write("Map a QuickBooks account to a local category and review requirements.", z.strictObject({
    qboAccountId: id, localCategory: id.nullable().optional(), jobCostRelevant: z.boolean().optional(),
    requiresReceipt: z.boolean().optional(), requiresJobAssignment: z.boolean().optional(), suspiciousIfUncategorized: z.boolean().optional(),
  }), async ({ user }, args) => {
    const { upsertQboAccountCategoryMapping } = await import("@/lib/qbo/store");
    return { mapping: await upsertQboAccountCategoryMapping({ ...args, updatedByUserId: user.id }) };
  }),
  export_accountant_handoff: read("Generate the accountant handoff CSV for recent QuickBooks transactions.", z.strictObject({ limit }), async ({ user }, args) => {
    const { buildQboAccountantHandoffCsv, recordQboAuditEvent } = await import("@/lib/qbo/store");
    const csv = await buildQboAccountantHandoffCsv(args);
    await recordQboAuditEvent({ actorUserId: user.id, action: "qbo.accountant_handoff_export", metadata: args });
    return { csv };
  }),
  read_quickbooks_connection: read("Read QuickBooks connection and recent sync status.", z.strictObject({}), async () => {
    const { getQboConnectionStatus } = await import("@/lib/qbo/store");
    return getQboConnectionStatus();
  }),
  prepare_quickbooks_connection: {
    ...read("Get the authorized QuickBooks connection link. An administrator must sign in and grant access in Intuit.", z.strictObject({}), async () => ({
      connectUrl: "https://usatii.com/api/qbo/connect/start/",
    })),
    eligible: ({ pages }) => pages.accounting?.write === true,
  },
  refresh_quickbooks_connection: write("Refresh the existing QuickBooks connection without returning credentials.", z.strictObject({}), async ({ user }) => {
    const { refreshAuthorizedQboConnection } = await import("@/lib/qbo/client");
    const connection = await refreshAuthorizedQboConnection({ actorUserId: user.id, force: true });
    return { realmId: connection.realmId, status: connection.status };
  }),
  queue_quickbooks_report_refresh: write("Refresh cached reports for the connected QuickBooks company.", z.strictObject({
    reportTypes: z.array(z.enum(QBO_REPORT_TYPES)).min(1).max(15), startDate: z.iso.date(), endDate: z.iso.date(),
    accountingMethod: z.enum(["Accrual", "Cash"]).default("Accrual"),
  }).refine(value => value.startDate <= value.endDate, "The start must precede the end."), async ({ user }, { reportTypes, ...metadata }) => {
    const { getLatestQboConnection, createQboSyncRun, recordQboAuditEvent } = await import("@/lib/qbo/store");
    const connection = await getLatestQboConnection();
    if (connection?.status !== "connected") throw new Error("QuickBooks is not connected.");
    const run = await createQboSyncRun({ realmId: connection.realmId, jobType: "qbo.reportRefresh", status: "pending", entityTypes: [...new Set(reportTypes)],
      requestedByUserId: user.id, source: "manual", metadata: { ...metadata, queuedOnly: true } });
    await recordQboAuditEvent({ actorUserId: user.id, action: "qbo.report_refresh_queue", realmId: connection.realmId, metadata: { ...metadata, reportTypes } });
    return { run };
  }),
  queue_quickbooks_change_sync: write("Queue a QuickBooks change-data capture sync for the last 1–30 days.", z.strictObject({
    lookbackDays: z.number().int().min(1).max(30).default(1),
    entityTypes: z.array(z.enum(QBO_CDC_ENTITY_TYPES)).min(1).max(QBO_CDC_ENTITY_TYPES.length).optional(),
  }), async ({ user }, { lookbackDays, entityTypes = QBO_CDC_ENTITY_TYPES }) => {
    const { getLatestQboConnection, createQboSyncRun, recordQboAuditEvent } = await import("@/lib/qbo/store");
    const connection = await getLatestQboConnection();
    if (connection?.status !== "connected") throw new Error("QuickBooks is not connected.");
    const changedSince = new Date(Date.now() - lookbackDays * 86_400_000).toISOString();
    const run = await createQboSyncRun({ realmId: connection.realmId, jobType: "qbo.cdcSweep", status: "pending", entityTypes: [...new Set(entityTypes)],
      requestedByUserId: user.id, source: "manual", metadata: { lookbackDays, changedSince, queuedOnly: true } });
    await recordQboAuditEvent({ actorUserId: user.id, action: "qbo.cdc_queue", realmId: connection.realmId, metadata: { entityTypes, changedSince } });
    return { run };
  }),
  queue_quickbooks_sync: write("Queue a QuickBooks mirror refresh and return its sync run.", z.strictObject({
    mode: z.enum(["incremental", "initial"]).default("incremental"), entityTypes: z.array(z.enum(QBO_CORE_ENTITY_TYPES)).max(QBO_CORE_ENTITY_TYPES.length).optional(),
  }), async ({ user }, { mode, entityTypes }) => {
    const { createQboSyncRun, getLatestQboConnection, recordQboAuditEvent } = await import("@/lib/qbo/store");
    const connection = await getLatestQboConnection();
    if (connection?.status !== "connected") throw new Error("QuickBooks is not connected.");
    const types = entityTypes?.length ? [...new Set(entityTypes)] : QBO_CORE_ENTITY_TYPES;
    const run = await createQboSyncRun({ realmId: connection.realmId, jobType: mode === "initial" ? "qbo.initialImport" : "qbo.entityImport",
      status: "pending", entityTypes: types, requestedByUserId: user.id, source: "manual", metadata: { mode, queuedOnly: true } });
    await recordQboAuditEvent({ actorUserId: user.id, action: "qbo.manual_sync_queue", realmId: connection.realmId, metadata: { mode, entityTypes: types } });
    return { run };
  }),
  read_invoice_workspace: invoicing("Read invoice drafts, templates, QuickBooks references, and invoices for an accessible customer or Work Flow job.", z.strictObject(source), async ({ user, capabilities }, args) => {
    const { invoiceContext } = await import("@/lib/invoices/store");
    return invoiceContext(args, user, capabilities);
  }),
  read_invoice_draft: invoicing("Read one invoice draft and its revision.", z.strictObject({ draftId: z.uuid() }), async ({ user, capabilities }, { draftId }) => {
    const { getInvoiceDraft } = await import("@/lib/invoices/store");
    return { draft: await getInvoiceDraft(draftId, user, capabilities) };
  }),
  open_invoice_pdf: invoicing("Get the authenticated PDF link for a saved invoice draft or posted invoice.", z.strictObject({ draftId: z.uuid(), original: z.boolean().default(false) }), async ({ user, capabilities }, { draftId, original }) => {
    const { getInvoiceDraft } = await import("@/lib/invoices/store");
    const draft = await getInvoiceDraft(draftId, user, capabilities);
    return { draftId, status: draft.status, pdfUrl: "https://usatii.com/api/dashboard/accounting/invoices/" + draftId + "/pdf/" + (original && draft.status === "posted" ? "?original=1" : "") };
  }),
  save_invoice_draft: invoicing("Create or update a local invoice draft. Include its current revision when updating.", z.strictObject({
    ...source, id: z.uuid().optional(), revision: revision.optional(), definition: invoiceDraftSchema,
  }), async ({ user, capabilities }, args) => {
    const { saveInvoiceDraft } = await import("@/lib/invoices/store");
    return { draft: await saveInvoiceDraft(args, user, capabilities) };
  }, true),
  save_invoice_template: invoicing("Create or edit an invoice template. Include its current revision when updating.", z.strictObject({
    id: z.uuid().optional(), revision: revision.optional(), definition: invoiceTemplateSchema,
  }), async ({ user }, args) => {
    const { saveInvoiceTemplate } = await import("@/lib/invoices/store");
    return { template: await saveInvoiceTemplate(args, user) };
  }, true),
  reconcile_invoice_draft: invoicing("Check QuickBooks for an invoice whose submission outcome is uncertain, without creating another invoice.", z.strictObject({ draftId: z.uuid() }), async ({ user, capabilities }, { draftId }) => {
    const { reconcileInvoiceDraft } = await import("@/lib/invoices/store");
    return { draft: await reconcileInvoiceDraft(draftId, user, capabilities) };
  }, true),
  read_my_adp_time: {
    page: "time", description: "Read your imported ADP time entries over a date range.", args: timeReadRangeSchema,
    async run({ user }, range) {
      const { listImported } = await import("@/lib/adp/store");
      return { records: await listImported({ ...range, kind: "employee", personId: String(user.id) }) };
    },
  },
  read_adp_management: payroll("List ADP configuration readiness, accessible person mappings, and transfer status.", z.strictObject({}), async () => {
    const { readAdpManagement } = await import("@/lib/adp/http");
    return readAdpManagement();
  }),
  read_adp_transfer: payroll("Read the status and reconciliation result for an exact ADP transfer.", z.strictObject({ jobId: z.uuid() }), async (_context, { jobId }) => {
    const { readAdpTransfer } = await import("@/lib/adp/http");
    return readAdpTransfer(jobId);
  }),
  test_adp_connection: payroll("Check ADP authentication and timecard read access.", z.strictObject({}), context => adpOperation(context, { operation: "test_connection" })),
  read_adp_imported_time: payroll("Read imported ADP time for selected accessible mappings.", adpSchema("read_imported").omit({ operation: true }).strict(), (context, args) => adpOperation(context, { ...args, operation: "read_imported" })),
  preview_adp_export: payroll("Preview mapped time for ADP or return an audited CSV.", adpSchema("preview").omit({ operation: true }).strict(), (context, args) => adpOperation(context, { ...args, operation: "preview" })),
  save_adp_mapping: payroll("Save an active employee mapping, including its transfer schedule.", adpSchema("save_mapping").omit({ operation: true }).strict(), (context, args) => adpOperation(context, { ...args, operation: "save_mapping" }), true),
  import_adp_hours_2026: payroll("Match workers against the ADP directory and start the 2026 Timecard history import.", z.strictObject({}), context => adpOperation(context, { operation: "import_2026" }), true),
  queue_adp_import: payroll("Queue an inbound ADP time import. Use the same request ID for retries.", adpSchema("queue").omit({ operation: true, direction: true }).strict(), (context, args) => adpOperation(context, { ...args, operation: "queue", direction: "import" }), true),
  manage_adp_transfer: payroll("Cancel a queued transfer, check ADP status, or reconcile an unconfirmed export without resending it.", z.strictObject({
    jobId: z.uuid(), operation: z.enum(["cancel", "check_status", "reconcile"]),
  }), adpOperation, true),
};
