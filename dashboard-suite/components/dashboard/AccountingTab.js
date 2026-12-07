"use client";
import AccountingNextPage from "./AccountingNextPage";
import {TimecardDateRange} from "./TimecardDateRange";
import { pulse, ripplePress, SaveGlyph } from "./WorkFlowMotion";
import { subscribeLiveUpdates } from "@/lib/client/live-updates";
import { requestedView } from "@/lib/dashboard-feature-search";

import RefreshButton from "@/components/ui/RefreshButton";
import AccountingWorkspaceSidebar from "./AccountingWorkspaceSidebar";
import { booksWorkspaces } from "@/lib/qbo/books-workspaces";
import { accountingPages } from "@/lib/qbo/accounting-pages";
import { ReferenceRegister } from "./AccountingReferenceRegister";
import { SalesFunnel, AccountingReport, AdvancedRegister } from "./AccountingBookWidgets";
import { InvoiceLauncher } from "./InvoiceWorkspace";
import AccountingSearch from "./AccountingSearch";
import AccountingCanvas from "./AccountingCanvas";
import AccountingInspector, { AccountingRecordContext, AccountingRecordRow } from "./AccountingInspector";


import AccountingSyncButton from "./AccountingSyncButton";

import SiteSelect from "@/components/ui/Selector";


import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Building2,
  CheckCircle2,
  CircleDollarSign,
  ChevronDown,
  Clock as ClockIcon,
  ClipboardCheck,
  Database,
  Download,
  FileText,
  Link2,
  ListTree,
  MessageSquare,
  Loader2,
  Paperclip,
  Printer,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  ShieldCheck,
  TrendingUp,
  Unplug,
  Users,
  WalletCards,
} from "lucide-react";
import { directBlobUpload } from "@/lib/direct-blob-upload";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { DEFAULT_ACCOUNTING_PINS, validAccountingPins } from "@/lib/qbo/workspace-layout";
import { projectQboAssistantSnapshot } from "@/lib/qbo/assistant-projection";

const AccountingRevision = createContext(0);

const SUBTABS = [
  { id: "overview", label: "Overview", icon: CircleDollarSign },
  ...accountingPages.filter(page => page.detail).map(page => ({ ...page, icon: FileText })),
  { id: "connection", label: "Connection", icon: Link2 },
  { id: "transactions", label: "Transactions", icon: FileText },
  { id: "receipts", label: "Receipts", icon: Paperclip },
  { id: "exceptions", label: "Exceptions", icon: AlertTriangle },
  { id: "suspicious", label: "Suspicious", icon: Bot },
  { id: "missingData", label: "Missing Data", icon: AlertTriangle },
  { id: "reports", label: "Reports", icon: BarChart3 },
  { id: "assistant", label: "Assistant", icon: Bot },
  { id: "approvals", label: "Approvals", icon: ClipboardCheck },
  { id: "reviewQueue", label: "Review queue", icon: AlertTriangle },
  { id: "accounts", label: "Chart of accounts", icon: ListTree },
  { id: "customers", label: "Customers", icon: Users },
  { id: "classes", label: "Classes", icon: Building2 },
  { id: "items", label: "Items", icon: Database },
  { id: "employees", label: "Employees", icon: Users },
  { id: "tax", label: "Tax", icon: ShieldCheck },
  { id: "references", label: "References", icon: Database },
  { id: "vendors", label: "Vendors", icon: WalletCards },
  { id: "banking", label: "Bank transactions", icon: RefreshCw },
  { id: "bills", label: "Bills", icon: WalletCards },
  { id: "salesTransactions", label: "Sales transactions", icon: FileText },
  { id: "invoices", label: "Invoices", icon: FileText },
  { id: "expenses", label: "Expenses", icon: CircleDollarSign },
  { id: "estimates", label: "Estimates", icon: ClipboardCheck },
  { id: "purchaseOrders", label: "POs", icon: Database },
  { id: "payments", label: "Payments", icon: RefreshCw },
  { id: "creditsRefunds", label: "Credits", icon: RefreshCw },
  { id: "journalEntries", label: "Journals", icon: FileText },
  { id: "timeLabor", label: "Time", icon: Users },
  { id: "budgets", label: "Budgets", icon: BarChart3 },
  { id: "recurring", label: "Recurring transactions", icon: RefreshCw },
  { id: "projects", label: "Projects", icon: Building2 },
  { id: "monthClose", label: "Month Close", icon: CheckCircle2 },
  { id: "handoff", label: "Handoff", icon: Download },
  { id: "settings", label: "Settings", icon: Settings },
];



const TRANSACTION_FILTERS = [
  { id: "", label: "All" },
  { id: "missing_receipts", label: "Missing receipts" },
  { id: "missing_data", label: "Missing data" },
  { id: "suspicious", label: "Suspicious" },
  { id: "unassigned", label: "Unassigned jobs" },
  { id: "open_ap", label: "Open bills" },
  { id: "open_ar", label: "Open invoices" },
  { id: "approvals", label: "Approvals" },
];

const TRANSACTION_STATUS_OPTIONS = {
  paidStatus: ["", "open", "paid", "issued"],
  receiptStatus: ["", "unknown", "not_required", "attached", "missing", "required", "waived"],
  approvalStatus: ["", "none", "pending", "required", "approved", "rejected"],
  suspiciousStatus: ["", "not_reviewed", "not_flagged", "needs_review", "flagged", "cleared"],
  missingDataStatus: ["", "not_reviewed", "complete", "needs_review", "missing", "cleared"],
  source: ["", "QuickBooks", "initial_import", "webhook", "CDC", "manual", "AI-assisted"],
};

const ACCOUNT_USAGE_FILTERS = [
  { id: "", label: "All accounts" },
  { id: "used", label: "Used by transactions" },
  { id: "job_cost", label: "Job-cost relevant" },
  { id: "requires_receipt", label: "Requires receipt" },
  { id: "requires_job_assignment", label: "Requires job" },
  { id: "suspicious", label: "Suspicious usage" },
  { id: "unassigned", label: "Unassigned usage" },
  { id: "missing_mapping", label: "Missing category" },
  { id: "inactive", label: "Inactive" },
];

const CUSTOMER_PROJECT_FILTERS = [
  { id: "", label: "All customers" },
  { id: "open_invoices", label: "Open invoices" },
  { id: "overdue_invoices", label: "Overdue invoices" },
  { id: "payments", label: "Payments" },
  { id: "estimates", label: "Estimates" },
  { id: "expenses", label: "Expenses" },
  { id: "missing_job_links", label: "Missing job links" },
  { id: "has_local_job", label: "Mapped jobs" },
  { id: "negative_margin", label: "Negative margin" },
  { id: "suspicious", label: "Suspicious" },
  { id: "inactive", label: "Inactive" },
];

const VENDOR_PAYABLES_FILTERS = [
  { id: "", label: "All vendors" },
  { id: "open_bills", label: "Open bills" },
  { id: "overdue_bills", label: "Overdue bills" },
  { id: "due_soon", label: "Due soon" },
  { id: "purchases", label: "Purchases" },
  { id: "purchase_orders", label: "Purchase orders" },
  { id: "credits", label: "Vendor credits" },
  { id: "missing_receipts", label: "Missing receipts" },
  { id: "unassigned_jobs", label: "Unassigned jobs" },
  { id: "suspicious", label: "Suspicious" },
  { id: "duplicates", label: "Duplicates" },
  { id: "has_jobs", label: "Job usage" },
  { id: "inactive", label: "Inactive" },
];

const SALES_RECEIVABLES_FILTERS = [
  { id: "", label: "All records" },
  { id: "open", label: "Open" },
  { id: "overdue", label: "Overdue" },
  { id: "paid", label: "Paid" },
  { id: "missing_customer", label: "Missing customer" },
  { id: "missing_job_link", label: "Missing job link" },
  { id: "line_gaps", label: "Line gaps" },
  { id: "unapplied", label: "Unapplied payments" },
  { id: "credits_open", label: "Open credits" },
  { id: "suspicious", label: "Suspicious" },
  { id: "approvals", label: "Approvals" },
];

const SALES_RECEIVABLE_VIEWS = {
  invoices: {
    title: "Invoices / Receivables",
    body: "Review customer billing, open balances, overdue invoices, revenue, job links, line completeness, and approval or send/email readiness.",
  },
  estimates: {
    title: "Estimates / Proposals",
    body: "Review open estimates, project proposal value, customer/job links, line completeness, and conversion readiness before invoicing.",
  },
  payments: {
    title: "Payments In",
    body: "Review customer payments, sales receipts, deposits, unapplied balances, payment method gaps, and collection activity.",
  },
  credits: {
    title: "Customer Credits / Refunds",
    body: "Review credit memos and refund receipts that affect receivables, customer balance, and project margin cleanup.",
  },
};

const AP_OPERATION_FILTERS = [
  { id: "", label: "All records" },
  { id: "open", label: "Open" },
  { id: "overdue", label: "Overdue" },
  { id: "due_soon", label: "Due soon" },
  { id: "missing_vendor", label: "Missing vendor" },
  { id: "missing_receipt", label: "Missing receipt" },
  { id: "missing_job_link", label: "Missing job link" },
  { id: "line_gaps", label: "Line gaps" },
  { id: "suspicious", label: "Suspicious" },
  { id: "approvals", label: "Approvals" },
  { id: "duplicates", label: "Duplicates" },
  { id: "high_amount", label: "High amount" },
  { id: "payments", label: "Bill payments" },
  { id: "credits_open", label: "Open credits" },
];

const CASH_MOVEMENT_FILTERS = [
  { id: "", label: "All cash movement" },
  { id: "inflows", label: "Inflows" },
  { id: "outflows", label: "Outflows" },
  { id: "transfers", label: "Transfers" },
  { id: "deposits", label: "Deposits" },
  { id: "unmatched_deposits", label: "Unmatched deposits" },
  { id: "bill_payments", label: "Bill payments" },
  { id: "purchases", label: "Purchases" },
  { id: "refunds", label: "Refunds" },
  { id: "missing_account", label: "Missing account" },
  { id: "line_gaps", label: "Line gaps" },
  { id: "duplicates", label: "Duplicates" },
  { id: "high_amount", label: "High amount" },
  { id: "suspicious", label: "Suspicious" },
  { id: "approvals", label: "Approvals" },
];

const ITEM_SERVICE_FILTERS = [
  { id: "", label: "All items" },
  { id: "used", label: "Used" },
  { id: "sales", label: "Sales usage" },
  { id: "purchasing", label: "Purchase usage" },
  { id: "estimates", label: "Estimates" },
  { id: "invoices", label: "Invoices" },
  { id: "bills", label: "Bills" },
  { id: "purchase_orders", label: "POs" },
  { id: "missing_accounts", label: "Missing accounts" },
  { id: "missing_cost", label: "Missing cost" },
  { id: "inventory", label: "Inventory" },
  { id: "negative_margin", label: "Negative margin" },
  { id: "line_gaps", label: "Line gaps" },
  { id: "inactive", label: "Inactive" },
];

const EMPLOYEE_LABOR_FILTERS = [
  { id: "", label: "All employees" },
  { id: "has_time", label: "Has time" },
  { id: "no_time", label: "No time" },
  { id: "missing_mapping", label: "Missing mapping" },
  { id: "missing_job_time", label: "Time missing job" },
  { id: "missing_item_time", label: "Time missing item" },
  { id: "billable", label: "Billable time" },
  { id: "unbilled", label: "Unbilled time" },
  { id: "inactive", label: "Inactive" },
];

const TIME_LABOR_FILTERS = [
  { id: "", label: "All time" },
  { id: "billable", label: "Billable" },
  { id: "billed", label: "Billed" },
  { id: "non_billable", label: "Non-billable" },
  { id: "unbilled", label: "Unbilled" },
  { id: "missing_employee", label: "Missing employee" },
  { id: "missing_job", label: "Missing job" },
  { id: "missing_item", label: "Missing service item" },
  { id: "vendor_time", label: "Vendor time" },
  { id: "deleted", label: "Deleted" },
];

const JOURNAL_ENTRY_FILTERS = [
  { id: "", label: "All journals" },
  { id: "large", label: "Large adjustments" },
  { id: "old_period", label: "Old period" },
  { id: "revenue", label: "Revenue impact" },
  { id: "job_cost", label: "Job-cost impact" },
  { id: "line_gaps", label: "Line gaps" },
  { id: "missing_memo", label: "Missing memo" },
  { id: "suspicious", label: "Suspicious" },
  { id: "approvals", label: "Approvals" },
];

const BUDGET_FILTERS = [
  { id: "", label: "All budgets" },
  { id: "active", label: "Active" },
  { id: "over_budget", label: "Over budget" },
  { id: "missing_period", label: "Missing period" },
  { id: "missing_detail", label: "Missing detail" },
  { id: "class_department", label: "Class/location" },
  { id: "customer_job", label: "Customer/job" },
  { id: "deleted", label: "Deleted" },
];

const RECURRING_FILTERS = [
  { id: "", label: "All templates" },
  { id: "active", label: "Active" },
  { id: "inactive", label: "Inactive" },
  { id: "duplicates", label: "Duplicates" },
  { id: "missing_next", label: "Missing next date" },
  { id: "stale", label: "Stale schedule" },
  { id: "missing_amount", label: "Missing amount" },
  { id: "vendor", label: "Vendor templates" },
  { id: "customer", label: "Customer templates" },
  { id: "receipt_review", label: "Receipt review" },
  { id: "deleted", label: "Deleted" },
];

const TRACKING_DIMENSION_FILTERS = [
  { id: "", label: "All dimensions" },
  { id: "used", label: "Used" },
  { id: "unused", label: "Unused" },
  { id: "missing_mapping", label: "Missing mapping" },
  { id: "line_gaps", label: "Line gaps" },
  { id: "missing_job", label: "Missing job" },
  { id: "missing_item", label: "Missing item" },
  { id: "missing_tax", label: "Missing tax" },
  { id: "inactive", label: "Inactive" },
];

const TAX_REFERENCE_FILTERS = [
  { id: "", label: "All tax refs" },
  { id: "used", label: "Used" },
  { id: "unused", label: "Unused" },
  { id: "sales", label: "Sales usage" },
  { id: "purchases", label: "Purchase usage" },
  { id: "line_gaps", label: "Line gaps" },
  { id: "inactive", label: "Inactive" },
];

const AP_OPERATION_VIEWS = {
  billPayments: { title: "Bill payments" },
  bills: {
    title: "Bills / Accounts Payable",
    body: "Review vendor bills by open balance, overdue and due-soon status, receipts, job links, approvals, and unusual amount signals.",
  },
  expenses: {
    title: "Expenses / Purchases",
    body: "Review purchases, vendor credits, and refunds for receipts, job allocation, account/category context, suspicious charges, and duplicate risk.",
  },
  purchaseOrders: {
    title: "Purchase Orders",
    body: "Review procurement commitments, vendor context, open PO status, job mapping, missing evidence, and unusually large orders.",
  },
  banking: {
    title: "Banking / Cash Movement",
    body: "Review bill payments, deposits, transfers, and purchase-side cash movement without mixing operational cash flow into ledger decisions.",
  },
};

const WRITEBACK_ACTION_OPTIONS = [
  { id: "create", label: "Create entity" },
  { id: "update", label: "Sparse update" },
  { id: "delete", label: "Delete / deactivate" },
  { id: "void", label: "Void invoice" },
  { id: "send", label: "Send sales form" },
  { id: "email", label: "Email sales form" },
];

const EXECUTABLE_WRITEBACK_ACTION_TYPES = ["attach_receipt", "create", "update", "delete", "void", "send", "email"];

const EXCEPTION_RULE_ACTION_OPTIONS = [
  { id: "review", label: "Review" },
  { id: "require_receipt", label: "Require receipt" },
  { id: "assign_job", label: "Assign job" },
  { id: "approval_required", label: "Approval required" },
  { id: "send_to_accountant", label: "Send to accountant" },
];

const EXCEPTION_RULE_SEVERITY_OPTIONS = ["critical", "high", "medium", "low"];

const EXCEPTION_RULE_TEMPLATES = [
  {
    id: "missing_receipt",
    name: "Missing receipt over $50",
    description: "Flag purchase-side transactions above the receipt threshold when evidence is missing.",
    entityTypes: ["Bill", "Purchase", "PurchaseOrder", "VendorCredit", "RefundReceipt"],
    condition: { signal: "missing_receipt", amountMin: 50 },
    severity: "high",
    action: "require_receipt",
  },
  {
    id: "missing_job",
    name: "Missing job assignment over $100",
    description: "Route job-cost transactions with no local project link to cleanup.",
    entityTypes: ["Bill", "Purchase", "PurchaseOrder", "Invoice", "Estimate"],
    condition: { signal: "missing_job_assignment", amountMin: 100 },
    severity: "high",
    action: "assign_job",
  },
  {
    id: "duplicate_vendor",
    name: "Duplicate vendor amount within 7 days",
    description: "Review repeated vendor charges with the same amount inside a short window.",
    entityTypes: ["Bill", "Purchase", "VendorCredit"],
    condition: { signal: "duplicate_party_amount", windowDays: 7 },
    severity: "medium",
    action: "review",
  },
  {
    id: "journal_entry",
    name: "Journal entry over $1,000",
    description: "Send large manual adjustments to accountant review before close.",
    entityTypes: ["JournalEntry"],
    condition: { signal: "large_journal_entry", amountMin: 1000 },
    severity: "critical",
    action: "send_to_accountant",
  },
  {
    id: "old_period",
    name: "Old-period transaction changed",
    description: "Require approval for old or locally closed-period transaction changes.",
    entityTypes: ["Bill", "Purchase", "Invoice", "Payment", "JournalEntry"],
    condition: { signal: "old_period_change", olderThanDays: 90, includeClosedPeriods: true },
    severity: "critical",
    action: "approval_required",
  },
];

const EMPTY_TRANSACTION_FILTERS = {
  attention: "",
  entityType: "",
  dateFrom: "",
  dateTo: "",
  amountMin: "",
  amountMax: "",
  paidStatus: "",
  receiptStatus: "",
  approvalStatus: "",
  suspiciousStatus: "",
  missingDataStatus: "",
  source: "",
};

const TRANSACTION_TYPES = [
  "",
  "Bill",
  "BillPayment",
  "CreditMemo",
  "Purchase",
  "PurchaseOrder",
  "RefundReceipt",
  "Invoice",
  "Estimate",
  "Payment",
  "SalesReceipt",
  "Deposit",
  "Transfer",
  "VendorCredit",
  "JournalEntry",
];

const ALL_TRANSACTION_ENTITY_TYPES = TRANSACTION_TYPES.filter(Boolean);

const SUSPICIOUS_WORKSPACE = {
  title: "Suspicious Charge Review",
  body: "Review duplicate candidates, high or round-number charges, weekend activity, journal-entry risks, missing receipts, and unassigned job costs before close.",
  entityTypes: ALL_TRANSACTION_ENTITY_TYPES,
  defaultAttention: "suspicious",
};

const MISSING_DATA_WORKSPACE = {
  title: "Missing Data Cleanup",
  body: "Find mirrored transactions missing vendor, customer, job, account, memo, receipt, payment method, class, department, tax code, or billable context.",
  entityTypes: ALL_TRANSACTION_ENTITY_TYPES,
  defaultAttention: "missing_data",
};

const TRANSACTION_WORKSPACES = {
  banking: {
    title: "Banking / Cash Movement",
    body: "Deposits, transfers, payments, and purchase cash movement for reconciliation review. Transfers are kept distinct from income and expense cleanup.",
    entityTypes: ["Deposit", "Transfer", "BillPayment", "Payment", "Purchase"],
  },
  bills: {
    title: "Bills",
    body: "Open, overdue, paid, receipt, approval, and job-assignment review for vendor bills.",
    entityTypes: ["Bill"],
  },
  invoices: {
    title: "Invoices",
    body: "Customer billing, open balances, overdue invoices, revenue, and job/customer mapping review.",
    entityTypes: ["Invoice"],
  },
  expenses: {
    title: "Expenses",
    body: "Purchases and expense transactions requiring receipt, vendor, account, and job-cost cleanup.",
    entityTypes: ["Purchase", "RefundReceipt", "VendorCredit"],
  },
  estimates: {
    title: "Estimates",
    body: "Open estimates, project links, conversion readiness, and margin forecast cleanup.",
    entityTypes: ["Estimate"],
  },
  purchaseOrders: {
    title: "Purchase Orders",
    body: "Material and subcontractor purchase orders, vendor context, open commitments, and job mapping.",
    entityTypes: ["PurchaseOrder"],
  },
  payments: {
    title: "Payments",
    body: "Payments in, payments out, deposits, transfers, and cash-movement transactions.",
    entityTypes: ["Payment", "BillPayment", "Deposit", "Transfer", "SalesReceipt"],
  },
  creditsRefunds: {
    title: "Credits / Refunds",
    body: "Customer credits, vendor credits, refund receipts, and margin-impacting credit activity requiring review before close.",
    entityTypes: ["CreditMemo", "VendorCredit", "RefundReceipt"],
  },
  journalEntries: {
    title: "Journal Entries",
    body: "Accountant adjustments, corrections, accruals, reclassifications, and job-cost/revenue-impacting manual entries. AI does not create journal entries.",
    entityTypes: ["JournalEntry"],
  },
};

const REPORT_REFRESH_GROUPS = [
  {
    id: "core",
    label: "Core statements",
    reportTypes: ["ProfitAndLoss", "BalanceSheet", "CashFlow", "TrialBalance"],
  },
  {
    id: "receivables",
    label: "Receivables",
    reportTypes: ["AgedReceivables", "AgedReceivableDetail", "CustomerBalance", "CustomerBalanceDetail", "CustomerIncome"],
  },
  {
    id: "payables",
    label: "Payables",
    reportTypes: ["AgedPayables", "AgedPayableDetail", "VendorBalance", "VendorBalanceDetail", "VendorExpenses"],
  },
  {
    id: "sales",
    label: "Sales / jobs",
    reportTypes: ["CustomerSales", "ItemSales", "ClassSales", "DepartmentSales"],
  },
  {
    id: "inventory",
    label: "Inventory",
    reportTypes: ["InventoryValuationSummary", "InventoryValuationDetail"],
  },
  {
    id: "accountant",
    label: "Accountant detail",
    reportTypes: ["ProfitAndLossDetail", "GeneralLedgerDetail", "AccountListDetail"],
  },
];

const DEFAULT_REPORT_TYPES = REPORT_REFRESH_GROUPS[0].reportTypes;
const CLOSE_PACKET_REPORT_TYPES = [...new Set(REPORT_REFRESH_GROUPS.flatMap((group) => group.reportTypes))];

const ASSISTANT_PROMPTS = [
  "What should be cleaned up before close?",
  "Which receipt work matters most?",
  "Summarize cash, receivables, and payables.",
  "What job-costing gaps should I fix?",
  "What writebacks are waiting?",
  "Which vendor spend should I review?",
];

const RECEIPT_STATUS_FILTERS = [
  { id: "", label: "All statuses" },
  { id: "queued_for_approval", label: "Queued for approval" },
  { id: "uploaded", label: "Attached in QuickBooks" },
  { id: "not_requested", label: "Local only" },
  { id: "failed", label: "Failed" },
];

const FEATURE_GROUPS = [
  {
    title: "Books control",
    items: ["QuickBooks connection status", "Local raw entity mirror", "Webhook and CDC health", "API error log"],
  },
  {
    title: "Financial review",
    items: ["Open bills and invoices", "Cash position", "Suspicious charges", "Missing receipts"],
  },
  {
    title: "Job costing",
    items: ["Project/customer mapping", "Class and location mapping", "Line-item margin signals", "Vendor spend by job"],
  },
  {
    title: "Writeback safety",
    items: ["Approval queue", "No autonomous AI writes", "Reviewer audit trail", "Accountant handoff readiness"],
  },
];

const MONEY_FORMAT = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

function formatDate(value) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not recorded";
  return DATE_FORMAT.format(date);
}

function formatDateTime(value) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not recorded";
  return date.toLocaleString();
}

function formatMoney(value) {
  return MONEY_FORMAT.format(Number(value) || 0);
}

function formatHours(value) {
  return `${(Number(value) || 0).toFixed(1)}h`;
}

function statusTone(status) {
  const normalized = String(status || "").toLowerCase();
  if (normalized === "connected" || normalized === "completed" || normalized === "approved") {
    return "border-emerald-200 bg-emerald-50 text-emerald-800";
  }
  if (normalized === "pending" || normalized === "running") {
    return "border-amber-200 bg-amber-50 text-amber-800";
  }
  if (normalized === "failed" || normalized === "blocked" || normalized === "rejected" || normalized === "disconnected") {
    return "border-rose-200 bg-rose-50 text-rose-800";
  }
  return "border-slate-200 bg-slate-50 text-slate-700";
}

function StatCell({ label, value, detail }) {
  return <div className="accounting-fact"><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>;
}

function AccountingGrid({ children, className = "", ...props }) {
  return (
    <div className="accounting-grid-scroll">
      <table className={`accounting-grid ${className}`} {...props}>{children}</table>
    </div>
  );
}

function Pill({ children, tone = "" }) {
  return (
    <span className={`accounting-grid-pill inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold ${tone || "border-slate-200 bg-slate-50 text-slate-700"}`}>
      {children}
    </span>
  );
}

function EmptyState({ title, body }) {
  return (
    <div className="border border-dashed border-slate-300 bg-white p-6 text-center">
      <p className="font-semibold text-slate-900">{title}</p>
      <p className="mx-auto mt-2 max-w-xl text-sm text-slate-600">{body}</p>
    </div>
  );
}

function FeatureMatrix() {
  return (
    <div className="grid gap-3 lg:grid-cols-4">
      {FEATURE_GROUPS.map((group) => (
        <section key={group.title} className="border border-slate-200 bg-white p-4">
          <p className="font-semibold text-slate-950">{group.title}</p>
          <ul className="mt-3 space-y-2">
            {group.items.map((item) => (
              <li key={item} className="flex gap-2 text-sm text-slate-700">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function featureStatusTone(status) {
  const normalized = String(status || "").toLowerCase();
  if (normalized === "ready") return statusTone("completed");
  if (["limited", "needs_sync", "needs_refresh", "unknown"].includes(normalized)) return statusTone("pending");
  if (normalized === "disabled") return "border-slate-200 bg-slate-50 text-slate-600";
  return "";
}

function FeatureAvailabilityPanel({ features = [] }) {
  if (!features.length) {
    return <EmptyState title="QuickBooks feature availability not loaded" body="Mirror CompanyInfo and Preferences to see which accounting workspaces are ready, limited, or disabled." />;
  }

  const readyCount = features.filter((feature) => feature.status === "ready").length;
  return (
    <section className="border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">Feature Availability</h3>
          <p className="mt-1 text-sm text-slate-600">QuickBooks Preferences and mirror coverage determine which accounting workspaces can be trusted for close, job costing, tax, procurement, and reporting.</p>
        </div>
        <Pill tone={readyCount === features.length ? statusTone("completed") : statusTone("pending")}>{readyCount}/{features.length} ready</Pill>
      </div>
      <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {features.map((feature) => (
          <div key={feature.id} className="border border-slate-200 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-slate-950">{feature.label}</p>
              <Pill tone={featureStatusTone(feature.status)}>{feature.status}</Pill>
            </div>
            <p className="mt-2 text-sm text-slate-600">{feature.detail}</p>
            <p className="mt-3 text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
              {feature.source} / {Number(feature.count || 0).toLocaleString()} mirrored
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

function ConnectionPanel({ snapshot, busyAction, onAction }) {
  const connection = snapshot?.connection;
  const config = snapshot?.config || {};
  const permissions = snapshot?.permissions || {};
  const connected = connection?.status === "connected" && !connection?.disconnectedAt;
  const canManage = Boolean(permissions.canManageConnection);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8C6D1F]">QuickBooks Connection</p>
            <h3 className="mt-2 text-xl font-semibold text-slate-950">
              {connected ? connection.companyName || "Connected QuickBooks company" : "Connect QuickBooks Online"}
            </h3>
            <p className="mt-2 max-w-3xl text-sm text-slate-600">
              QuickBooks remains the ledger of record. REBUILDIT stores review status, mappings, evidence, and approval state around mirrored ledger objects.
            </p>
          </div>
          <Pill tone={statusTone(connection?.status || "not_connected")}>{connected ? "Connected" : "Not connected"}</Pill>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <StatCell label="Realm ID" value={connection?.realmId || "None"} detail="QuickBooks company identifier" />
          <StatCell label="Environment" value={connection?.environment || config.environment || "sandbox"} detail="Sandbox or production" />
          <StatCell label="Accounting API" value={`${config.apiVersion || "v3"} / minor ${config.minorVersion ?? "unknown"}`} detail="Version applied to every QuickBooks request" />
          <StatCell label="Connected at" value={formatDateTime(connection?.createdAt)} detail={`Connected by ${connection?.connectedByUserId || "unknown"}`} />
          <StatCell label="Token refresh" value={formatDateTime(connection?.lastRefreshAt)} detail={`Access expires ${formatDateTime(connection?.accessTokenExpiresAt)}`} />
          <StatCell label="Last sync" value={formatDateTime(connection?.lastSuccessfulSync)} detail="Completed import or CDC run" />
          {canManage && snapshot.oauthClientSuffix && <StatCell label="OAuth client ID ending" value={snapshot.oauthClientSuffix} detail="Match with Production in Intuit Developer" />}
          <StatCell label="Last webhook" value={formatDateTime(connection?.lastWebhookReceivedAt)} detail="Most recent Intuit notification" />
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          {!connected ? (
            <button
              type="button"
              disabled={!canManage || busyAction === "connect"}
              onClick={() => {
                window.location.href = "/api/qbo/connect/start";
              }}
              className="inline-flex min-h-10 items-center gap-2 border border-[#D1B064] bg-[#FFF8E5] px-4 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === "connect" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
              Connect
            </button>
          ) : null}
          {connected && canManage && <a className="inline-flex items-center px-3 text-sm font-semibold" href="/api/qbo/connect/start/?reconnect=1">Reauthorize company</a>}
          <RefreshButton label="Refresh token" busy={busyAction === "refresh"} disabled={!canManage || !connected || busyAction === "refresh"} onClick={() => onAction("refresh", "/api/qbo/connect/refresh")} />
          <button
            type="button"
            disabled={!canManage || !connected || busyAction === "disconnect"}
            onClick={() => {
              const company = connection?.companyName || `realm ${connection?.realmId || "unknown"}`;
              if (!window.confirm(`Disconnect ${company} from Accounting? This revokes the saved QuickBooks authorization.`)) return;
              onAction("disconnect", "/api/qbo/connect/revoke", {
                confirmDisconnect: true,
                realmId: connection.realmId,
              });
            }}
            className="inline-flex min-h-10 items-center gap-2 border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "disconnect" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unplug className="h-4 w-4" />}
            Disconnect
          </button>
        </div>
      </section>

      <section className="border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#8C6D1F]" />
          <h3 className="font-semibold text-slate-950">Security posture</h3>
        </div>
        <div className="mt-4 space-y-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-600">OAuth configured</span>
            <Pill tone={config.configured ? statusTone("connected") : statusTone("blocked")}>{config.configured ? "Ready" : "Missing"}</Pill>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-600">Token encryption</span>
            <Pill tone={config.encryptionConfigured ? statusTone("connected") : statusTone("blocked")}>{config.encryptionConfigured ? "Ready" : "Missing"}</Pill>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-600">Webhook signatures</span>
            <Pill tone={config.webhookConfigured ? statusTone("connected") : statusTone("pending")}>{config.webhookConfigured ? "Ready" : "Not set"}</Pill>
          </div>
        </div>
        {config.warnings?.length ? (
          <div className="mt-4 space-y-2">
            {config.warnings.map((warning) => (
              <p key={warning} className="border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{warning}</p>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function SyncPanel({ snapshot, busyAction, onAction }) {
  const connection = snapshot?.connection;
  const connected = connection?.status === "connected" && !connection?.disconnectedAt;
  const latestImportErrors = Object.entries(snapshot?.recentSyncRuns?.[0]?.metadata?.errorsByType || {});

  return (
    <section className="border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">Sync Health</h3>
          <p className="mt-1 text-sm text-slate-600">Manual sync and CDC actions enqueue work. They do not make QuickBooks writebacks.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!connected || busyAction === "manualSync"}
            onClick={() => onAction("manualSync", "/api/qbo/sync/manual", { mode: "incremental" })}
            className="inline-flex min-h-9 items-center gap-2 border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "manualSync" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Manual sync
          </button>
          <button
            type="button"
            disabled={!connected || busyAction === "runImport"}
            onClick={() => onAction("runImport", "/api/qbo/sync/manual", { mode: "incremental", executeNow: true, maxPages: 1 })}
            className="inline-flex min-h-9 items-center gap-2 border border-[#D1B064] bg-[#D1B064]/15 px-3 text-sm font-semibold text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "runImport" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
            Run import now
          </button>
          <button
            type="button"
            disabled={!connected || busyAction === "cdc"}
            onClick={() => onAction("cdc", "/api/qbo/sync/cdc", { lookbackDays: 1 })}
            className="inline-flex min-h-9 items-center gap-2 border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "cdc" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />}
            Queue CDC
          </button>
          <button
            type="button"
            disabled={!connected || busyAction === "syncWorker"}
            onClick={() => onAction("syncWorker", "/api/qbo/sync/worker")}
            className="inline-flex min-h-9 items-center gap-2 border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "syncWorker" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Activity className="h-4 w-4" />}
            Run next queued job
          </button>
          <button
            type="button"
            disabled={!connected || busyAction === "runCdc"}
            onClick={() => onAction("runCdc", "/api/qbo/sync/cdc", { lookbackDays: 1, executeNow: true })}
            className="inline-flex min-h-9 items-center gap-2 border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "runCdc" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Run CDC now
          </button>
        </div>
      </div>

      <div className="mt-5 overflow-x-auto">
        <AccountingGrid className="min-w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
            <tr>
              <th className="py-2 pr-4">Job</th>
              <th className="py-2 pr-4">Status</th>
              <th className="py-2 pr-4">Source</th>
              <th className="py-2 pr-4">Objects</th>
              <th className="py-2 pr-4">Created</th>
            </tr>
          </thead>
          <tbody>
            {snapshot?.recentSyncRuns?.length ? snapshot.recentSyncRuns.map((run) => (
              <AccountingRecordRow record={{ ...run, entityType:"@sync", qboId:run.id, displayName:run.jobType }} key={run.id} className="border-b border-slate-100">
                <td className="py-3 pr-4 font-medium text-slate-900">{run.jobType}</td>
                <td className="py-3 pr-4"><Pill tone={statusTone(run.status)}>{run.status}</Pill></td>
                <td className="py-3 pr-4 text-slate-600">{run.source}</td>
                <td className="py-3 pr-4 text-slate-600">{run.objectCount}</td>
                <td className="py-3 pr-4 text-slate-600">{formatDateTime(run.createdAt)}</td>
              </AccountingRecordRow>
            )) : (
              <tr>
                <td className="py-6 text-slate-600" colSpan={5}>No sync runs have been queued yet.</td>
              </tr>
            )}
          </tbody>
        </AccountingGrid>
      </div>
      {latestImportErrors.length ? (
        <div className="mt-4 border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm font-semibold text-amber-950">
            The latest import completed with {latestImportErrors.length} entity error{latestImportErrors.length === 1 ? "" : "s"}.
          </p>
          <ul className="mt-2 space-y-1 text-sm text-amber-900">
            {latestImportErrors.slice(0, 8).map(([entityType, error]) => (
              <li key={entityType}>
                <strong>{entityType}:</strong> {error?.message || "QuickBooks rejected this entity import."}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function OperationsLogPanel({ snapshot }) {
  const warnings = snapshot?.syncHealthWarnings || [];
  const auditEvents = snapshot?.recentAuditEvents || [];
  const webhookEvents = snapshot?.recentWebhookEvents || [];

  return (
    <section className="border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-[#8C6D1F]" />
            <h3 className="text-lg font-semibold text-slate-950">API and Sync Log</h3>
          </div>
          <p className="mt-1 text-sm text-slate-600">Recent QuickBooks audit events, sync failures, webhook status, and connection health warnings.</p>
        </div>
        <Pill tone={warnings.length ? statusTone("pending") : statusTone("completed")}>
          {warnings.length ? `${warnings.length} warning${warnings.length === 1 ? "" : "s"}` : "Healthy"}
        </Pill>
      </div>

      {warnings.length ? (
        <div className="mt-4 grid gap-2 lg:grid-cols-2">
          {warnings.map((warning) => (
            <p key={warning} className="border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{warning}</p>
          ))}
        </div>
      ) : null}

      <div className="mt-5 grid gap-4 xl:grid-cols-2">
        <div className="overflow-x-auto border border-slate-200">
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Audit action</th>
                <th className="px-4 py-3">Result</th>
                <th className="px-4 py-3">Created</th>
              </tr>
            </thead>
            <tbody>
              {auditEvents.length ? auditEvents.map((event) => (
                <AccountingRecordRow record={{ ...event, entityType:"@audit", qboId:event.id, displayName:event.action }} key={event.id} className="border-b border-slate-100">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{event.action}</div>
                    <div className="text-xs text-slate-500">
                      {[event.entityType, event.qboId].filter(Boolean).join(" #") || event.realmId || (event.metadata?.reason === "invalid_state" ? "Duplicate or expired OAuth return" : "Connection-level event")}
                    </div>
                  </td>
                  <td className="px-4 py-3"><Pill tone={statusTone(event.result)}>{event.result}</Pill></td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(event.createdAt)}</td>
                </AccountingRecordRow>
              )) : (
                <tr>
                  <td className="px-4 py-6 text-slate-600" colSpan={3}>No QuickBooks audit events recorded yet.</td>
                </tr>
              )}
            </tbody>
          </AccountingGrid>
        </div>

        <div className="overflow-x-auto border border-slate-200">
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Webhook</th>
                <th className="px-4 py-3">Signature</th>
                <th className="px-4 py-3">Received</th>
              </tr>
            </thead>
            <tbody>
              {webhookEvents.length ? webhookEvents.map((event) => (
                <AccountingRecordRow record={{ ...event, entityType:"@webhook", qboId:event.id, displayName:event.eventType }} key={event.id} className="border-b border-slate-100">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{event.entityType || "Entity"} {event.eventType || "event"}</div>
                    <div className="text-xs text-slate-500">{event.processingStatus || "pending"}</div>
                  </td>
                  <td className="px-4 py-3"><Pill tone={event.signatureValid ? statusTone("completed") : statusTone("failed")}>{event.signatureValid ? "valid" : "invalid"}</Pill></td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(event.receivedAt)}</td>
                </AccountingRecordRow>
              )) : (
                <tr>
                  <td className="px-4 py-6 text-slate-600" colSpan={3}>No webhook events received yet.</td>
                </tr>
              )}
            </tbody>
          </AccountingGrid>
        </div>
      </div>
    </section>
  );
}

function FinancialSnapshot({ summary = {} }) {
  const margin = Number(summary.projectedMargin) || 0;
  const marginTone = margin >= 0 ? "text-emerald-700" : "text-rose-700";

  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      <StatCell label="Open bills" value={summary.openBills || 0} detail="Accounts payable items still open" icon={WalletCards} />
      <StatCell label="Open invoices" value={summary.openInvoices || 0} detail="Accounts receivable items still open" icon={FileText} />
      <div className="border border-slate-200 bg-white p-4">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Indexed margin</p>
        <p className={`mt-2 text-2xl font-semibold ${marginTone}`}>{formatMoney(margin)}</p>
        <p className="mt-3 text-sm text-slate-600">
          {formatMoney(summary.invoiceTotal)} net posted revenue minus {formatMoney(summary.costTotal)} net actual costs
        </p>
      </div>
      <StatCell label="Unassigned jobs" value={summary.unassignedJobs || 0} detail="Transactions needing project/customer confirmation" icon={Building2} />
    </div>
  );
}

function DailyBooksSummary({ summary = {}, lastSync }) {
  const cleanupToday = (summary.missingReceiptsToday || 0) +
    (summary.missingDataToday || 0) +
    (summary.suspiciousToday || 0) +
    (summary.unassignedJobsToday || 0);
  const netToday = (Number(summary.moneyInAmount) || 0) - (Number(summary.moneyOutAmount) || 0);
  const netTone = netToday >= 0 ? "text-emerald-700" : "text-rose-700";

  return (
    <section className="border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">Today in the Books</h3>
          <p className="mt-1 text-sm text-slate-600">
            Same-day QuickBooks movement, import activity, cash flow, and accounting cleanup signals.
          </p>
        </div>
        <Pill tone={cleanupToday ? statusTone("pending") : statusTone("completed")}>
          {cleanupToday ? `${cleanupToday} cleanup signals` : "No same-day cleanup"}
        </Pill>
      </div>
      <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <StatCell
          label="Txn dated today"
          value={summary.transactionsToday || 0}
          detail={`${summary.billsToday || 0} bills, ${summary.invoicesToday || 0} invoices`}
          icon={Activity}
        />
        <StatCell
          label="Imported today"
          value={summary.importedToday || 0}
          detail={`${summary.updatedToday || 0} mirrored records changed today`}
          icon={Database}
        />
        <div className="border border-slate-200 bg-white p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Net today</p>
          <p className={`mt-2 text-2xl font-semibold ${netTone}`}>{formatMoney(netToday)}</p>
          <p className="mt-3 text-sm text-slate-600">
            {summary.moneyInCount || 0} money-in items, {summary.moneyOutCount || 0} money-out items
          </p>
        </div>
        <StatCell
          label="Review today"
          value={cleanupToday}
          detail={`${summary.missingReceiptsToday || 0} receipts, ${summary.suspiciousToday || 0} suspicious`}
          icon={AlertTriangle}
        />
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <div className="border border-slate-200 bg-slate-50 p-3">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Missing data</p>
          <p className="mt-2 text-lg font-semibold text-slate-950">{summary.missingDataToday || 0}</p>
        </div>
        <div className="border border-slate-200 bg-slate-50 p-3">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Unassigned jobs</p>
          <p className="mt-2 text-lg font-semibold text-slate-950">{summary.unassignedJobsToday || 0}</p>
        </div>
        <div className="border border-slate-200 bg-slate-50 p-3">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Last sync</p>
          <p className="mt-2 text-sm font-semibold text-slate-950">{formatDateTime(lastSync)}</p>
        </div>
      </div>
    </section>
  );
}

function CashPositionSnapshot({ cashPosition = {}, reports = [] }) {
  const refreshedAt = cashPosition.refreshedAt || reports[0]?.createdAt;
  return (
    <section className="border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">Cash and Aging Snapshot</h3>
          <p className="mt-1 text-sm text-slate-600">Latest QuickBooks report snapshots for cash, AR, AP, and balance-sheet context.</p>
        </div>
        <Pill tone={refreshedAt ? statusTone("completed") : statusTone("pending")}>
          {refreshedAt ? `Refreshed ${formatDateTime(refreshedAt)}` : "No reports yet"}
        </Pill>
      </div>
      <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <StatCell label="Cash / bank" value={formatMoney(cashPosition.cashAndBank)} detail="Balance Sheet cash or Cash Flow ending cash" icon={CircleDollarSign} />
        <StatCell label="AR aging" value={formatMoney(cashPosition.totalReceivables)} detail="Open customer receivables from aging report" icon={FileText} />
        <StatCell label="AP aging" value={formatMoney(cashPosition.totalPayables)} detail="Open vendor payables from aging report" icon={WalletCards} />
        <StatCell label="Cash change" value={formatMoney(cashPosition.netCashChange)} detail="Net period movement from Cash Flow" icon={TrendingUp} />
      </div>
    </section>
  );
}

function LineCoveragePanel({ lineCoverage = {}, booksConfiguration = {} }) {
  const missingTotal = (lineCoverage.missingAccount || 0) +
    (lineCoverage.missingItem || 0) +
    (lineCoverage.missingCustomer || 0) +
    (lineCoverage.missingClass || 0) +
    (lineCoverage.missingDepartment || 0) +
    (lineCoverage.missingTaxCode || 0);

  return (
    <section className="border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">Line-Item Coverage</h3>
          <p className="mt-1 text-sm text-slate-600">Job costing depends on line-level account, item, customer/project, class, location, tax, and billable status coverage.</p>
        </div>
        <Pill tone={missingTotal ? statusTone("pending") : statusTone("completed")}>{missingTotal} gaps</Pill>
      </div>
      <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <StatCell label="Mirrored lines" value={lineCoverage.lineCount || 0} detail={`${formatMoney(lineCoverage.lineAmount)} indexed line amount`} icon={ListTree} />
        <StatCell label="Missing account" value={lineCoverage.missingAccount || 0} detail="Lines without account/category reference" icon={CircleDollarSign} />
        <StatCell label="Missing item" value={lineCoverage.missingItem || 0} detail={booksConfiguration.itemsEnabled === false ? "Items disabled in preferences" : "Product/service detail missing"} icon={Database} />
        <StatCell label="Missing job" value={lineCoverage.missingCustomer || 0} detail="Lines without customer/project reference" icon={Building2} />
        <StatCell label="Missing class" value={lineCoverage.missingClass || 0} detail={booksConfiguration.classesEnabled === false ? "Class tracking disabled" : "Class/division detail missing"} icon={Building2} />
        <StatCell label="Missing location" value={lineCoverage.missingDepartment || 0} detail={booksConfiguration.locationsEnabled === false ? "Location tracking disabled" : "Department/location detail missing"} icon={Users} />
        <StatCell label="Missing tax code" value={lineCoverage.missingTaxCode || 0} detail="Tax treatment needs human review" icon={ShieldCheck} />
        <StatCell label="Missing billable" value={lineCoverage.missingBillableStatus || 0} detail="Billable status not set on line" icon={ClipboardCheck} />
      </div>
    </section>
  );
}

function SuspiciousChargesPanel({ signals = {}, summary = {}, onOpenTransactions }) {
  const reviewCount = (
    (signals.flaggedCount || 0) +
    (signals.duplicateCandidateCount || 0) +
    (signals.highAmountCount || 0) +
    (signals.roundAmountCount || 0) +
    (signals.weekendCount || 0) +
    (signals.journalEntryReviewCount || 0)
  );

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Suspicious Charge Signals</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              Rule-based review signals from mirrored QuickBooks transactions. These flags do not change the ledger; they route records to human review, receipts, job mapping, or accountant handoff.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenTransactions?.({ attention: "suspicious", entityType: "" })}
            className="inline-flex min-h-9 items-center gap-2 border border-[#D1B064] bg-[#FFF8E5] px-3 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2]"
          >
            <Search className="h-4 w-4" />
            Open flagged feed
          </button>
        </div>
      </section>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <StatCell label="Flagged by review" value={signals.flaggedCount || summary.suspiciousTransactions || 0} detail="Marked flagged or needs review" icon={AlertTriangle} />
        <StatCell label="Duplicate candidates" value={signals.duplicateCandidateCount || 0} detail="Same party, date, and amount" icon={ClipboardCheck} />
        <StatCell label="Large charges" value={signals.highAmountCount || 0} detail="Transactions at or above $1,000" icon={CircleDollarSign} />
        <StatCell label="Round charges" value={signals.roundAmountCount || 0} detail="Round-number charges at or above $100" icon={CircleDollarSign} />
        <StatCell label="Weekend activity" value={signals.weekendCount || 0} detail="Transaction dates on Saturday or Sunday" icon={Activity} />
        <StatCell label="Receipt risk" value={signals.receiptRiskCount || 0} detail="Missing or required receipts" icon={Paperclip} />
        <StatCell label="Unassigned cost risk" value={signals.unassignedRiskCount || 0} detail="Job-cost transactions without project assignment" icon={Building2} />
        <StatCell label="Journal review" value={signals.journalEntryReviewCount || 0} detail="Large manual adjustments need accountant context" icon={FileText} />
      </div>
      <section className="border border-slate-200 bg-white p-5">
        <h4 className="font-semibold text-slate-950">Review posture</h4>
        <p className="mt-2 text-sm text-slate-600">
          {reviewCount
            ? `${reviewCount} suspicious signals are active. Clear false positives only after checking receipt, job, vendor/customer, account, and memo context.`
            : "No suspicious signals are currently active in the local mirror. Refresh imports and reports before month-end close."}
        </p>
      </section>
    </div>
  );
}

function MissingDataPanel({ signals = {}, lineCoverage = {}, booksConfiguration = {}, onOpenTransactions }) {
  const missingLineFields = (
    (lineCoverage.missingAccount || 0) +
    (lineCoverage.missingItem || 0) +
    (lineCoverage.missingCustomer || 0) +
    (lineCoverage.missingClass || 0) +
    (lineCoverage.missingDepartment || 0) +
    (lineCoverage.missingTaxCode || 0) +
    (lineCoverage.missingBillableStatus || 0)
  );

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Missing Data Cleanup</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              Field-level cleanup for transaction headers and line items. This is the work that makes receipts, job costing, margin, tax review, and accountant handoff reliable.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenTransactions?.({ attention: "missing_data", entityType: "" })}
            className="inline-flex min-h-9 items-center gap-2 border border-[#D1B064] bg-[#FFF8E5] px-3 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2]"
          >
            <Search className="h-4 w-4" />
            Open cleanup feed
          </button>
        </div>
      </section>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <StatCell label="Missing vendor" value={signals.missingVendor || 0} detail="AP-side transactions without vendor reference" icon={WalletCards} />
        <StatCell label="Missing customer" value={signals.missingCustomer || 0} detail="AR-side transactions without customer/project reference" icon={Users} />
        <StatCell label="Unassigned jobs" value={signals.unassignedJobs || 0} detail="Job-cost transactions without local project link" icon={Building2} />
        <StatCell label="Missing account" value={signals.missingAccount || lineCoverage.missingAccount || 0} detail="Header or line account context missing" icon={ListTree} />
        <StatCell label="Missing payment method" value={signals.missingPaymentMethod || 0} detail="Payments and purchases missing method" icon={WalletCards} />
        <StatCell label="Missing memo" value={signals.missingMemo || 0} detail="No memo or private note" icon={FileText} />
        <StatCell label="Missing employee" value={signals.missingEmployee || 0} detail="Employee/cardholder context absent where expected" icon={Users} />
        <StatCell label="Line field gaps" value={missingLineFields} detail="Item, class, location, tax, billable, or customer gaps" icon={Database} />
      </div>
      <LineCoveragePanel lineCoverage={lineCoverage} booksConfiguration={booksConfiguration} />
    </div>
  );
}

function ExceptionRulesPanel({ rulesState = {}, permissions = {}, busyAction, onAction, onOpenTransactions }) {
  const [draft, setDraft] = useState({
    name: "",
    description: "",
    entityTypesText: "Bill, Purchase",
    conditionText: "{\n  \"signal\": \"missing_receipt\",\n  \"amountMin\": 50\n}",
    severity: "medium",
    action: "review",
    enabled: true,
  });
  const [formError, setFormError] = useState("");
  const rules = rulesState.rules || [];
  const matches = rulesState.matches || [];
  const canEdit = Boolean(permissions.canEditMappings);

  function applyTemplate(template) {
    setDraft({
      name: template.name,
      description: template.description,
      entityTypesText: template.entityTypes.join(", "),
      conditionText: JSON.stringify(template.condition, null, 2),
      severity: template.severity,
      action: template.action,
      enabled: true,
    });
    setFormError("");
  }

  function payloadFromDraft(extra = {}) {
    const condition = JSON.parse(draft.conditionText || "{}");
    if (!condition || Array.isArray(condition) || typeof condition !== "object") {
      throw new Error("Condition must be a JSON object.");
    }
    return {
      name: draft.name.trim(),
      description: draft.description.trim(),
      entityTypes: draft.entityTypesText.split(",").map((value) => value.trim()).filter(Boolean),
      condition,
      severity: draft.severity,
      action: draft.action,
      enabled: draft.enabled,
      ...extra,
    };
  }

  async function submitRule(event) {
    event.preventDefault();
    setFormError("");
    if (!draft.name.trim()) {
      setFormError("Rule name is required.");
      return;
    }
    let payload;
    try {
      payload = payloadFromDraft();
    } catch (parseError) {
      setFormError(parseError.message);
      return;
    }
    const saved = await onAction("saveExceptionRule", "/api/dashboard/accounting/exception-rules", payload);
    if (saved) {
      setDraft((current) => ({ ...current, name: "", description: "" }));
    }
  }

  async function toggleRule(rule) {
    await onAction(`toggleRule:${rule.id}`, "/api/dashboard/accounting/exception-rules", {
      id: rule.id,
      name: rule.name,
      description: rule.description || "",
      entityTypes: rule.entityTypes || [],
      condition: rule.condition || {},
      severity: rule.severity || "medium",
      action: rule.action || "review",
      enabled: !rule.enabled,
    });
  }

  async function reviewMatch(match, status) {
    const labels = {
      resolved: "Resolved from exception queue.",
      rejected: "Rejected as not applicable from exception queue.",
      sent_to_accountant: "Sent to accountant review from exception queue.",
    };
    await onAction(`exception:${status}:${match.id}`, "/api/dashboard/accounting/exception-matches", {
      ruleId: match.ruleId,
      transactionId: match.transactionId,
      status,
      note: labels[status] || "Updated from exception queue.",
    });
  }

  return (
    <section className="border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">Exception Rules</h3>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Configurable local rules organize cleanup work before close. Rules route exceptions to review, receipt collection, job assignment, approval, or accountant handoff.
          </p>
        </div>
        <Pill tone={rulesState.enabledRules ? statusTone("pending") : ""}>{rulesState.enabledRules || 0} enabled</Pill>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        <StatCell label="Rules" value={rulesState.totalRules || 0} detail="Configured exception definitions" icon={ListTree} />
        <StatCell label="Open matches" value={rulesState.openMatches || 0} detail="Rule-driven exceptions needing review" icon={AlertTriangle} />
        <StatCell label="Resolved" value={rulesState.resolvedMatches || 0} detail="Reviewer-cleared matches" icon={CheckCircle2} />
        <StatCell label="Accountant" value={rulesState.sentToAccountantMatches || rulesState.accountantRules || 0} detail="Matches routed to handoff" icon={FileText} />
        <StatCell label="Approval" value={rulesState.approvalRules || 0} detail="Rules requiring writeback review" icon={ClipboardCheck} />
      </div>

      <div className="mt-5 overflow-x-auto border border-slate-200">
        {!matches.length ? (
          <div className="p-4 text-sm text-slate-600">No open rule matches. Refresh QuickBooks data or add rules to populate this queue.</div>
        ) : (
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Exception</th>
                <th className="px-4 py-3">Transaction</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {matches.map((match) => (
                <AccountingRecordRow record={match} transactionId={match.transactionId} key={match.id}>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill tone={match.severity === "critical" || match.severity === "high" ? statusTone("failed") : ""}>{match.severity}</Pill>
                      <Pill>{match.action}</Pill>
                    </div>
                    <p className="mt-2 font-semibold text-slate-950">{match.ruleName}</p>
                    <p className="mt-1 text-xs text-slate-500">{match.description || match.signal}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <p className="font-medium text-slate-950">{match.entityType} {match.docNumber || match.qboId}</p>
                    <p className="mt-1 text-xs text-slate-500">{match.vendorName || match.customerName || match.qboId || "QuickBooks transaction"} / {formatDate(match.txnDate)}</p>
                  </td>
                  <td className="px-4 py-3 font-semibold text-slate-950">{formatMoney(match.totalAmount || match.openBalance)}</td>
                  <td className="px-4 py-3"><Pill tone={statusTone(match.status)}>{match.status}</Pill></td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenTransactions?.({ entityType: match.entityType, attention: "" })}
                        className="min-h-8 border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700"
                      >
                        Transactions
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === `exception:resolved:${match.id}`}
                        onClick={() => reviewMatch(match, "resolved")}
                        className="min-h-8 border border-emerald-200 bg-emerald-50 px-2 text-xs font-semibold text-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === `exception:rejected:${match.id}`}
                        onClick={() => reviewMatch(match, "rejected")}
                        className="min-h-8 border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === `exception:sent_to_accountant:${match.id}`}
                        onClick={() => reviewMatch(match, "sent_to_accountant")}
                        className="min-h-8 border border-amber-200 bg-amber-50 px-2 text-xs font-semibold text-amber-900 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Accountant
                      </button>
                    </div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        )}
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        {EXCEPTION_RULE_TEMPLATES.map((template) => (
          <button
            key={template.id}
            type="button"
            disabled={!canEdit}
            onClick={() => applyTemplate(template)}
            className="min-h-9 border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {template.name}
          </button>
        ))}
      </div>

      <form className="mt-5 grid gap-3 xl:grid-cols-4" onSubmit={submitRule}>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Name
          <input className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} placeholder="Missing receipt over $50" />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Severity
          <SiteSelect className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.severity} onChange={(event) => setDraft((current) => ({ ...current, severity: event.target.value }))}>
            {EXCEPTION_RULE_SEVERITY_OPTIONS.map((severity) => <option key={severity} value={severity}>{severity}</option>)}
          </SiteSelect>
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Action
          <SiteSelect className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.action} onChange={(event) => setDraft((current) => ({ ...current, action: event.target.value }))}>
            {EXCEPTION_RULE_ACTION_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </SiteSelect>
        </label>
        <label className="flex min-h-10 items-end gap-2 text-sm font-medium text-slate-700">
          <span className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft((current) => ({ ...current, enabled: event.target.checked }))} />
            Enabled
          </span>
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700 xl:col-span-2">
          Entity types
          <input className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.entityTypesText} onChange={(event) => setDraft((current) => ({ ...current, entityTypesText: event.target.value }))} placeholder="Bill, Purchase, Invoice" />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700 xl:col-span-2">
          Description
          <input className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} placeholder="What this rule routes and why" />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700 xl:col-span-4">
          Condition JSON
          <textarea className="min-h-28 border border-slate-200 p-3 font-mono text-xs" value={draft.conditionText} onChange={(event) => setDraft((current) => ({ ...current, conditionText: event.target.value }))} />
        </label>
        {formError ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900 xl:col-span-4">{formError}</div> : null}
        <div className="xl:col-span-4">
          <button
            type="submit"
            disabled={!canEdit || busyAction === "saveExceptionRule"}
            className="inline-flex min-h-10 items-center gap-2 border border-[#D1B064] bg-[#FFF8E5] px-4 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "saveExceptionRule" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Save rule
          </button>
        </div>
      </form>

      <div className="mt-5 overflow-x-auto border border-slate-200">
        {!rules.length ? (
          <div className="p-4 text-sm text-slate-600">No exception rules configured yet. Start from a template or create a custom rule.</div>
        ) : (
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Rule</th>
                <th className="px-4 py-3">Scope</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Updated</th>
                <th className="px-4 py-3">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rules.map((rule) => (
                <AccountingRecordRow record={{ ...rule, entityType:"@rule", qboId:rule.id, displayName:rule.name }} key={rule.id}>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill tone={rule.severity === "critical" || rule.severity === "high" ? statusTone("failed") : ""}>{rule.severity}</Pill>
                      <span className="font-semibold text-slate-950">{rule.name}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{rule.description || payloadPreview(rule.condition)}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{rule.entityTypes?.length ? rule.entityTypes.join(", ") : "All transactions"}</td>
                  <td className="px-4 py-3 text-slate-700">{rule.action}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(rule.updatedAt)}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      disabled={!canEdit || busyAction === `toggleRule:${rule.id}`}
                      onClick={() => toggleRule(rule)}
                      className="min-h-8 border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {rule.enabled ? "Enabled" : "Disabled"}
                    </button>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        )}
      </div>
    </section>
  );
}

function attentionTone(kind) {
  if (["overdue_bill", "overdue_invoice", "approved_writeback", "negative_margin"].includes(kind)) return statusTone("failed");
  if (["bill_due_soon", "writeback_action"].includes(kind)) return statusTone("pending");
  if (["missing_receipt", "unassigned_job", "suspicious_charge", "open_vendor_credit", "unapplied_payment", "estimate_not_invoiced"].includes(kind)) return "border-amber-200 bg-amber-50 text-amber-900";
  return "";
}

function AttentionQueuePanel({ items = [], onFilterTransactions, onOpenApprovals, embedded = false }) {
  if (!items.length) {
    if (embedded) return <p className="border-y border-slate-200 py-2 text-sm text-slate-600"><strong className="mr-2 text-slate-800">Review queue</strong>No items to review.</p>;
    return <EmptyState title="No urgent books cleanup queued" body="Run a fresh import, CDC sweep, and report refresh to confirm there are no overdue bills, overdue invoices, missing receipts, suspicious charges, unassigned jobs, or writebacks waiting." />;
  }

  return (
    <section className="border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">{embedded ? "Review queue" : "What Needs Attention"}</h3>
          {!embedded && <p className="mt-1 text-sm text-slate-600">Prioritized cleanup queue from mirrored QuickBooks transactions, approvals, receipts, job links, and due dates.</p>}
        </div>
        <Pill tone={items.length ? statusTone("pending") : statusTone("completed")}>{items.length} open</Pill>
      </div>

      <div className="mt-4 divide-y divide-slate-100 border border-slate-200">
        {items.slice(0, 12).map((item) => (
          <div key={item.id} className="grid gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_140px_110px_auto] lg:items-center">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone={attentionTone(item.kind)}>{item.title}</Pill>
                {item.entityType ? <Pill>{item.entityType}</Pill> : null}
              </div>
              <p className="mt-2 font-medium text-slate-950">{item.detail || item.qboId || "QuickBooks item"}</p>
              <p className="mt-1 text-xs text-slate-500">
                {[item.qboId ? `QBO ${item.qboId}` : null, item.dueDate ? `Due ${item.dueDate}` : null, item.status].filter(Boolean).join(" / ")}
              </p>
            </div>
            <div className="text-sm font-semibold text-slate-950">{item.amount ? formatMoney(item.amount) : "No amount"}</div>
            <div className="text-sm text-slate-600">Priority {item.priority}</div>
            <div className="flex justify-start gap-2 lg:justify-end">
              {item.approvalId ? (
                <button
                  type="button"
                  onClick={onOpenApprovals}
                  className="min-h-8 border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700"
                >
                  Approvals
                </button>
              ) : null}
              {item.transactionId ? (
                <button
                  type="button"
                  onClick={() => onFilterTransactions?.(item.kind)}
                  className="min-h-8 border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700"
                >
                  Transactions
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function reportMetricText(snapshot) {
  const metrics = snapshot?.summary?.metrics || {};
  const reportName = snapshot?.reportName;
  if (reportName === "ProfitAndLoss") return `Net income ${formatMoney(metrics.netIncome)}`;
  if (reportName === "BalanceSheet") return `Assets ${formatMoney(metrics.totalAssets)}`;
  if (reportName === "CashFlow") return `Ending cash ${formatMoney(metrics.cashAtEnd)}`;
  if (reportName === "AgedReceivables") return `Receivables ${formatMoney(metrics.totalReceivables)}`;
  if (reportName === "AgedReceivableDetail") return `Receivables ${formatMoney(metrics.total)}`;
  if (reportName === "AgedPayables") return `Payables ${formatMoney(metrics.totalPayables)}`;
  if (reportName === "AgedPayableDetail") return `Payables ${formatMoney(metrics.total)}`;
  if (["CustomerBalance", "CustomerBalanceDetail", "CustomerIncome", "CustomerSales"].includes(reportName)) {
    return `Customer total ${formatMoney(metrics.total)}`;
  }
  if (["VendorBalance", "VendorBalanceDetail", "VendorExpenses"].includes(reportName)) {
    return `Vendor total ${formatMoney(metrics.total)}`;
  }
  if (["ItemSales", "InventoryValuationSummary", "InventoryValuationDetail"].includes(reportName)) {
    return `Item total ${formatMoney(metrics.total)}`;
  }
  return `${snapshot?.summary?.rowCount || 0} rows`;
}

function ReportsPanel({ snapshot, busyAction, onAction }) {
  const [reportId,setReportId]=useState(null);
  if(reportId) return <AccountingReport id={reportId} onClose={()=>setReportId(null)}/>;
  const reports = snapshot?.reportSnapshots || [];
  const connected = snapshot?.connection?.status === "connected" && !snapshot?.connection?.disconnectedAt;

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">QuickBooks Reports</h3>
            <p className="mt-1 text-sm text-slate-600">Refresh read-only report snapshots for financial statements, AR/AP aging, sales, job-costing, inventory, accountant review, and tax cleanup.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {REPORT_REFRESH_GROUPS.map((group, index) => {
              const actionId = `refreshReports:${group.id}`;
              return (
                <button
                  key={group.id}
                  type="button"
                  disabled={!connected || busyAction === actionId}
                  onClick={() => onAction(actionId, "/api/dashboard/accounting/reports", {
                    reportTypes: index === 0 ? DEFAULT_REPORT_TYPES : group.reportTypes,
                    accountingMethod: "Accrual",
                  })}
                  className={`inline-flex min-h-9 items-center gap-2 border px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                    index === 0
                      ? "border-slate-900 bg-slate-950 text-white"
                      : "border-slate-300 bg-white text-slate-800"
                  }`}
                >
                  {busyAction === actionId ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                  {group.label}
                </button>
              );
            })}
            <button
              type="button"
              disabled={!connected || busyAction === "queueCloseReports"}
              onClick={() => onAction("queueCloseReports", "/api/dashboard/accounting/reports", {
                reportTypes: CLOSE_PACKET_REPORT_TYPES,
                accountingMethod: "Accrual",
                executeNow: false,
              })}
              className="inline-flex min-h-9 items-center gap-2 border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyAction === "queueCloseReports" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Activity className="h-4 w-4" />}
              Queue close reports
            </button>
          </div>
        </div>
      </section>
      <CashPositionSnapshot cashPosition={snapshot?.cashPosition || {}} reports={reports} />
      {reports.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Report</th>
                <th className="px-4 py-3">Range</th>
                <th className="px-4 py-3">Basis</th>
                <th className="px-4 py-3">Signal</th>
                <th className="px-4 py-3">Refreshed</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((report) => (
                <AccountingRecordRow record={{ ...report, entityType:"@report", qboId:report.id, displayName:report.reportName }} key={report.id} className="border-b border-slate-100">
                  <td className="px-4 py-3 font-medium text-slate-950"><button onClick={()=>setReportId(report.id)}>{report.summary?.title || report.reportName}</button></td>
                  <td className="px-4 py-3 text-slate-600">{report.startDate || "Start"} to {report.endDate || "End"}</td>
                  <td className="px-4 py-3 text-slate-600">{report.accountingMethod || report.summary?.accountingMethod || "Accrual"}</td>
                  <td className="px-4 py-3 font-semibold text-slate-900">{reportMetricText(report)}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(report.createdAt)}{report.stale && <span className="block">Books updated since refresh</span>}</td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No report snapshots yet" body="Connect QuickBooks and refresh reports to populate cash position, AR aging, AP aging, P&L, and balance-sheet summaries." />
      )}
    </div>
  );
}

function AssistantPanel({ snapshot }) {
  const [question, setQuestion] = useState(ASSISTANT_PROMPTS[0]);
  const [briefing, setBriefing] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const summary = snapshot?.summary || {};
  const dailySummary = snapshot?.dailySummary || {};
  const packet = snapshot?.accountantPacket || {};

  async function askAssistant(prompt = question) {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/dashboard/accounting/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: prompt,
          snapshot: projectQboAssistantSnapshot(snapshot),
          snapshotSignature: snapshot?.assistantSnapshotSignature || "",
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to generate Accounting briefing.");
      }
      setQuestion(prompt);
      setBriefing(payload.briefing);
    } catch (askError) {
      setError(String(askError?.message || "Unable to generate Accounting briefing."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-[#8C6D1F]" />
              <h3 className="text-lg font-semibold text-slate-950">Books Assistant</h3>
            </div>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              Summarizes mirrored QuickBooks data, cleanup status, receipts, margins, reports, and approvals. It does not make tax, legal, CPA, or autonomous writeback decisions.
            </p>
          </div>
          <Pill tone={briefing ? statusTone("completed") : ""}>{briefing ? briefing.topic : "Ready"}</Pill>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          {ASSISTANT_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={loading}
              onClick={() => askAssistant(prompt)}
              className="min-h-9 border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:border-slate-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {prompt}
            </button>
          ))}
        </div>

        <form
          className="mt-4 grid gap-3 lg:grid-cols-[minmax(220px,1fr)_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            askAssistant(question);
          }}
        >
          <input
            className="min-h-11 border border-slate-200 px-3 text-sm"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="Ask about receipts, cash, job costing, approvals, vendors, or close readiness"
          />
          <button
            type="submit"
            disabled={loading || !question.trim()}
            className="inline-flex min-h-11 items-center gap-2 border border-[#D1B064] bg-[#FFF8E5] px-4 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
            Ask
          </button>
        </form>

        {error ? <div className="mt-4 border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

        {briefing ? (
          <div className="mt-5 border border-slate-200 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#8C6D1F]">Briefing</p>
            <p className="mt-3 text-sm leading-6 text-slate-800">{briefing.answer}</p>
            <div className="mt-4 grid gap-2 md:grid-cols-2">
              {briefing.actions?.map((action) => (
                <div key={action} className="flex gap-2 border border-slate-200 px-3 py-2 text-sm text-slate-700">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{action}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <EmptyState title="No briefing generated yet" body="Choose a prompt or ask a cleanup question to generate a read-only Accounting briefing from mirrored QuickBooks data." />
        )}
      </section>

      <section className="border border-slate-200 bg-white p-5">
        <h3 className="text-lg font-semibold text-slate-950">Current Signals</h3>
        <div className="mt-4 space-y-3 text-sm text-slate-700">
          <p className="flex items-center justify-between border border-slate-200 p-3"><span>Mirrored transactions</span><strong>{summary.totalTransactions || 0}</strong></p>
          <p className="flex items-center justify-between border border-slate-200 p-3"><span>Txn dated today</span><strong>{dailySummary.transactionsToday || 0}</strong></p>
          <p className="flex items-center justify-between border border-slate-200 p-3"><span>Needs attention</span><strong>{(summary.missingReceipts || 0) + (summary.missingData || 0) + (summary.suspiciousTransactions || 0)}</strong></p>
          <p className="flex items-center justify-between border border-slate-200 p-3"><span>Pending writebacks</span><strong>{summary.pendingWriteback || 0}</strong></p>
          <p className="flex items-center justify-between border border-slate-200 p-3"><span>Packet readiness</span><strong>{packet.readinessScore ?? 0}%</strong></p>
          <p className="flex items-center justify-between border border-slate-200 p-3"><span>Indexed margin</span><strong>{formatMoney(summary.projectedMargin)}</strong></p>
        </div>
        {briefing?.guardrails?.length ? (
          <div className="mt-4 space-y-2">
            {briefing.guardrails.map((guardrail) => (
              <p key={guardrail} className="border border-slate-200 px-3 py-2 text-sm text-slate-600">{guardrail}</p>
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function EntityBrowser({ entityType, title, body, primaryLabel = "Name" }) {
  const [rows, setRows] = useState([]);
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadEntities = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("entityType", entityType);
      params.set("limit", "25");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (includeInactive) params.set("includeInactive", "1");
      const response = await fetch(`/api/dashboard/accounting/entities?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || `Unable to load ${entityType} records.`);
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || `Unable to load ${entityType} records.`));
    } finally {
      setLoading(false);
    }
  }, [entityType, includeInactive, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadEntities({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadEntities, revision]);

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">{title}</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">{body}</p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(220px,1fr)_180px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${entityType.toLowerCase()} records`}
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(event) => setIncludeInactive(event.target.checked)}
            />
            Include inactive
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">{primaryLabel}</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Contact</th>
                <th className="px-4 py-3 text-right">Balance</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Updated</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={entityType} key={`${row.entityType}:${row.qboId}`} className="border-b border-slate-100">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.name || row.qboId}</div>
                    <div className="text-xs text-slate-500">{row.fullyQualifiedName || `QBO ${row.qboId}`}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">{row.type || row.entityType}</td>
                  <td className="px-4 py-3 text-slate-600">{row.email || row.phone || "None"}</td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-950">{formatMoney(row.balance)}</td>
                  <td className="px-4 py-3"><Pill tone={row.active ? statusTone("completed") : statusTone("blocked")}>{row.active ? "active" : "inactive"}</Pill></td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(row.lastUpdatedTime)}</td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title={`No ${entityType} records indexed yet`} body="Run the QuickBooks import to populate this workspace from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadEntities({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function AccountInsightsPanel({ initialType = "", accountSubType = "" } = {}) {
  const [rows, setRows] = useState([]);
  const [accountTypes, setAccountTypes] = useState([]);
  const [localCategories, setLocalCategories] = useState([]);
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [accountType, setAccountType] = useState(initialType);
  const [localCategory, setLocalCategory] = useState("");
  const [usageFilter, setUsageFilter] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadAccounts = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (accountSubType) params.set("accountSubType", accountSubType);
      if (accountType) params.set("accountType", accountType);
      if (localCategory) params.set("localCategory", localCategory);
      if (usageFilter) params.set("usageFilter", usageFilter);
      if (includeInactive) params.set("includeInactive", "1");
      const response = await fetch(`/api/dashboard/accounting/accounts?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks accounts.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));

      setAccountTypes(payload.accountTypes || []);
      setLocalCategories(payload.localCategories || []);
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks accounts."));
    } finally {
      setLoading(false);
    }
  }, [accountSubType, accountType, includeInactive, localCategory, search, usageFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadAccounts({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadAccounts, revision]);

  return (
    <div className="space-y-4">
      <section aria-label="Filters" className="px-4">
        <div className="grid gap-3 xl:grid-cols-[minmax(220px,1fr)_190px_190px_210px_170px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search account, subtype, QBO id, or local category"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={accountType} onChange={(event) => setAccountType(event.target.value)}>
            <option value="">All types</option>
            {accountTypes.map((type) => <option key={type} value={type}>{type}</option>)}
          </SiteSelect>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={localCategory} onChange={(event) => setLocalCategory(event.target.value)}>
            <option value="">All categories</option>
            {localCategories.map((category) => <option key={category} value={category}>{category}</option>)}
          </SiteSelect>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={usageFilter} onChange={(event) => setUsageFilter(event.target.value)}>
            {ACCOUNT_USAGE_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3 text-sm text-slate-700">
            <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} />
            Include inactive
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Account type</th>
                <th className="px-4 py-3">Detail type</th>
                <th className="px-4 py-3 text-right">QuickBooks balance</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={"Account"} key={`Account:${row.qboId}`} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.name || row.qboId}</div>
                    <div className="text-xs text-slate-500">{row.fullyQualifiedName || `QBO ${row.qboId}`}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.accountType || "Unclassified"}</div>
                    </td>
                  <td className="px-4 py-3">{row.accountSubType || "—"}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-950">{formatMoney(row.balance)}</td>
                  <td className="px-4 py-3">
                    <Pill tone={row.active ? statusTone("completed") : statusTone("blocked")}>{row.active ? "active" : "inactive"}</Pill>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks accounts indexed yet" body="Run the QuickBooks import to populate account intelligence from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadAccounts({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function CustomerProjectsPanel() {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadCustomers = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (projectFilter) params.set("projectFilter", projectFilter);
      if (includeInactive) params.set("includeInactive", "1");
      const response = await fetch(`/api/dashboard/accounting/customers?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks customers and projects.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks customers and projects."));
    } finally {
      setLoading(false);
    }
  }, [includeInactive, projectFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadCustomers({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadCustomers, revision]);

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Customers / Projects</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              Review QuickBooks customers and sub-customers with open invoices, payments, estimates, job-cost expenses, receipt evidence, local job links, and margin cleanup signals.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <StatCell label="Open invoices" value={summary.openInvoices || 0} detail={`${summary.overdueInvoices || 0} overdue`} icon={FileText} />
          <StatCell label="Mapped jobs" value={summary.withLocalJobs || 0} detail={`${summary.needsJobLinks || 0} need confirmed links`} icon={Building2} />
          <StatCell label="Estimates" value={summary.estimates || 0} detail="Open project proposal context" icon={ClipboardCheck} />
          <StatCell label="Receipt gaps" value={summary.missingReceipts || 0} detail="Customer/project costs missing evidence" icon={Paperclip} />
          <StatCell label="Margin" value={formatMoney(summary.margin || 0)} detail={`${formatMoney(summary.revenue || 0)} revenue / ${formatMoney(summary.costs || 0)} costs`} icon={TrendingUp} />
        </div>

        <div className="mt-5 grid gap-3 xl:grid-cols-[minmax(220px,1fr)_230px_170px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search customer, project, email, phone, QBO id, or local job id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}>
            {CUSTOMER_PROJECT_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3 text-sm text-slate-700">
            <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} />
            Include inactive
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Customer / Project</th>
                <th className="px-4 py-3 text-right">AR</th>
                <th className="px-4 py-3">Sales</th>
                <th className="px-4 py-3">Costs / Margin</th>
                <th className="px-4 py-3">Local Jobs</th>
                <th className="px-4 py-3">Cleanup Signals</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={"Customer"} key={`Customer:${row.qboId}`} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.name || row.qboId}</div>
                    <div className="text-xs text-slate-500">{row.fullyQualifiedName || `QBO ${row.qboId}`}</div>
                    <div className="mt-1 text-xs text-slate-500">{row.email || row.phone || "No billing contact mirrored"}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{formatMoney(row.metrics?.openInvoiceBalance || row.balance || 0)}</div>
                    <div className="text-xs text-slate-500">{row.metrics?.openInvoices || 0} open / {row.metrics?.overdueInvoices || 0} overdue</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{formatMoney(row.metrics?.revenue || 0)} revenue</div>
                    <div className="text-xs text-slate-500">{row.metrics?.payments || 0} payments / {row.metrics?.estimates || 0} estimates</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div className={row.metrics?.margin < 0 ? "font-semibold text-rose-700" : "font-semibold text-slate-950"}>{formatMoney(row.metrics?.margin || 0)}</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.metrics?.costs || 0)} costs / {row.metrics?.expenses || 0} expense refs</div>
                  </td>
                  <td className="px-4 py-3">
                    {row.localJobs?.length ? (
                      <div className="space-y-1">
                        {row.localJobs.slice(0, 3).map((job) => (
                          <div key={`${row.qboId}:${job.localJobId}`} className="text-xs text-slate-700">
                            <span className="font-semibold">{job.localJobId}</span>
                            {job.mappingConfidence ? <span className="text-slate-500"> / {Number(job.mappingConfidence)}%</span> : null}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-sm text-slate-500">No confirmed local job</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["negative_margin", "overdue_invoices", "suspicious_activity"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={row.active ? statusTone("completed") : statusTone("blocked")}>{row.active ? "active" : "inactive"}</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.metrics?.lastActivityAt || row.lastUpdatedTime)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks customers or projects indexed yet" body="Run the QuickBooks import to populate customer, project, invoice, estimate, payment, and job-cost visibility from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadCustomers({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function VendorPayablesPanel({ embedded = false } = {}) {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [vendorFilter, setVendorFilter] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadVendors = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (vendorFilter) params.set("vendorFilter", vendorFilter);
      if (includeInactive) params.set("includeInactive", "1");
      const response = await fetch(`/api/dashboard/accounting/vendors?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks vendors.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks vendors."));
    } finally {
      setLoading(false);
    }
  }, [includeInactive, search, vendorFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadVendors({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadVendors, revision]);

  return (
    <div className="space-y-4">
      <section className={`border border-slate-200 bg-white ${embedded ? "p-3" : "p-5"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Vendors / Payables</h3>
            {!embedded && (<p className="mt-1 max-w-3xl text-sm text-slate-600">
              Review QuickBooks vendors by spend, open bills, due dates, purchases, purchase orders, credits, receipt gaps, job assignment, suspicious activity, and duplicate candidates.
            </p>)}
          </div>
        </div>

        {!embedded && (
          <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            <StatCell label="Open AP" value={formatMoney(summary.openBillBalance || 0)} detail={`${summary.openBills || 0} bills / ${summary.overdueBills || 0} overdue`} icon={WalletCards} />
            <StatCell label="30-day spend" value={formatMoney(summary.last30Spend || 0)} detail={`${formatMoney((summary.last30Spend || 0) - (summary.prior30Spend || 0))} vs prior 30`} icon={TrendingUp} />
            <StatCell label="Missing receipts" value={summary.missingReceipts || 0} detail="Purchase-side vendor records needing evidence" icon={Paperclip} />
            <StatCell label="Unassigned jobs" value={summary.unassignedJobs || 0} detail={`${summary.withJobUsage || 0} vendors have job usage`} icon={Building2} />
            <StatCell label="Risk flags" value={(summary.suspicious || 0) + (summary.duplicateCandidates || 0)} detail={`${summary.duplicateCandidates || 0} duplicate candidates`} icon={AlertTriangle} />
          </div>
        )}

        <div className={`grid gap-2 ${embedded ? "mt-2" : "mt-5"} xl:grid-cols-[minmax(220px,1fr)_230px_170px]`}>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search vendor, email, phone, or QBO id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={vendorFilter} onChange={(event) => setVendorFilter(event.target.value)}>
            {VENDOR_PAYABLES_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3 text-sm text-slate-700">
            <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} />
            Include inactive
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Vendor</th>
                <th className="px-4 py-3 text-right">Open AP</th>
                <th className="px-4 py-3">Spend</th>
                <th className="px-4 py-3">Purchasing</th>
                <th className="px-4 py-3">Cleanup</th>
                <th className="px-4 py-3">Signals</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={"Vendor"} key={`Vendor:${row.qboId}`} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.name || row.qboId}</div>
                    <div className="text-xs text-slate-500">{row.fullyQualifiedName || `QBO ${row.qboId}`}</div>
                    <div className="mt-1 text-xs text-slate-500">{row.email || row.phone || "No vendor contact mirrored"}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{formatMoney(row.metrics?.openBillBalance || row.balance || 0)}</div>
                    <div className="text-xs text-slate-500">{row.metrics?.openBills || 0} open / {row.metrics?.overdueBills || 0} overdue</div>
                    <div className="text-xs text-slate-500">{row.metrics?.billsDueSoon || 0} due soon</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div className="font-semibold text-slate-950">{formatMoney(row.metrics?.totalSpend || 0)}</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.metrics?.last30Spend || 0)} last 30</div>
                    <div className={row.metrics?.spendTrendAmount > 0 ? "text-xs text-amber-700" : "text-xs text-slate-500"}>
                      {formatMoney(row.metrics?.spendTrendAmount || 0)} trend
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.metrics?.purchaseCount || 0} purchases / {row.metrics?.purchaseOrderCount || 0} POs</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.metrics?.purchaseAmount || 0)} purchases</div>
                    <div className="text-xs text-slate-500">{row.metrics?.vendorCreditCount || 0} credits / {row.metrics?.openCredits || 0} open</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.metrics?.missingReceipts || 0} missing receipts</div>
                    <div className="text-xs text-slate-500">{row.metrics?.receiptEvidenceCount || 0} evidence files</div>
                    <div className="text-xs text-slate-500">{row.metrics?.unassignedJobs || 0} unassigned / {row.metrics?.localJobCount || 0} job refs</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["overdue_bills", "suspicious_activity", "duplicate_candidates"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={row.active ? statusTone("completed") : statusTone("blocked")}>{row.active ? "active" : "inactive"}</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.metrics?.lastActivityAt || row.lastUpdatedTime)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks vendors indexed yet" body="Run the QuickBooks import to populate vendor spend, bills, purchases, credits, receipts, and payables cleanup from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadVendors({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function BooksTransactionGrid({ rows, sales }) {
  const headings = ["Date", "Type", "No.", sales ? "Customer / Project" : "Payee", "Memo", "Amount", "Status"];
  return (
    <AccountingGrid className="min-w-full text-left text-sm">
      <thead><tr>{headings.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{rows.map(row => (
        <AccountingRecordRow key={row.id} record={row} transactionId={row.id}>
          <td>{formatDate(row.txnDate)}</td>
          <td>{row.entityType}</td>
          <td>{row.docNumber || "—"}</td>
          <td>{(sales ? row.customerName : row.vendorName || row.customerName) || "—"}</td>
          <td title={row.memo}>{row.memo || "—"}</td>
          <td className="whitespace-nowrap text-right tabular-nums">{row.totalAmount == null ? "—" : formatMoney(row.totalAmount)}</td>
          <td>{row.paidStatus || "—"}</td>
        </AccountingRecordRow>
      ))}</tbody>
    </AccountingGrid>
  );
}

function SalesReceivablesPanel({ view = "invoices", embedded = false }) {
  const viewConfig = view === "all" ? {title:"Sales transactions"} : SALES_RECEIVABLE_VIEWS[view] || SALES_RECEIVABLE_VIEWS.invoices;
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [dateFrom,setDateFrom]=useState("");
  const [dateTo,setDateTo]=useState("");
  const [entityType,setEntityType]=useState("");
  const [search, setSearch] = useState("");
  const [salesFilter, setSalesFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadSales = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      params.set("view", view);
      if (dateFrom) params.set("dateFrom",dateFrom);
      if (dateTo) params.set("dateTo",dateTo);
      if (entityType) params.set("entityType",entityType);
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (salesFilter) params.set("salesFilter", salesFilter);
      const response = await fetch(`/api/dashboard/accounting/sales?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks sales records.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks sales records."));
    } finally {
      setLoading(false);
    }
  }, [salesFilter, search, view, dateFrom, dateTo, entityType]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadSales({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadSales, revision]);

  return (
    <div className="space-y-4">
      <section className={`border border-slate-200 bg-white ${embedded ? "p-3" : "p-5"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            {!embedded && <h3 className="text-lg font-semibold text-slate-950">{viewConfig.title}</h3>}
            {!embedded && (<p className="mt-1 max-w-3xl text-sm text-slate-600">{viewConfig.body}</p>)}
          </div>
        </div>

        {!embedded && (
          <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            <StatCell label="Total" value={formatMoney(summary.totalAmount || 0)} detail={`${summary.total || 0} records indexed`} icon={CircleDollarSign} />
            <StatCell label="Open AR" value={formatMoney(summary.openBalance || 0)} detail={`${summary.openInvoices || 0} open / ${summary.overdueInvoices || 0} overdue`} icon={FileText} />
            <StatCell label="Estimates" value={summary.openEstimates || summary.estimates || 0} detail="Proposal records needing conversion review" icon={ClipboardCheck} />
            <StatCell label="Payments" value={summary.payments || 0} detail={`${summary.unappliedPayments || 0} unapplied`} icon={RefreshCw} />
            <StatCell label="Cleanup" value={(summary.missingCustomer || 0) + (summary.missingJobLinks || 0) + (summary.lineGaps || 0)} detail="Customer, job, and line gaps" icon={AlertTriangle} />
          </div>
        )}

        {embedded && <div className="flex flex-wrap items-center gap-3 text-sm">
          {(view==="all" || view==="expenses") && <SiteSelect aria-label="Transaction type" value={entityType} onChange={e=>setEntityType(e.target.value)}>
            <option value="">All types</option>
            {['Invoice', 'Estimate', 'Payment', 'SalesReceipt', 'CreditMemo', 'RefundReceipt'].map(type=><option key={type} value={type}>{type.replace(/([a-z])([A-Z])/g,"$1 $2")}</option>)}
          </SiteSelect>}
          <TimecardDateRange accounting fromDay={dateFrom} throughDay={dateTo} setFromDay={setDateFrom} setThroughDay={setDateTo}/>
        </div>}
        <div className={`grid gap-2 ${embedded ? "mt-2" : "mt-5"} xl:grid-cols-[minmax(220px,1fr)_230px]`}>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search customer, document, memo, QBO id, or local job id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={salesFilter} onChange={(event) => setSalesFilter(event.target.value)}>
            {SALES_RECEIVABLES_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length && embedded ? <BooksTransactionGrid rows={rows} sales /> : rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th scope="col" className="accounting-grid__anchor">Record</th>
                <th className="px-4 py-3">Customer / Job</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th scope="col">Date</th>
                <th scope="col">Due</th>
                <th className="px-4 py-3">Line Coverage</th>
                <th className="px-4 py-3">Signals</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} transactionId={row.id} key={`${row.entityType}:${row.qboId}`} className="border-b border-slate-100 align-top">
                  <td className="accounting-grid__anchor" title={[`QuickBooks ${row.qboId}`, row.memo].filter(Boolean).join(" · ")}>
                    <span className="accounting-grid__text font-medium">{row.entityType} {row.docNumber || row.qboId}</span>
                  </td>
                  <td title={[row.customerName || row.customerId, row.localProjectId].filter(Boolean).join(" · ")}>
                    <span className="accounting-grid__text font-medium">{row.customerName || row.customerId || "—"}</span>
                    {row.localProjectId && <span className="accounting-grid__text text-xs text-slate-500">{row.localProjectId}</span>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{formatMoney(row.totalAmount || 0)}</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.openBalance || 0)} open</div>
                  </td>
                  <td>{formatDate(row.txnDate)}</td>
                  <td>{row.dueDate ? formatDate(row.dueDate) : "—"}</td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.lines?.count || 0} lines / {formatMoney(row.lines?.amount || 0)}</div>
                    <div className="text-xs text-slate-500">
                      {(row.lines?.missingCustomer || 0) + (row.lines?.missingItem || 0) + (row.lines?.missingClass || 0) + (row.lines?.missingDepartment || 0)} gaps
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["overdue_invoice", "suspicious", "approval_pending"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="accounting-grid__status" title={row.lastUpdatedTime ? `Updated ${formatDateTime(row.lastUpdatedTime)}` : undefined}>
                    <Pill tone={statusTone(row.paidStatus || row.approvalStatus || "completed")}>{row.paidStatus || row.approvalStatus || "mirrored"}</Pill>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks sales records indexed yet" body="Run the QuickBooks import to populate invoices, estimates, payments, sales receipts, deposits, credits, and refunds from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadSales({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function ApOperationsPanel({ view = "bills", embedded = false }) {
  const viewConfig = AP_OPERATION_VIEWS[view] || AP_OPERATION_VIEWS.bills;
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [dateFrom,setDateFrom]=useState("");
  const [dateTo,setDateTo]=useState("");
  const [entityType,setEntityType]=useState("");
  const [search, setSearch] = useState("");
  const [apFilter, setApFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadAp = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      params.set("view", view);
      if (dateFrom) params.set("dateFrom",dateFrom);
      if (dateTo) params.set("dateTo",dateTo);
      if (entityType) params.set("entityType",entityType);
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (apFilter) params.set("apFilter", apFilter);
      const response = await fetch(`/api/dashboard/accounting/ap?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks AP records.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks AP records."));
    } finally {
      setLoading(false);
    }
  }, [apFilter, search, view, dateFrom, dateTo, entityType]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadAp({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadAp, revision]);

  return (
    <div className="space-y-4">
      <section className={`border border-slate-200 bg-white ${embedded ? "p-3" : "p-5"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            {!embedded && <h3 className="text-lg font-semibold text-slate-950">{viewConfig.title}</h3>}
            {!embedded && (<p className="mt-1 max-w-3xl text-sm text-slate-600">{viewConfig.body}</p>)}
          </div>
        </div>

        {!embedded && (
          <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            <StatCell label="Total" value={formatMoney(summary.totalAmount || 0)} detail={`${summary.total || 0} records indexed`} icon={CircleDollarSign} />
            <StatCell label="Open AP" value={formatMoney(summary.openBalance || 0)} detail={`${summary.openBills || 0} bills / ${summary.overdueBills || 0} overdue`} icon={WalletCards} />
            <StatCell label="POs" value={summary.openPurchaseOrders || summary.purchaseOrders || 0} detail="Procurement commitments and job mapping" icon={Database} />
            <StatCell label="Cleanup" value={(summary.missingVendor || 0) + (summary.missingReceipts || 0) + (summary.missingJobLinks || 0)} detail="Vendor, receipt, and job gaps" icon={AlertTriangle} />
            <StatCell label="Risk" value={(summary.duplicates || 0) + (summary.highAmount || 0) + (summary.suspicious || 0)} detail={`${summary.approvals || 0} approval flags`} icon={ShieldCheck} />
          </div>
        )}

        {embedded && <div className="flex flex-wrap items-center gap-3 text-sm">
          {(view==="all" || view==="expenses") && <SiteSelect aria-label="Transaction type" value={entityType} onChange={e=>setEntityType(e.target.value)}>
            <option value="">All types</option>
            {['Purchase', 'VendorCredit', 'RefundReceipt'].map(type=><option key={type} value={type}>{type.replace(/([a-z])([A-Z])/g,"$1 $2")}</option>)}
          </SiteSelect>}
          <TimecardDateRange accounting fromDay={dateFrom} throughDay={dateTo} setFromDay={setDateFrom} setThroughDay={setDateTo}/>
        </div>}
        <div className={`grid gap-2 ${embedded ? "mt-2" : "mt-5"} xl:grid-cols-[minmax(220px,1fr)_230px]`}>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search vendor, customer, account, document, memo, QBO id, or local job id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={apFilter} onChange={(event) => setApFilter(event.target.value)}>
            {AP_OPERATION_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length && embedded ? <BooksTransactionGrid rows={rows} /> : rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Record</th>
                <th className="px-4 py-3">Vendor / Account</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Dates</th>
                <th className="px-4 py-3">Cleanup</th>
                <th className="px-4 py-3">Signals</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} transactionId={row.id} key={`${row.entityType}:${row.qboId}`} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.entityType} {row.docNumber || row.qboId}</div>
                    <div className="text-xs text-slate-500">QBO {row.qboId}</div>
                    <div className="mt-1 max-w-xs truncate text-xs text-slate-500">{row.memo || "No memo mirrored"}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div className="font-medium text-slate-950">{row.vendorName || row.vendorId || row.customerName || "No vendor"}</div>
                    <div className="text-xs text-slate-500">{row.accountName || row.accountId || "No account"}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{formatMoney(row.totalAmount || 0)}</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.openBalance || 0)} open</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{formatDate(row.txnDate)}</div>
                    <div className="text-xs text-slate-500">Due {formatDate(row.dueDate)}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.receiptStatus || "receipt unknown"} / {row.localProjectId || "no job"}</div>
                    <div className="text-xs text-slate-500">{row.lines?.count || 0} lines / {(row.lines?.missingAccount || 0) + (row.lines?.missingCustomer || 0) + (row.lines?.missingItem || 0) + (row.lines?.missingClass || 0) + (row.lines?.missingDepartment || 0)} gaps</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["overdue_bill", "duplicate_candidate", "suspicious", "approval_pending"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={statusTone(row.paidStatus || row.approvalStatus || "completed")}>{row.paidStatus || row.approvalStatus || "mirrored"}</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.lastUpdatedTime)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks AP records indexed yet" body="Run the QuickBooks import to populate bills, purchases, purchase orders, payments, transfers, and AP cleanup from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadAp({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function CashMovementPanel({ embedded = false } = {}) {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [accounts, setAccounts] = useState([]);
  const activeAccount = accounts.find(account => account.id === bankAccount);
  const requestVersion = useRef(0);
  const [cashFilter, setCashFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadCashMovement = useCallback(async ({ reset = true, cursor = null } = {}) => {
    const version = ++requestVersion.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (bankAccount) params.set("bankAccount", bankAccount);
      if (cashFilter) params.set("cashFilter", cashFilter);
      const response = await fetch(`/api/dashboard/accounting/cash-movement?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (version !== requestVersion.current) return;
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks cash movement.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setAccounts(payload.accounts || []);
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      if (version === requestVersion.current) setError(String(loadError?.message || "Unable to load QuickBooks cash movement."));
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [bankAccount, cashFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadCashMovement({ reset: true });
    }, 200);
    const version = requestVersion;
    return () => { window.clearTimeout(timer); version.current++; };
  }, [loadCashMovement, revision]);

  return (
    <div className="space-y-4">
      <section className={`border border-slate-200 bg-white ${embedded ? "p-3" : "p-5"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Posted cash activity</h3>
            {!embedded && (<p className="mt-1 max-w-3xl text-sm text-slate-600">Review payments, deposits, purchases, refunds, and transfers without classifying internal movement as income or expense.</p>)}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4">
          <SiteSelect aria-label="Bank or credit card account" value={bankAccount} onChange={e => setBankAccount(e.target.value)}>
            <option value="">All bank and credit card accounts</option>
            {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
          </SiteSelect>
          {activeAccount?.balance != null && <p className="text-sm text-slate-600">QuickBooks ledger balance <strong>{activeAccount.currency || ""} {Number(activeAccount.balance).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</strong></p>}
        </div>

        <div className={`grid gap-2 ${embedded ? "mt-2" : "mt-5"} xl:grid-cols-[minmax(220px,1fr)_230px]`}>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search account, vendor, customer, document, memo, or QBO id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={cashFilter} onChange={(event) => setCashFilter(event.target.value)}>
            {CASH_MOVEMENT_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
              <caption className="text-left text-sm">Loaded activity · Inflows {formatMoney(summary.inflowAmount || 0)} · Outflows {formatMoney(summary.outflowAmount || 0)} · Transfers {summary.transfers || 0}</caption>
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Movement</th>
                <th className="px-4 py-3">Party / Account</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Cash Path</th>
                <th className="px-4 py-3">Matching</th>
                <th className="px-4 py-3">Signals</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} transactionId={row.id} key={`${row.entityType}:${row.qboId}`} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.entityType} {row.docNumber || row.qboId}</div>
                    <div className="text-xs text-slate-500">QBO {row.qboId} / {formatDate(row.txnDate)}</div>
                    <div className="mt-1 max-w-xs truncate text-xs text-slate-500">{row.memo || "No memo mirrored"}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div className="font-medium text-slate-950">{row.vendorName || row.customerName || row.vendorId || row.customerId || "No party"}</div>
                    <div className="text-xs text-slate-500">{row.accountName || row.accountId || "No bank/account name"}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{formatMoney(row.totalAmount || 0)}</div>
                    <div className="text-xs text-slate-500">{row.cashImpactSide || "unknown"}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>From {row.sourceAccountId || "not mirrored"}</div>
                    <div className="text-xs text-slate-500">To {row.destinationAccountId || "not mirrored"}</div>
                    {row.controls?.internalTransfer ? <div className="mt-1"><Pill tone={statusTone("pending")}>internal only</Pill></div> : null}
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.lines?.linkedTransactionCount || 0} linked transactions</div>
                    <div className="text-xs text-slate-500">{row.lines?.count || 0} lines / {(row.lines?.missingAccount || 0) + (row.lines?.missingCustomer || 0) + (row.lines?.missingItem || 0) + (row.lines?.missingClass || 0) + (row.lines?.missingDepartment || 0)} gaps</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["unmatched_deposit", "missing_bank_account", "duplicate_candidate", "suspicious", "approval_pending"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={statusTone(row.paidStatus || row.approvalStatus || "completed")}>{row.paidStatus || row.approvalStatus || "mirrored"}</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.lastUpdatedTime)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks cash movement indexed yet" body="Run the QuickBooks import to populate payments, sales receipts, deposits, bill payments, purchases, refunds, and transfers from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadCashMovement({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function ItemServicesPanel() {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [itemFilter, setItemFilter] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadItems = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (itemFilter) params.set("itemFilter", itemFilter);
      if (includeInactive) params.set("includeInactive", "1");
      const response = await fetch(`/api/dashboard/accounting/items?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks items and services.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks items and services."));
    } finally {
      setLoading(false);
    }
  }, [includeInactive, itemFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadItems({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadItems, revision]);

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="mt-5 grid gap-3 xl:grid-cols-[minmax(220px,1fr)_230px_180px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search item, service, type, fully-qualified name, or QBO id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={itemFilter} onChange={(event) => setItemFilter(event.target.value)}>
            {ITEM_SERVICE_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 bg-white px-3 text-sm text-slate-700">
            <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} className="h-4 w-4" />
            Include inactive
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                {["Name","Sales description","Qty on hand","Category","SKU","Type","Price","Cost"].map(label=><th key={label} className="px-4 py-3">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={"Item"} key={row.qboId || row.id} className="border-b border-slate-100 align-top">
                  <td>{row.displayName || row.name}</td><td>{row.description}</td><td>{row.pricing?.quantityOnHand}</td>
                  <td>{row.category || "—"}</td><td>{row.sku}</td><td>{row.itemType}</td>
                  <td>{row.pricing?.salesPrice == null ? "" : formatMoney(row.pricing.salesPrice)}</td>
                  <td>{row.pricing?.purchaseCost == null ? "" : formatMoney(row.pricing.purchaseCost)}</td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks items indexed yet" body="Run the QuickBooks import to populate products, services, materials, labor items, inventory items, account mappings, and line-item usage from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadItems({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function EmployeeLaborPanel() {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [employeeFilter, setEmployeeFilter] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadEmployees = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (employeeFilter) params.set("employeeFilter", employeeFilter);
      if (includeInactive) params.set("includeInactive", "1");
      const response = await fetch(`/api/dashboard/accounting/employees?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks employees.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks employees."));
    } finally {
      setLoading(false);
    }
  }, [employeeFilter, includeInactive, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadEmployees({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadEmployees, revision]);

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Employees</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">Review QuickBooks employees, time activity, payroll-adjacent identity mapping, billable labor, and job-cost cleanup signals.</p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <StatCell label="Employees" value={summary.total || 0} detail={`${summary.active || 0} active / ${summary.inactive || 0} inactive`} icon={Users} />
          <StatCell label="Time" value={formatHours(summary.hours || 0)} detail={`${summary.timeCount || 0} time activities`} icon={ClockIcon} />
          <StatCell label="Billable" value={summary.billable || 0} detail={`${summary.unbilled || 0} still unbilled`} icon={CircleDollarSign} />
          <StatCell label="Labor estimate" value={formatMoney(summary.laborAmount || 0)} detail="Hours multiplied by mirrored rates when present" icon={TrendingUp} />
          <StatCell label="Cleanup" value={(summary.missingMappings || 0) + (summary.missingJobTime || 0) + (summary.missingItemTime || 0)} detail="Mapping, job, and service item gaps" icon={AlertTriangle} />
        </div>

        <div className="mt-5 grid gap-3 xl:grid-cols-[minmax(220px,1fr)_230px_180px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search employee, email, phone, or QBO id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={employeeFilter} onChange={(event) => setEmployeeFilter(event.target.value)}>
            {EMPLOYEE_LABOR_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 bg-white px-3 text-sm text-slate-700">
            <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} className="h-4 w-4" />
            Include inactive
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Contact</th>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Job Cost</th>
                <th className="px-4 py-3">Mapping</th>
                <th className="px-4 py-3">Signals</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={"Employee"} key={row.qboId || row.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.name || row.qboId}</div>
                    <div className="text-xs text-slate-500">QBO {row.qboId}</div>
                    <div className="mt-1 text-xs text-slate-500">{row.title || row.employeeNumber || "No payroll-adjacent detail mirrored"}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.email || "No email"}</div>
                    <div className="text-xs text-slate-500">{row.phone || "No phone"}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{formatHours(row.time?.hours || 0)} / {row.time?.count || 0} entries</div>
                    <div className="text-xs text-slate-500">{row.time?.billable || 0} billable / {row.time?.nonBillable || 0} non-billable</div>
                    <div className="text-xs text-slate-500">{row.time?.unbilled || 0} unbilled</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div className="font-medium text-slate-950">{formatMoney(row.time?.laborAmount || 0)}</div>
                    <div className="text-xs text-slate-500">{row.time?.customerCount || 0} jobs / {row.time?.itemCount || 0} service items</div>
                    <div className="text-xs text-slate-500">{(row.time?.missingJob || 0) + (row.time?.missingItem || 0)} time gaps</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.transactions?.localEmployeeMappings || 0} internal mappings</div>
                    <div className="text-xs text-slate-500">{row.transactions?.count || 0} employee transactions</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.transactions?.totalAmount || 0)} transaction amount</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["missing_internal_mapping", "time_missing_job", "time_missing_service_item"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={row.active ? statusTone("completed") : statusTone("blocked")}>{row.active ? "active" : "inactive"}</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.lastUpdatedTime)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks employees indexed yet" body="Run the QuickBooks import to populate employee references, time activity rollups, and payroll-adjacent identity cleanup from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadEmployees({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function TimeLaborPanel({ embedded = false } = {}) {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [timeFilter, setTimeFilter] = useState("");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadTime = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (timeFilter) params.set("timeFilter", timeFilter);
      if (includeDeleted) params.set("includeDeleted", "1");
      const response = await fetch(`/api/dashboard/accounting/time-labor?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks time activity.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks time activity."));
    } finally {
      setLoading(false);
    }
  }, [includeDeleted, search, timeFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadTime({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadTime, revision]);

  return (
    <div className="space-y-4">
      <section className={`border border-slate-200 bg-white ${embedded ? "p-3" : "p-5"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Time / Labor</h3>
            {!embedded && (<p className="mt-1 max-w-3xl text-sm text-slate-600">Review QuickBooks Accounting API time activities for labor hours, employee/vendor references, customer/job attribution, service items, billable status, and margin cleanup.</p>)}
          </div>
        </div>

        {!embedded && (
          <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            <StatCell label="Time entries" value={summary.total || 0} detail={`${summary.employeeEntries || 0} employee / ${summary.vendorEntries || 0} vendor`} icon={Users} />
            <StatCell label="Hours" value={formatHours(summary.hours || 0)} detail={`${summary.billable || 0} billable entries`} icon={ClockIcon} />
            <StatCell label="Billed" value={summary.billed || 0} detail={`${summary.unbilled || 0} billable entries not billed`} icon={ClipboardCheck} />
            <StatCell label="Labor estimate" value={formatMoney(summary.laborAmount || 0)} detail="Uses QBO hourly rate when mirrored" icon={TrendingUp} />
            <StatCell label="Cleanup" value={(summary.missingEmployee || 0) + (summary.missingJob || 0) + (summary.missingItem || 0)} detail="Employee, job, and service item gaps" icon={AlertTriangle} />
          </div>
        )}

        <div className={`grid gap-2 ${embedded ? "mt-2" : "mt-5"} xl:grid-cols-[minmax(220px,1fr)_230px_180px]`}>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search employee, vendor, job, service item, description, or QBO id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={timeFilter} onChange={(event) => setTimeFilter(event.target.value)}>
            {TIME_LABOR_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 bg-white px-3 text-sm text-slate-700">
            <input type="checkbox" checked={includeDeleted} onChange={(event) => setIncludeDeleted(event.target.checked)} className="h-4 w-4" />
            Include deleted
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Time Entry</th>
                <th className="px-4 py-3">Employee / Vendor</th>
                <th className="px-4 py-3">Job / Service</th>
                <th className="px-4 py-3 text-right">Labor</th>
                <th className="px-4 py-3">Tracking</th>
                <th className="px-4 py-3">Signals</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={"TimeActivity"} key={row.qboId || row.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.qboId}</div>
                    <div className="text-xs text-slate-500">QBO {row.qboId} / {row.txnDate || "No date"}</div>
                    <div className="mt-1 max-w-xs truncate text-xs text-slate-500">{row.description || "No description mirrored"}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.employeeName || row.employeeRefId || row.vendorName || row.vendorRefId || "Missing"}</div>
                    <div className="text-xs text-slate-500">{row.vendorRefId ? "Vendor time" : "Employee time"}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.customerName || row.customerRefId || "No job"}</div>
                    <div className="text-xs text-slate-500">{row.itemName || row.itemRefId || "No service item"}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{formatHours(row.hours || 0)}</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.laborAmount || 0)} estimated</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.hourlyRate || 0)} rate</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.billableStatus || "No billable status"}</div>
                    <div className="text-xs text-slate-500">Class {row.className || row.classRefId || "missing"}</div>
                    <div className="text-xs text-slate-500">Location {row.departmentName || row.departmentRefId || "missing"}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["missing_employee_or_vendor", "missing_job", "missing_service_item"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={row.deleted ? statusTone("blocked") : statusTone(row.billableStatus || "completed")}>{row.deleted ? "deleted" : row.billableStatus || "mirrored"}</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.lastUpdatedTime || row.lastSyncedAt)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks time activity indexed yet" body="Run the QuickBooks import to populate TimeActivity records from the Accounting API. QuickBooks Time or TSheets remains separately scoped." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadTime({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function JournalEntriesPanel() {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [journalFilter, setJournalFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadJournals = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (journalFilter) params.set("journalFilter", journalFilter);
      const response = await fetch(`/api/dashboard/accounting/journal-entries?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks journal entries.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks journal entries."));
    } finally {
      setLoading(false);
    }
  }, [journalFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadJournals({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadJournals, revision]);

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Journal Entries</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">Review accountant adjustments, corrections, accruals, and reclassifications. AI can explain journals and draft review notes, but does not create journal entries directly.</p>
          </div>
          <Pill tone={loading ? statusTone("running") : statusTone("pending")}>{loading ? "Loading" : "accountant review"}</Pill>
        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <StatCell label="Journals" value={summary.total || 0} detail={`${summary.large || 0} large / ${summary.oldPeriod || 0} old-period`} icon={FileText} />
          <StatCell label="Line volume" value={formatMoney(summary.absoluteLineAmount || 0)} detail="Absolute line amount mirrored from journal lines" icon={CircleDollarSign} />
          <StatCell label="Revenue impact" value={summary.revenueImpact || 0} detail={`${summary.jobCostImpact || 0} job-cost-impacting journals`} icon={TrendingUp} />
          <StatCell label="Cleanup" value={(summary.lineGaps || 0) + (summary.missingMemo || 0)} detail="Line tracking gaps and missing explanations" icon={AlertTriangle} />
          <StatCell label="Risk" value={(summary.suspicious || 0) + (summary.approvals || 0)} detail={`${summary.approvals || 0} approval flags`} icon={ShieldCheck} />
        </div>

        <div className="mt-5 grid gap-3 xl:grid-cols-[minmax(220px,1fr)_230px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search journal number, memo, or QBO id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={journalFilter} onChange={(event) => setJournalFilter(event.target.value)}>
            {JOURNAL_ENTRY_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Journal</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Line Coverage</th>
                <th className="px-4 py-3">Impact</th>
                <th className="px-4 py-3">Signals</th>
                <th className="px-4 py-3">Review</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={"JournalEntry"} key={row.qboId || row.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">Journal {row.docNumber || row.qboId}</div>
                    <div className="text-xs text-slate-500">QBO {row.qboId} / {row.txnDate || "No date"}</div>
                    <div className="mt-1 max-w-sm truncate text-xs text-slate-500">{row.memo || "No memo mirrored"}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{formatMoney(row.lines?.absoluteAmount || row.totalAmount || 0)}</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.totalAmount || 0)} net</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.lines?.count || 0} lines / {row.lines?.accountCount || 0} accounts</div>
                    <div className="text-xs text-slate-500">{(row.lines?.missingAccount || 0) + (row.lines?.missingCustomer || 0) + (row.lines?.missingClass || 0) + (row.lines?.missingDepartment || 0)} gaps</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.lines?.revenueLineCount || 0} revenue lines</div>
                    <div className="text-xs text-slate-500">{row.lines?.jobCostLineCount || 0} job-cost lines</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["large_manual_adjustment", "old_period_adjustment", "suspicious", "approval_pending"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={statusTone("pending")}>accountant review</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.lastUpdatedTime)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks journal entries indexed yet" body="Run the QuickBooks import to populate journal entries, account impact, and accountant-review signals from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadJournals({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function BudgetsPanel() {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [budgetFilter, setBudgetFilter] = useState("");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadBudgets = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (budgetFilter) params.set("budgetFilter", budgetFilter);
      if (includeDeleted) params.set("includeDeleted", "1");
      const response = await fetch(`/api/dashboard/accounting/budgets?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks budgets.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks budgets."));
    } finally {
      setLoading(false);
    }
  }, [budgetFilter, includeDeleted, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadBudgets({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadBudgets, revision]);

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Budgets</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">Review QuickBooks budgets, planning period coverage, class/location/customer dimensions, and the latest mirrored report context for budget-vs-actual cleanup.</p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <StatCell label="Budgets" value={summary.total || 0} detail={`${summary.active || 0} active / ${summary.deleted || 0} deleted`} icon={BarChart3} />
          <StatCell label="Budgeted" value={formatMoney(summary.budgetAmount || 0)} detail={`${summary.actualAmount ? formatMoney(summary.actualAmount) : "No"} actual context`} icon={CircleDollarSign} />
          <StatCell label="Variance" value={formatMoney(summary.varianceAmount || 0)} detail={`${summary.overBudget || 0} over budget`} icon={TrendingUp} />
          <StatCell label="Dimensions" value={(summary.classDepartment || 0) + (summary.customerJob || 0)} detail="Class/location and customer/job budgets" icon={ListTree} />
          <StatCell label="Cleanup" value={(summary.missingPeriod || 0) + (summary.missingDetail || 0)} detail="Missing period or detail rows" icon={AlertTriangle} />
        </div>

        <div className="mt-5 grid gap-3 xl:grid-cols-[minmax(220px,1fr)_230px_180px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search budget name or QBO id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={budgetFilter} onChange={(event) => setBudgetFilter(event.target.value)}>
            {BUDGET_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 bg-white px-3 text-sm text-slate-700">
            <input type="checkbox" checked={includeDeleted} onChange={(event) => setIncludeDeleted(event.target.checked)} className="h-4 w-4" />
            Include deleted
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Budget</th>
                <th className="px-4 py-3">Period</th>
                <th className="px-4 py-3 text-right">Budget vs Actual</th>
                <th className="px-4 py-3">Dimensions</th>
                <th className="px-4 py-3">Signals</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={"Budget"} key={row.qboId || row.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.qboId}</div>
                    <div className="text-xs text-slate-500">QBO {row.qboId}</div>
                    <div className="mt-1 text-xs text-slate-500">{row.budgetType || "Budget type not mirrored"}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{formatDate(row.startDate)}</div>
                    <div className="text-xs text-slate-500">Through {formatDate(row.endDate)}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{formatMoney(row.metrics?.budgetAmount || 0)}</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.metrics?.actualAmount || 0)} actual</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.metrics?.varianceAmount || 0)} variance</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.metrics?.detailCount || 0} detail rows / {row.metrics?.accountCount || 0} accounts</div>
                    <div className="text-xs text-slate-500">{row.metrics?.customerCount || 0} customers / {row.metrics?.classCount || 0} classes</div>
                    <div className="text-xs text-slate-500">{row.metrics?.departmentCount || 0} departments</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["over_budget", "missing_budget_period", "missing_budget_detail"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={row.deleted ? statusTone("blocked") : statusTone(row.active === false ? "pending" : "completed")}>{row.deleted ? "deleted" : row.active === false ? "inactive" : "active"}</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.lastUpdatedTime || row.lastSyncedAt)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No QuickBooks budgets indexed yet" body="Run the QuickBooks import to populate budgets, detail dimensions, and budget-vs-actual report context from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadBudgets({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function RecurringTemplatesPanel() {
  const [rows, setRows] = useState([]);
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [recurringFilter, setRecurringFilter] = useState("");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadRecurring = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (recurringFilter) params.set("recurringFilter", recurringFilter);
      if (includeDeleted) params.set("includeDeleted", "1");
      const response = await fetch(`/api/dashboard/accounting/recurring?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load QuickBooks recurring templates.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));

      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load QuickBooks recurring templates."));
    } finally {
      setLoading(false);
    }
  }, [includeDeleted, recurringFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadRecurring({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadRecurring, revision]);

  return (
    <div className="space-y-4">
      <section aria-label="Filters" className="px-4">
        <div className="grid gap-3 xl:grid-cols-[minmax(220px,1fr)_230px_180px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search template, vendor, customer, account, type, or QBO id"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={recurringFilter} onChange={(event) => setRecurringFilter(event.target.value)}>
            {RECURRING_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 bg-white px-3 text-sm text-slate-700">
            <input type="checkbox" checked={includeDeleted} onChange={(event) => setIncludeDeleted(event.target.checked)} className="h-4 w-4" />
            Include deleted
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Template name</th>
                {["Type", "Txn type", "Interval", "Previous date", "Next date"].map(label => <th key={label} className="px-4 py-3">{label}</th>)}
                <th className="px-4 py-3">Party / Account</th>
                <th className="px-4 py-3 text-right">Amount</th>

                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {!rows.length && <tr><td colSpan={9} className="py-8 text-center text-sm text-slate-600">{loading ? "Loading recurring transactions…" : error ? "Recurring transactions unavailable." : "No matching recurring transactions."}</td></tr>}
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={"RecurringTransaction"} key={row.qboId || row.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.qboId}</div>
                    <div className="text-xs text-slate-500">QBO {row.qboId}</div>
                  </td>
                  <td>{row.scheduleType || "—"}</td>
                  <td>{row.txnType || "—"}</td>
                  <td>{[row.schedule?.interval, row.schedule?.intervalType].filter(Boolean).join(" ") || "—"}</td>
                  <td>{formatDate(row.schedule?.previousDate)}</td>
                  <td>{formatDate(row.schedule?.nextDate)}</td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.vendorName || row.customerName || row.vendorId || row.customerId || "No party"}</div>
                    <div className="text-xs text-slate-500">{row.accountName || row.accountId || "No account"}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{formatMoney(row.metrics?.amount || 0)}</div>
                    <div className="text-xs text-slate-500">{row.metrics?.lineCount || 0} lines</div>
                  </td>

                  <td className="px-4 py-3">
                    <Pill tone={row.deleted ? statusTone("blocked") : statusTone(row.active ? "completed" : "pending")}>{row.deleted ? "deleted" : row.active ? "active" : "inactive"}</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.lastUpdatedTime || row.lastSyncedAt)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>


      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadRecurring({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function RawEntityBrowser({ entityType, title, body, primaryLabel = "Record" }) {
  const attachments = entityType === "Attachable";
  const [rows, setRows] = useState([]);
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadRows = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("entityType", entityType);
      params.set("limit", "25");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (includeDeleted) params.set("includeDeleted", "1");
      const response = await fetch(`/api/dashboard/accounting/raw-entities?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || `Unable to load ${entityType} records.`);
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || `Unable to load ${entityType} records.`));
    } finally {
      setLoading(false);
    }
  }, [entityType, includeDeleted, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadRows({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadRows, revision]);

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">{title}</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">{body}</p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(220px,1fr)_180px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${entityType.toLowerCase()} records`}
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(event) => setIncludeDeleted(event.target.checked)}
            />
            Include deleted
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">{primaryLabel}</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">{attachments ? "Linked records" : "Amount"}</th>
                <th className="px-4 py-3">{attachments ? "File type" : "Source"}</th>
                <th className="px-4 py-3">Synced</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={entityType} key={`${row.entityType}:${row.qboId}`} className="border-b border-slate-100">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.docNumber || row.qboId}</div>
                    <div className="text-xs text-slate-500">{row.entityType} / QBO {row.qboId}</div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={row.deleted ? statusTone("failed") : statusTone(row.status || "completed")}>{row.deleted ? "deleted" : row.status || "mirrored"}</Pill>
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-950">{attachments ? row.references?.map(ref => ref.entityType + " " + ref.qboId).join(", ") || "—" : formatMoney(row.totalAmount || row.balance)}</td>
                  <td className="px-4 py-3 text-slate-600">{attachments ? row.contentType || "—" : row.source}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(row.lastSyncedAt)}</td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title={`No ${entityType} records mirrored yet`} body="Run the QuickBooks import to populate this raw mirror workspace." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadRows({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function TrackingDimensionUsagePanel({ dimensionType = "Class", title, body }) {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [dimensionFilter, setDimensionFilter] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadDimensions = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("dimensionType", dimensionType);
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (dimensionFilter) params.set("dimensionFilter", dimensionFilter);
      if (includeInactive) params.set("includeInactive", "1");
      const response = await fetch(`/api/dashboard/accounting/tracking-dimensions?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || `Unable to load QuickBooks ${dimensionType.toLowerCase()} records.`);
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || `Unable to load QuickBooks ${dimensionType.toLowerCase()} records.`));
    } finally {
      setLoading(false);
    }
  }, [dimensionFilter, dimensionType, includeInactive, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadDimensions({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadDimensions, revision]);

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">{title}</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">{body}</p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <StatCell label="Dimensions" value={summary.total || 0} detail={`${summary.used || 0} used / ${summary.unused || 0} unused`} icon={ListTree} />
          <StatCell label="Line amount" value={formatMoney(summary.amount || 0)} detail={`${summary.lineCount || 0} transaction lines`} icon={CircleDollarSign} />
          <StatCell label="Margin context" value={formatMoney((summary.revenueAmount || 0) - (summary.costAmount || 0))} detail={`${formatMoney(summary.revenueAmount || 0)} revenue / ${formatMoney(summary.costAmount || 0)} cost`} icon={TrendingUp} />
          <StatCell label="Mappings" value={summary.mapped || 0} detail={dimensionType === "Class" ? "Mapped to internal job-cost categories" : "Mapped to location/job context"} icon={Building2} />
          <StatCell label="Cleanup" value={(summary.cleanup || 0) + (summary.missingCustomer || 0) + (summary.missingItem || 0) + (summary.missingTaxCode || 0)} detail="Mapping and line coverage gaps" icon={AlertTriangle} />
        </div>

        <div className="mt-5 grid gap-3 xl:grid-cols-[minmax(220px,1fr)_230px_180px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${dimensionType.toLowerCase()} name or QBO id`}
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={dimensionFilter} onChange={(event) => setDimensionFilter(event.target.value)}>
            {TRACKING_DIMENSION_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 bg-white px-3 text-sm text-slate-700">
            <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} className="h-4 w-4" />
            Include inactive
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Dimension</th>
                <th className="px-4 py-3 text-right">Usage</th>
                <th className="px-4 py-3">Job Cost</th>
                <th className="px-4 py-3">Line Gaps</th>
                <th className="px-4 py-3">Signals</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={dimensionType} key={row.qboId || row.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.name || row.qboId}</div>
                    <div className="text-xs text-slate-500">{row.fullyQualifiedName || `QBO ${row.qboId}`}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{row.usage?.lineCount || 0} lines</div>
                    <div className="text-xs text-slate-500">{formatMoney(row.usage?.amount || 0)}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{formatMoney(row.usage?.margin || 0)} margin</div>
                    <div className="text-xs text-slate-500">{row.usage?.localMappingCount || 0} local mappings</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.usage?.missingCustomer || 0} missing jobs</div>
                    <div className="text-xs text-slate-500">{row.usage?.missingItem || 0} missing items / {row.usage?.missingTaxCode || 0} tax gaps</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["missing_internal_mapping", "lines_missing_job", "lines_missing_item", "lines_missing_tax_code"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={row.active ? statusTone("completed") : statusTone("blocked")}>{row.active ? "active" : "inactive"}</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.lastUpdatedTime)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title={`No QuickBooks ${dimensionType.toLowerCase()} records indexed yet`} body="Run the QuickBooks import to populate tracking references and line-level usage from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadDimensions({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function ClassesLocationsPanel({ lineCoverage = {}, booksConfiguration = {} }) {
  return (
    <div className="space-y-4">
      <LineCoveragePanel lineCoverage={lineCoverage} booksConfiguration={booksConfiguration} />
      <TrackingDimensionUsagePanel
        dimensionType="Class"
        title="Classes"
        body="Map QuickBooks classes to divisions, crews, service lines, and project categories for line-level job-cost attribution."
      />
      <TrackingDimensionUsagePanel
        dimensionType="Department"
        title="Departments / Locations"
        body="Review QuickBooks locations and departments used for branch, crew, operating unit, and segmentation reporting."
      />
    </div>
  );
}

function TaxReferenceUsagePanel({ entityType = "TaxCode", title, body }) {
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({});
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [taxFilter, setTaxFilter] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadTaxReferences = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("entityType", entityType);
      params.set("limit", "75");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (taxFilter) params.set("taxFilter", taxFilter);
      if (includeInactive) params.set("includeInactive", "1");
      const response = await fetch(`/api/dashboard/accounting/tax-references?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || `Unable to load QuickBooks ${entityType} records.`);
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setSummary(payload.summary || {});
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || `Unable to load QuickBooks ${entityType} records.`));
    } finally {
      setLoading(false);
    }
  }, [entityType, includeInactive, search, taxFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadTaxReferences({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadTaxReferences, revision]);

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">{title}</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">{body}</p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <StatCell label="References" value={summary.total || 0} detail={`${summary.active || 0} active / ${summary.inactive || 0} inactive`} icon={ShieldCheck} />
          <StatCell label="Usage" value={summary.lineCount || 0} detail={`${summary.used || 0} used / ${summary.unused || 0} unused`} icon={FileText} />
          <StatCell label="Sales / purchases" value={`${summary.salesLineCount || 0} / ${summary.purchaseLineCount || 0}`} detail="Tax-code usage by transaction side" icon={CircleDollarSign} />
          <StatCell label="Review" value={summary.lineGaps || 0} detail="Line context gaps only, not tax advice" icon={AlertTriangle} />
        </div>

        <div className="mt-5 grid gap-3 xl:grid-cols-[minmax(220px,1fr)_230px_180px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${entityType} name or QBO id`}
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect className="min-h-10 border border-slate-200 bg-white px-3 text-sm" value={taxFilter} onChange={(event) => setTaxFilter(event.target.value)}>
            {TAX_REFERENCE_FILTERS.map((filter) => <option key={filter.id} value={filter.id}>{filter.label}</option>)}
          </SiteSelect>
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 bg-white px-3 text-sm text-slate-700">
            <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} className="h-4 w-4" />
            Include inactive
          </label>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Reference</th>
                <th className="px-4 py-3">Tax Context</th>
                <th className="px-4 py-3 text-right">Usage</th>
                <th className="px-4 py-3">Line Gaps</th>
                <th className="px-4 py-3">Signals</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <AccountingRecordRow record={row} type={entityType} key={row.qboId || row.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{row.displayName || row.name || row.qboId}</div>
                    <div className="text-xs text-slate-500">{row.entityType} / QBO {row.qboId}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.taxable === null ? "Taxability not mirrored" : row.taxable ? "Taxable" : "Non-taxable"}</div>
                    <div className="text-xs text-slate-500">Rate {row.tax?.rateValue ?? "not mirrored"}</div>
                    <div className="text-xs text-slate-500">Agency {row.tax?.agencyRefId || "not linked"}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="font-semibold text-slate-950">{row.usage?.lineCount || 0} lines</div>
                    <div className="text-xs text-slate-500">{row.usage?.salesLineCount || 0} sales / {row.usage?.purchaseLineCount || 0} purchases</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{row.usage?.missingCustomer || 0} missing customer/job</div>
                    <div className="text-xs text-slate-500">{row.usage?.missingItem || 0} missing item/service</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(row.controls?.usageWarnings || []).length ? row.controls.usageWarnings.map((warning) => (
                        <Pill key={warning} tone={["tax_lines_missing_customer", "tax_lines_missing_item"].includes(warning) ? statusTone("failed") : statusTone("pending")}>{warning.replaceAll("_", " ")}</Pill>
                      )) : <Pill tone={statusTone("completed")}>clear</Pill>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Pill tone={row.active ? statusTone("completed") : statusTone("blocked")}>{row.active ? "active" : "inactive"}</Pill>
                    <div className="mt-1 text-xs text-slate-500">{formatDateTime(row.lastUpdatedTime)}</div>
                  </td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title={`No QuickBooks ${entityType} records indexed yet`} body="Run the QuickBooks import to populate tax references and line-level usage from the local mirror." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadTaxReferences({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function TaxReviewPanel({ lineCoverage = {} }) {
  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Tax Review</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              Review tax agencies, tax codes, tax rates, and transaction lines missing tax code references. This is cleanup visibility only, not tax advice.
            </p>
          </div>
          <Pill tone={lineCoverage.missingTaxCode ? statusTone("pending") : statusTone("completed")}>{lineCoverage.missingTaxCode || 0} missing codes</Pill>
        </div>
      </section>
      <TaxReferenceUsagePanel entityType="TaxCode" title="Tax Codes" body="Review tax code usage on mirrored sales and purchase lines. Missing or unusual usage is flagged for human review only." />
      <div className="grid gap-4 xl:grid-cols-2">
        <TaxReferenceUsagePanel entityType="TaxRate" title="Tax Rates" body="Review mirrored QuickBooks tax rates and agency links used to support tax-code cleanup context." />
        <TaxReferenceUsagePanel entityType="TaxAgency" title="Tax Agencies" body="Review sales-tax authority references mirrored from QuickBooks for tax cleanup context." />
      </div>
    </div>
  );
}

function ReferenceDataPanel() {
  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <h3 className="text-lg font-semibold text-slate-950">Reference Data</h3>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Operational QuickBooks references used by billing terms, payment behavior, currency display, transaction cleanup, and accountant handoff.
        </p>
      </section>
      <div className="grid gap-4 xl:grid-cols-3">
        <EntityBrowser
          entityType="Term"
          title="Terms"
          body="Payment terms used on invoices, estimates, bills, receivables aging, and collection-risk review."
          primaryLabel="Term"
        />
        <EntityBrowser
          entityType="PaymentMethod"
          title="Payment Methods"
          body="Payment method references used for purchases, receipts, customer payments, sales receipts, and cash-movement cleanup."
          primaryLabel="Payment Method"
        />
        <EntityBrowser
          entityType="Currency"
          title="Currencies"
          body="Currencies mirrored from QuickBooks for multi-currency transaction display, reports, balances, and handoff context."
          primaryLabel="Currency"
        />
      </div>
    </div>
  );
}

function ReceiptWorkspace() {
  const [view, setView] = useState("evidence");
  return <>
    <nav aria-label="Receipt sources" className="mb-4 flex gap-4 border-b border-slate-200 px-4">
      {[["evidence", "Receipt evidence"], ["attachments", "QuickBooks attachments"]].map(([id, label]) =>
        <button key={id} aria-pressed={view === id} className="border-b-2 border-transparent py-2 text-sm aria-pressed:border-green-700" onClick={() => setView(id)}>{label}</button>
      )}
    </nav>
    {view === "evidence" ? <ReceiptInboxPanel /> : <RawEntityBrowser entityType="Attachable" title="QuickBooks attachments" primaryLabel="File" body="Files indexed from the connected company." />}
  </>;
}

function ReceiptInboxPanel() {
  const [rows, setRows] = useState([]);
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadReceipts = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "50");
      if (cursor) params.set("cursor", cursor);
      if (search.trim()) params.set("search", search.trim());
      if (status) params.set("status", status);
      const response = await fetch(`/api/dashboard/accounting/receipts?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load receipt evidence.");
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load receipt evidence."));
    } finally {
      setLoading(false);
    }
  }, [search, status]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadReceipts({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadReceipts, revision]);

  return (
    <div className="space-y-4">
      <section aria-label="Filters" className="px-4">
        <div className="grid gap-3 lg:grid-cols-[minmax(220px,1fr)_220px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search file, vendor, customer, doc, or QuickBooks ID"
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="min-h-10 border border-slate-200 bg-white px-3 text-sm text-slate-800"
            aria-label="Receipt upload status"
          >
            {RECEIPT_STATUS_FILTERS.map((filter) => (
              <option key={filter.id} value={filter.id}>{filter.label}</option>
            ))}
          </SiteSelect>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}

      {rows.length ? (
        <div>
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Receipt</th>
                <th className="px-4 py-3">Linked transaction</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">QuickBooks status</th>
                <th className="px-4 py-3">Uploaded</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((receipt) => (
                <AccountingRecordRow record={receipt} transactionId={receipt.transactionIndexId} key={receipt.id} className="border-b border-slate-100">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{receipt.fileName}</div>
                    <div className="text-xs text-slate-500">{receipt.contentType} / {receipt.sizeBytes} bytes</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{receipt.entityType} {receipt.docNumber || receipt.qboId}</div>
                    <div className="text-xs text-slate-500">{receipt.vendorName || receipt.customerName || "No vendor/customer"} / QBO {receipt.qboId}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-950">{formatMoney(receipt.totalAmount)}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-2">
                      <Pill tone={receipt.uploadToQuickBooksStatus === "uploaded" ? statusTone("completed") : statusTone("pending")}>{receipt.uploadToQuickBooksStatus}</Pill>
                      {receipt.qboAttachableId ? <Pill>Attachable {receipt.qboAttachableId}</Pill> : null}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(receipt.uploadedAt)}</td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      ) : (
        <EmptyState title="No receipt evidence uploaded yet" body="Upload receipts from the Transactions table to create local evidence, queue approval, and attach them to QuickBooks after review." />
      )}

      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadReceipts({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function ProjectMarginTable({ projects = [] }) {
  if (!projects.length) {
    return <EmptyState title="No project margin data indexed yet" body="Invoices, estimates, bills, purchase lines, classes, departments, and customer references will roll up here after QuickBooks data is mirrored and mapped." />;
  }

  return (
    <div>
      <AccountingGrid className="min-w-full text-left text-sm">
        <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
          <tr>
            <th className="px-4 py-3">Customer / Project</th>
            <th className="px-4 py-3 text-right">Revenue</th>
            <th className="px-4 py-3 text-right">Costs</th>
            <th className="px-4 py-3 text-right">Margin</th>
            <th className="px-4 py-3 text-right">Unassigned</th>
          </tr>
        </thead>
        <tbody>
          {projects.map((project) => (
            <AccountingRecordRow record={{ ...project, entityType:"Customer", qboId:project.customerId, displayName:project.customerName }} key={project.customerId} className="border-b border-slate-100">
              <td className="px-4 py-3 font-medium text-slate-950">{project.customerName || project.customerId}</td>
              <td className="px-4 py-3 text-right text-slate-700">{formatMoney(project.revenue)}</td>
              <td className="px-4 py-3 text-right text-slate-700">{formatMoney(project.costs)}</td>
              <td className={`px-4 py-3 text-right font-semibold ${Number(project.margin) >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                {formatMoney(project.margin)}
              </td>
              <td className="px-4 py-3 text-right text-slate-600">{project.unassignedCount}</td>
            </AccountingRecordRow>
          ))}
        </tbody>
      </AccountingGrid>
    </div>
  );
}

function TransactionDetailPanel({ detail, loading, section, onReview, onAddNote, busyAction = "" }) {
  const [noteBody, setNoteBody] = useState("");
  const [noteType, setNoteType] = useState("review");
  const [jobDraft, setJobDraft] = useState({ transactionId: null, value: "" });

  if (loading) {
    return (
      <section className="scroll-mt-20 border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-3 text-sm font-semibold text-slate-700">
          <Loader2 className="h-4 w-4 animate-spin text-[#8C6D1F]" />
          Loading transaction detail
        </div>
      </section>
    );
  }
  if (!detail?.transaction) return null;
  const transaction = detail.transaction;
  const noteBusy = busyAction === `note:${transaction.id}`;
  const jobBusy = busyAction === `linkJob:${transaction.id}`;
  const localProjectId = jobDraft.transactionId === transaction.id
    ? jobDraft.value
    : transaction.localProjectId || "";

  return (
    <div className="px-4 py-5 sm:px-6">
      {section === "Record" && (
        <section aria-label="Transaction details">
          <h3 className="mb-4 text-lg font-semibold">Transaction details</h3>
          <dl className="divide-y divide-slate-100">
            {[
              ["Type", transaction.entityType],
              ["Date", transaction.txnDate],
              ["Amount", formatMoney(transaction.totalAmount)],
              ["Customer or vendor", transaction.customerName || transaction.vendorName],
              ["Receipt status", transaction.receiptStatus?.replaceAll("_", " ")],
              ["Review status", transaction.suspiciousStatus?.replaceAll("_", " ")],
            ].map(([label, value]) => <div key={label} className="grid grid-cols-2 gap-4 py-3 text-sm">
              <dt className="text-slate-500">{label}</dt><dd>{value || "—"}</dd>
            </div>)}
          </dl>
        </section>
      )}
      {section === "Line items" && <section aria-label="Line items" className="overflow-x-auto">
          <AccountingGrid className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Line</th>
                <th className="px-4 py-3">Account / Item</th>
                <th className="px-4 py-3">Job / Class / Location</th>
                <th className="px-4 py-3">Debit / Credit</th>
                <th className="px-4 py-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {detail.lines?.length ? detail.lines.map((line) => (
                <tr key={line.id} className="border-b border-slate-100">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-950">{line.description || `Line ${line.lineNum}`}</div>
                    <div className="text-xs text-slate-500">{line.detailType || "No detail type"} / {line.qboLineId || "No QBO line id"}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{line.accountName || line.accountRefId || "No account"}</div>
                    <div className="text-xs text-slate-500">{line.itemName || line.itemRefId || "No item"}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    <div>{line.customerName || line.customerRefId || "No customer/job"}</div>
                    <div className="text-xs text-slate-500">{[line.className || line.classRefId, line.departmentName || line.departmentRefId].filter(Boolean).join(" / ") || "No class/location"}</div>
                  </td>
                  <td className="px-4 py-3">
                    {line.postingType ? (
                      <Pill tone={line.postingType === "debit" ? "bg-sky-50 text-sky-800" : "bg-emerald-50 text-emerald-800"}>
                        {line.postingType === "debit" ? "Debit" : "Credit"}
                      </Pill>
                    ) : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="px-4 py-3 text-right font-semibold text-slate-950">{formatMoney(line.amount)}</td>
                </tr>
              )) : (
                <tr>
                  <td className="px-4 py-6 text-slate-600" colSpan={5}>No line items mirrored for this transaction yet.</td>
                </tr>
              )}
            </tbody>
          </AccountingGrid>
      </section>}


      {section === "Job link" && <section>
            <h4 className="text-lg font-semibold text-slate-950">Job Link</h4>
            <p className="mt-1 text-sm text-slate-600">Store the confirmed REBUILDIT job/project id for job-costing and handoff. This does not write to QuickBooks.</p>
            <form
              className="mt-3 flex flex-wrap gap-2"
              onSubmit={async (event) => {
                event.preventDefault();
                const cleanProjectId = localProjectId.trim();
                if (!cleanProjectId) return;
                await onReview?.(transaction.id, {
                  localProjectId: cleanProjectId,
                  missingDataStatus: "cleared",
                });
              }}
            >
              <input
                value={localProjectId}
                onChange={(event) => setJobDraft({ transactionId: transaction.id, value: event.target.value })}
                placeholder="Local job/project id"
                maxLength={160}
                className="min-h-9 min-w-0 flex-1 border border-slate-200 px-3 text-sm text-slate-800 outline-none"
              />
              <button
                type="submit"
                disabled={jobBusy || !localProjectId.trim()}
                className="inline-flex min-h-9 items-center border border-[#D1B064] bg-[#FFF8E5] px-3 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {jobBusy ? "Saving..." : "Save link"}
              </button>
            </form>
      </section>}

      {section === "Receipts" && <section>
            <h4 className="text-lg font-semibold text-slate-950">Receipt Evidence</h4>
            <div className="mt-3 space-y-2">
              {detail.cardReceiptCheck && <p className="text-sm">Company card reconciliation · {detail.transaction?.receiptStatus==="attached"?"attached":detail.cardReceiptCheck.state}{detail.cardReceiptCheck.evidence && " · "+detail.cardReceiptCheck.evidence}</p>}
              {detail.cardReceiptCheck?.sources?.map(source=>/^\d+$/.test(source.board)&&/^\d+$/.test(source.item)?<a key={source.key} className="block underline" href={`https://rebuildits-team.monday.com/boards/${source.board}/pulses/${source.item}`} target="_blank" rel="noreferrer">Review Monday receipt · {source.key}</a>:<p key={source.key}>{source.key}</p>)}
              {detail.receipts?.length ? detail.receipts.map((receipt) => (
                <div key={receipt.id} className="border-b border-slate-100 py-3 text-sm">
                  <div className="font-medium text-slate-900">{receipt.fileName}</div>
                  <div className="mt-1 text-slate-600">{receipt.uploadToQuickBooksStatus}</div>
                  {receipt.qboAttachableId ? <div className="mt-1 text-slate-500">Attachable {receipt.qboAttachableId}</div> : null}
                </div>
              )) : <p className="text-sm text-slate-600">No receipts uploaded for this transaction.</p>}
            </div>
      </section>}

      {section === "Review notes" && <section>
            <h4 className="text-lg font-semibold text-slate-950">Review Notes</h4>
            <form
              className="mt-3 space-y-3"
              onSubmit={async (event) => {
                event.preventDefault();
                const cleanBody = noteBody.trim();
                if (!cleanBody) return;
                if (!await onAddNote?.(transaction.id, { body: cleanBody, noteType })) return;
                setNoteBody("");
                setNoteType("review");
              }}
            >
              <textarea
                value={noteBody}
                onChange={(event) => setNoteBody(event.target.value)}
                rows={3}
                maxLength={4000}
                placeholder="Add cleanup context, accountant questions, or review decisions"
                className="w-full border-b border-slate-100 py-3 text-sm text-slate-800 outline-none"
              />
              <div className="flex flex-wrap gap-2">
                <SiteSelect
                  value={noteType}
                  onChange={(event) => setNoteType(event.target.value)}
                  className="min-h-9 border border-slate-200 bg-white px-3 text-sm text-slate-800"
                  aria-label="Transaction note type"
                >
                  <option value="review">Review note</option>
                  <option value="accountant">Accountant note</option>
                  <option value="internal">Internal note</option>
                </SiteSelect>
                <button
                  type="submit"
                  disabled={noteBusy || !noteBody.trim()}
                  className="inline-flex min-h-9 items-center border border-[#D1B064] bg-[#FFF8E5] px-3 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {noteBusy ? "Saving..." : "Add note"}
                </button>
              </div>
            </form>
            <div className="mt-4 space-y-2">
              {detail.notes?.length ? detail.notes.map((note) => (
                <div key={note.id} className="border-b border-slate-100 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Pill tone={note.noteType === "accountant" ? statusTone("pending") : ""}>{note.noteType}</Pill>
                    <span className="text-xs text-slate-500">{formatDateTime(note.createdAt)}</span>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-slate-700">{note.body}</p>
                </div>
              )) : <p className="text-sm text-slate-600">No review notes yet.</p>}
            </div>
      </section>}

      {section === "Source" && <section>
            <h4 className="text-lg font-semibold text-slate-950">Raw Mirror</h4>
            <div className="mt-3 space-y-2 text-sm text-slate-700">
              <p className="flex justify-between gap-3"><span>Source</span><strong>{detail.rawEntity?.source || "Not mirrored"}</strong></p>
              <p className="flex justify-between gap-3"><span>SyncToken</span><strong>{detail.rawEntity?.syncToken || "None"}</strong></p>
              <p className="flex justify-between gap-3"><span>Last synced</span><strong>{formatDateTime(detail.rawEntity?.lastSyncedAt)}</strong></p>
              <p className="flex justify-between gap-3"><span>Raw fields</span><strong>{Object.keys(detail.rawEntity?.payload || {}).length}</strong></p>
            </div>
      </section>}
    </div>
  );
}

function TransactionRowActions({ transaction, busyAction, onReview, onAddNote, onReceiptUpload }) {
  const receiptInput = useRef(null);
  const { id, entityType, docNumber, qboId, totalAmount, receiptStatus, missingDataStatus } = transaction;
  const actions = [
    { id: "clear", label: "Clear", run: () => onReview?.(id, {
      receiptStatus: ["missing", "required"].includes(receiptStatus) ? "waived" : undefined,
      missingDataStatus: "cleared",
      suspiciousStatus: "cleared",
    }) },
    { id: "require", label: "Needs info", run: () => onReview?.(id, {
      receiptStatus: "required",
      missingDataStatus: "needs_review",
    }) },
    { id: "flag", label: "Flag", run: () => onReview?.(id, {
      suspiciousStatus: "flagged",
      missingDataStatus: missingDataStatus === "complete" ? undefined : "needs_review",
    }) },
    { id: "note", label: "Send to accountant", run: () => onAddNote?.(id, {
      noteType: "accountant",
      body: `Sent to accountant review from transaction feed: ${entityType} ${docNumber || qboId} for ${formatMoney(totalAmount)}.`,
    }) },
    { id: "receipt", label: "Upload receipt" },
  ];
  return (
    <>
      <SiteSelect aria-label={`Actions for ${docNumber || qboId}`} className="accounting-grid__actions" value=""
        onChange={(event) => {
          const actionId = event.target.value;
          if (actionId === "receipt") receiptInput.current?.click();
          else actions.find((action) => action.id === actionId)?.run();
        }}>
        <option value="" disabled>Actions</option>
        {actions.map((action) => <option key={action.id} value={action.id} disabled={busyAction === `${action.id}:${id}`}>{action.label}</option>)}
      </SiteSelect>
      <input ref={receiptInput} type="file" hidden accept="image/*,application/pdf"
        disabled={busyAction === `receipt:${id}`} onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onReceiptUpload?.(id, file);
          event.target.value = "";
        }} />
    </>
  );
}

export function TransactionTable({ transactions = [], busyAction = "", onReview, onReceiptUpload, onOpenDetail, onAddNote, embedded = false }) {
  if (!transactions.length) {
    if (embedded) return null;
    return <EmptyState title="No mirrored transactions yet" body="Connect QuickBooks and run the initial import to populate bills, invoices, expenses, payments, deposits, transfers, and journal entries." />;
  }

  return (
    <div>
      <AccountingGrid className="min-w-full text-left text-sm">
        <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
          <tr>
            <th scope="col" className="accounting-grid__anchor">Document</th>
            <th scope="col">Type</th>
            <th className="px-4 py-3">Date</th>
            <th className="px-4 py-3">Source</th>
            <th className="px-4 py-3 text-right">Amount</th>
            <th
              className="px-4 py-3"
              title="Primary control-account posting; split transactions contain both debits and credits"
            >
              Debit / Credit
            </th>
            <th className="px-4 py-3">Receipt</th>
            <th className="px-4 py-3">Review</th>
            <th className="px-4 py-3">Job</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {transactions.map((transaction) => (
            <tr key={`${transaction.entityType}:${transaction.qboId}`} className="cursor-pointer border-b border-slate-100" onClick={event => {
              if (!event.target.closest("button,a,label,input,select,[role=combobox],[role=option]")) onOpenDetail?.(transaction.id);
            }}>
              <td className="accounting-grid__anchor">
                <div className="accounting-row-name"><button type="button" aria-label={`Details for ${transaction.docNumber || transaction.qboId}`} onClick={() => onOpenDetail?.(transaction.id)}
                  disabled={busyAction === `detail:${transaction.id}`} className="accounting-grid__record"
                  title={[transaction.docNumber || transaction.qboId, transaction.vendorName || transaction.customerName].filter(Boolean).join(" · ")}>
                  <span className="shrink-0 font-medium">{transaction.docNumber || transaction.qboId}</span>
                  <span className="truncate text-xs text-slate-500">{transaction.vendorName || transaction.customerName}</span>
                </button><button className="accounting-row-chat" type="button" aria-label={`Open updates for ${transaction.docNumber || transaction.qboId}`} onClick={()=>onOpenDetail?.(transaction.id)}><MessageSquare size={15}/></button></div>
              </td>
              <td>{transaction.entityType}</td>
              <td className="px-4 py-3 text-slate-600">{transaction.txnDate || "No date"}</td>
              <td className="px-4 py-3 text-slate-600">{transaction.source || "Mirror"}</td>
              <td className="px-4 py-3 text-right font-semibold text-slate-950">{transaction.postingSide === "credit" ? "−" : transaction.postingSide === "debit" ? "+" : ""}{formatMoney(["debit", "credit"].includes(transaction.postingSide) ? Math.abs(transaction.totalAmount) : transaction.totalAmount)}</td>
              <td
                className="accounting-grid__status"
                title={transaction.postingAccount ? `Primary posting to ${transaction.postingAccount}` : "Transaction posting classification"}
              >
                <Pill tone={transaction.postingSide === "debit" ? "bg-sky-50 text-sky-800" : transaction.postingSide === "credit" ? "bg-emerald-50 text-emerald-800" : ""}>
                  {({
                    debit: "Debit",
                    credit: "Credit",
                    non_posting: "Non-posting",
                    split: "Split",
                  })[transaction.postingSide] || "Unknown"}
                </Pill>
              </td>
              <td className="accounting-grid__status"><Pill tone={statusTone(transaction.receiptStatus)}>{transaction.receiptStatus}</Pill></td>
              <td className="px-4 py-3"><div className="flex items-center gap-1"><Pill tone={statusTone(transaction.approvalStatus)}>{transaction.approvalStatus}</Pill><Pill tone={statusTone(transaction.missingDataStatus)}>Info: {transaction.missingDataStatus || "complete"}</Pill>{transaction.suspiciousStatus === "flagged" && <Pill tone={statusTone("flagged")}>Flagged</Pill>}</div></td>
              <td className="px-4 py-3 text-slate-600">{transaction.localProjectId || "Unassigned"}</td>
              <td>
                <TransactionRowActions transaction={transaction} busyAction={busyAction} onReview={onReview}
                  onAddNote={onAddNote} onReceiptUpload={onReceiptUpload} />
              </td>
            </tr>
          ))}
        </tbody>
      </AccountingGrid>
    </div>
  );
}

function TransactionWorkspace({
  workspace,
  busyAction,
  onReview,
  onReceiptUpload,
  onOpenDetail,
  onAddNote,
}) {
  const [rows, setRows] = useState([]);
  const [pageInfo, setPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [search, setSearch] = useState("");
  const [entityType, setEntityType] = useState("");
  const [attention, setAttention] = useState(workspace.defaultAttention || "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revision = useContext(AccountingRevision);
  const loadRows = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "50");
      if (cursor) params.set("cursor", cursor);
      if (entityType) params.set("entityType", entityType);
      if (!entityType && workspace.entityTypes?.length) params.set("entityTypes", workspace.entityTypes.join(","));
      if (attention) params.set("attention", attention);
      if (search.trim()) params.set("search", search.trim());
      const response = await fetch(`/api/dashboard/accounting/transactions?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || `Unable to load ${workspace.title}.`);
      }
      setRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || `Unable to load ${workspace.title}.`));
    } finally {
      setLoading(false);
    }
  }, [attention, entityType, search, workspace.entityTypes, workspace.title]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadRows({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadRows, revision]);

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">{workspace.title}</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">{workspace.body}</p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(220px,1fr)_220px_220px]">
          <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3">
            <Search className="h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={`Search ${workspace.title.toLowerCase()}`}
              className="min-h-8 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <SiteSelect
            value={attention}
            onChange={(event) => setAttention(event.target.value)}
            className="min-h-10 border border-slate-200 bg-white px-3 text-sm text-slate-800"
            aria-label={`${workspace.title} attention filter`}
          >
            {TRANSACTION_FILTERS.map((filter) => (
              <option key={filter.id} value={filter.id}>{filter.label}</option>
            ))}
          </SiteSelect>
          <SiteSelect
            value={entityType}
            onChange={(event) => setEntityType(event.target.value)}
            className="min-h-10 border border-slate-200 bg-white px-3 text-sm text-slate-800"
            aria-label={`${workspace.title} transaction type`}
          >
            <option value="">All workspace types</option>
            {workspace.entityTypes.map((type) => (
              <option key={type} value={type}>{type}</option>
            ))}
          </SiteSelect>
        </div>
      </section>

      {error ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">{error}</div> : null}
      <TransactionTable
        transactions={rows}
        busyAction={busyAction}
        onReview={onReview}
        onReceiptUpload={onReceiptUpload}
        onOpenDetail={onOpenDetail}
        onAddNote={onAddNote}
      />
      {pageInfo?.hasNextPage ? (
        <AccountingNextPage cursor={pageInfo.nextCursor} loading={loading} onLoad={() => loadRows({ reset: false, cursor: pageInfo.nextCursor })}/>
      ) : null}
    </div>
  );
}

function payloadPreview(value) {
  if (value === null || value === undefined || value === "") return "None";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function ApprovalPayloadReview({ approval }) {
  const request = approval?.requestPayload || {};
  if(approval.actionType === "review_receipt")return <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
    <span className="font-semibold">{request.total==null?"—":Number(request.total).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} {request.currency||"USD"}</span>
    <span>{String(request.receiptDate||"").slice(0,10)}</span>
    <span>COGS</span>
    <a href={request.attachmentUrl} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline">Receipt</a>
    {request.customerId?<a href={`/dashboard?tab=customers&customerId=${request.customerId}&customerSection=Documents`} className="text-blue-700 underline">Customer</a>:null}
  </div>;

  const result = approval?.resultPayload || {};
  const executable = EXECUTABLE_WRITEBACK_ACTION_TYPES.includes(approval?.actionType);
  const rows = [
    ["Reason", request.reason || request.reviewerNote || request.note || approval.summary],
    ["Before", request.before || request.beforePayload || request.current || request.currentPayload],
    ["Proposed", request.proposed || request.proposedPayload || request.patch || request.update || request],
    ["Diff", request.diff || request.diffJson],
    ["Result", Object.keys(result).length ? result : null],
  ].filter(([, value]) => value !== undefined && value !== null && value !== "");

  return (
    <div className="mt-4 border-t border-slate-200 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-sm font-semibold text-slate-950">Review packet</h5>
        <Pill tone={executable ? statusTone("pending") : ""}>
          {executable ? "Executable after approval" : "Queue only"}
        </Pill>
      </div>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0 border-t border-slate-100 pt-2">
            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">{label}</div>
            <pre className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 text-slate-700">
              {payloadPreview(value)}
            </pre>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500">
        QuickBooks write-back remains blocked until a permitted reviewer approves, and only supported approved action types can execute.
      </p>
    </div>
  );
}

function WritebackRequestPanel({ busyAction, onQueue }) {
  const [draft, setDraft] = useState({
    actionType: "update",
    riskLevel: "normal",
    realmId: "",
    entityType: "Invoice",
    qboId: "",
    syncToken: "",
    sendTo: "",
    periodRiskAcknowledged: false,
    summary: "",
    reason: "",
    patchText: "{\n  \"PrivateNote\": \"Reviewed by accounting\"\n}",
  });
  const [formError, setFormError] = useState("");
  const needsSyncToken = ["update", "delete", "void"].includes(draft.actionType);
  const needsPatch = ["create", "update"].includes(draft.actionType);
  const needsQboId = draft.actionType !== "create";
  const needsRecipient = ["send", "email"].includes(draft.actionType);

  async function submitWriteback(event) {
    event.preventDefault();
    setFormError("");
    let proposed = null;
    if (needsPatch) {
      try {
        proposed = JSON.parse(draft.patchText || "{}");
      } catch {
        setFormError("Patch must be valid JSON.");
        return;
      }
      if (!proposed || Array.isArray(proposed) || typeof proposed !== "object" || !Object.keys(proposed).length) {
        setFormError("Sparse updates need at least one proposed field.");
        return;
      }
    }
    if (!draft.entityType.trim() || (needsQboId && !draft.qboId.trim())) {
      setFormError("QuickBooks entity type and id are required.");
      return;
    }
    if (needsSyncToken && !draft.syncToken.trim()) {
      setFormError("SyncToken is required for update, delete, and void actions.");
      return;
    }

    const requestPayload = {
      reason: draft.reason.trim(),
      ...(draft.syncToken.trim() ? { syncToken: draft.syncToken.trim() } : {}),
      ...(needsPatch ? { proposed } : {}),
      ...(needsRecipient && draft.sendTo.trim() ? { sendTo: draft.sendTo.trim() } : {}),
      ...(draft.periodRiskAcknowledged ? { periodRiskAcknowledged: true } : {}),
    };
    const summary = draft.summary.trim() ||
      `${draft.actionType} ${draft.entityType.trim()}${draft.qboId.trim() ? ` ${draft.qboId.trim()}` : ""} after accounting review.`;
    const queued = await onQueue({
      realmId: draft.realmId.trim() || null,
      entityType: draft.entityType.trim(),
      qboId: draft.qboId.trim() || null,
      actionType: draft.actionType,
      riskLevel: draft.riskLevel,
      summary,
      requestPayload,
    });
    if (queued) {
      setDraft((current) => ({
        ...current,
        qboId: "",
        syncToken: "",
        sendTo: "",
        periodRiskAcknowledged: false,
        summary: "",
        reason: "",
      }));
    }
  }

  return (
    <section className="border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">Queue QuickBooks Writeback</h3>
          <p className="mt-1 text-sm text-slate-600">
            Create a reviewer-visible request for supported QuickBooks updates, deletes, voids, and sales-form sends. Execution still requires approval.
          </p>
        </div>
        <Pill tone={statusTone("pending")}>approval required</Pill>
      </div>
      <form className="mt-5 grid gap-3 xl:grid-cols-4" onSubmit={submitWriteback}>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Action
          <SiteSelect
            className="min-h-10 border border-slate-200 px-3 text-sm"
            value={draft.actionType}
            onChange={(event) => setDraft((current) => ({ ...current, actionType: event.target.value }))}
          >
            {WRITEBACK_ACTION_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </SiteSelect>
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Risk
          <SiteSelect
            className="min-h-10 border border-slate-200 px-3 text-sm"
            value={draft.riskLevel}
            onChange={(event) => setDraft((current) => ({ ...current, riskLevel: event.target.value }))}
          >
            <option value="normal">Normal</option>
            <option value="high">High</option>
          </SiteSelect>
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Realm ID
          <input className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.realmId} onChange={(event) => setDraft((current) => ({ ...current, realmId: event.target.value }))} placeholder="QuickBooks realm" />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Entity type
          <input className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.entityType} onChange={(event) => setDraft((current) => ({ ...current, entityType: event.target.value }))} placeholder="Invoice, Bill, Vendor" />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          QuickBooks ID
          <input className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.qboId} onChange={(event) => setDraft((current) => ({ ...current, qboId: event.target.value }))} placeholder={needsQboId ? "QBO entity id" : "Assigned by QuickBooks"} disabled={!needsQboId} />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          SyncToken
          <input className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.syncToken} onChange={(event) => setDraft((current) => ({ ...current, syncToken: event.target.value }))} placeholder={needsSyncToken ? "Required" : "Optional"} />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Send to
          <input className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.sendTo} onChange={(event) => setDraft((current) => ({ ...current, sendTo: event.target.value }))} placeholder="customer@example.com" />
        </label>
        <label className="flex min-h-10 items-center gap-2 border border-slate-200 px-3 text-sm font-medium text-slate-700">
          <input
            type="checkbox"
            checked={draft.periodRiskAcknowledged}
            onChange={(event) => setDraft((current) => ({ ...current, periodRiskAcknowledged: event.target.checked }))}
          />
          Closed/old period reviewed
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Summary
          <input className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.summary} onChange={(event) => setDraft((current) => ({ ...current, summary: event.target.value }))} placeholder="Reviewer-facing title" />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700 xl:col-span-2">
          Reason
          <textarea className="min-h-24 border border-slate-200 p-3 text-sm" value={draft.reason} onChange={(event) => setDraft((current) => ({ ...current, reason: event.target.value }))} placeholder="Why this writeback is needed" />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700 xl:col-span-2">
          {draft.actionType === "create" ? "Create payload" : "Sparse update patch"}
          <textarea className="min-h-24 border border-slate-200 p-3 font-mono text-xs" value={draft.patchText} onChange={(event) => setDraft((current) => ({ ...current, patchText: event.target.value }))} disabled={!needsPatch} />
        </label>
        {formError ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900 xl:col-span-4">{formError}</div> : null}
        <div className="xl:col-span-4">
          <button
            type="submit"
            disabled={busyAction === "queueWriteback"}
            className="inline-flex min-h-10 items-center gap-2 border border-[#D1B064] bg-[#FFF8E5] px-4 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "queueWriteback" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardCheck className="h-4 w-4" />}
            Queue writeback
          </button>
        </div>
      </form>
    </section>
  );
}

function ApprovalsPanel({ approvals = [], permissions = {}, busyAction, onDecision, onExecute, onQueue }) {
  const inspect = useContext(AccountingRecordContext);
  return (
    <div className="space-y-3">
      <WritebackRequestPanel busyAction={busyAction} onQueue={onQueue} />
      {!approvals.length ? (
        <EmptyState title="No pending QuickBooks writebacks" body="AI-assisted actions, edits, deletes, sends, receipt uploads, and mapping changes will land here before anything is executed against QuickBooks." />
      ) : null}
      {approvals.map((approval) => {
        const executable = EXECUTABLE_WRITEBACK_ACTION_TYPES.includes(approval.actionType);
        return (
          <section key={approval.id} className="border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={statusTone(approval.status)}>{approval.status}</Pill>
                  <Pill>{approval.actionType === "review_receipt" ? "Receipt" : approval.actionType}</Pill>
                  <Pill tone={approval.riskLevel === "high" ? statusTone("failed") : ""}>{approval.riskLevel}</Pill>
                </div>
                <h4 className="mt-3 font-semibold text-slate-950"><button onClick={() => inspect?.({...approval,entityType:"@approval",qboId:approval.id,displayName:approval.summary})}>{approval.summary}</button></h4>
                <p className="mt-1 text-sm text-slate-600">
                  {approval.entityType || "Entity"} {approval.qboId ? `#${approval.qboId}` : ""} requested {formatDateTime(approval.createdAt)}
                </p>
              </div>
              <div className="flex gap-2">
                {approval.status === "pending" ? (
                  <>
                  <button
                    type="button"
                    disabled={!permissions.canApproveWriteback || busyAction === `approve:${approval.id}`}
                    onClick={() => onDecision(approval.id, "approved")}
                    className="inline-flex min-h-9 items-center border border-emerald-200 bg-emerald-50 px-3 text-sm font-semibold text-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={!permissions.canApproveWriteback || busyAction === `reject:${approval.id}`}
                    onClick={() => onDecision(approval.id, "rejected")}
                    className="inline-flex min-h-9 items-center border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Reject
                  </button>
                  </>
                ) : null}
                {approval.status === "approved" && executable ? (
                  <button
                    type="button"
                    disabled={!permissions.canApproveWriteback || busyAction === `execute:${approval.id}`}
                    onClick={() => onExecute(approval.id)}
                    className="inline-flex min-h-9 items-center border border-[#D1B064] bg-[#FFF8E5] px-3 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Execute
                  </button>
                ) : null}
              </div>
            </div>
            <ApprovalPayloadReview approval={approval} />
          </section>
        );
      })}
    </div>
  );
}

function MappingControls({ busyAction, onAction }) {
  const [jobMapping, setJobMapping] = useState({
    localJobId: "",
    qboCustomerId: "",
    qboClassId: "",
    qboDepartmentId: "",
  });
  const [accountMapping, setAccountMapping] = useState({
    qboAccountId: "",
    localCategory: "",
    jobCostRelevant: false,
    requiresReceipt: false,
    requiresJobAssignment: false,
    suspiciousIfUncategorized: false,
  });

  return (
    <section className="border border-slate-200 bg-white p-5">
      <h3 className="text-lg font-semibold text-slate-950">Confirmed Mappings</h3>
      <p className="mt-1 text-sm text-slate-600">AI can suggest mappings later; these controls store human-confirmed project and account rules.</p>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            onAction("jobMapping", "/api/dashboard/accounting/mappings", {
              kind: "job",
              ...jobMapping,
              qboProjectRefId: jobMapping.qboCustomerId,
              mappingConfidence: 100,
            });
          }}
        >
          <p className="font-semibold text-slate-900">Job to QuickBooks mapping</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <input className="min-h-10 border border-slate-200 px-3 text-sm" placeholder="Local job/project id" value={jobMapping.localJobId} onChange={(event) => setJobMapping((current) => ({ ...current, localJobId: event.target.value }))} />
            <input className="min-h-10 border border-slate-200 px-3 text-sm" placeholder="QBO customer/project id" value={jobMapping.qboCustomerId} onChange={(event) => setJobMapping((current) => ({ ...current, qboCustomerId: event.target.value }))} />
            <input className="min-h-10 border border-slate-200 px-3 text-sm" placeholder="QBO class id" value={jobMapping.qboClassId} onChange={(event) => setJobMapping((current) => ({ ...current, qboClassId: event.target.value }))} />
            <input className="min-h-10 border border-slate-200 px-3 text-sm" placeholder="QBO department/location id" value={jobMapping.qboDepartmentId} onChange={(event) => setJobMapping((current) => ({ ...current, qboDepartmentId: event.target.value }))} />
          </div>
          <button type="submit" disabled={busyAction === "jobMapping"} className="inline-flex min-h-9 items-center border border-[#D1B064] bg-[#FFF8E5] px-3 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2] disabled:opacity-50">
            Save job mapping
          </button>
        </form>

        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            onAction("accountMapping", "/api/dashboard/accounting/mappings", {
              kind: "account",
              ...accountMapping,
            });
          }}
        >
          <p className="font-semibold text-slate-900">Account cleanup rules</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <input className="min-h-10 border border-slate-200 px-3 text-sm" placeholder="QBO account id" value={accountMapping.qboAccountId} onChange={(event) => setAccountMapping((current) => ({ ...current, qboAccountId: event.target.value }))} />
            <input className="min-h-10 border border-slate-200 px-3 text-sm" placeholder="Local category" value={accountMapping.localCategory} onChange={(event) => setAccountMapping((current) => ({ ...current, localCategory: event.target.value }))} />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              ["jobCostRelevant", "Job-cost relevant"],
              ["requiresReceipt", "Requires receipt"],
              ["requiresJobAssignment", "Requires job assignment"],
              ["suspiciousIfUncategorized", "Flag uncategorized"],
            ].map(([key, label]) => (
              <label key={key} className="flex min-h-9 items-center gap-2 border border-slate-200 px-3 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(accountMapping[key])}
                  onChange={(event) => setAccountMapping((current) => ({ ...current, [key]: event.target.checked }))}
                />
                {label}
              </label>
            ))}
          </div>
          <button type="submit" disabled={busyAction === "accountMapping"} className="inline-flex min-h-9 items-center border border-[#D1B064] bg-[#FFF8E5] px-3 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2] disabled:opacity-50">
            Save account rule
          </button>
        </form>
      </div>
    </section>
  );
}

function SettingsPanel({ snapshot, busyAction, onAction }) {
  const rawCounts = snapshot?.summary?.rawEntityCounts || {};
  const entities = Object.entries(rawCounts).sort(([a], [b]) => a.localeCompare(b));
  const company = snapshot?.companyProfile || {};
  const books = snapshot?.booksConfiguration || {};

  return (
    <div className="space-y-4">
      <FeatureAvailabilityPanel features={snapshot?.featureAvailability || []} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section className="border border-slate-200 bg-white p-5">
          <h3 className="text-lg font-semibold text-slate-950">QuickBooks Company</h3>
          <p className="mt-1 text-sm text-slate-600">CompanyInfo is mirrored read-only and used to validate connected-company assumptions.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <StatCell label="Company" value={company.companyName || "Not synced"} detail={company.legalName || "Legal name unavailable"} />
            <StatCell label="Country" value={company.country || "Unknown"} detail={company.address || "Address unavailable"} />
            <StatCell label="Contact" value={company.email || company.phone || "Unknown"} detail={company.website || "Website unavailable"} />
            <StatCell label="Last CompanyInfo sync" value={formatDateTime(company.lastSyncedAt)} detail={company.synced ? "Mirrored from QuickBooks" : "Run import to populate"} />
          </div>
          {company.warnings?.length ? (
            <div className="mt-4 space-y-2">
              {company.warnings.map((warning) => (
                <p key={warning} className="border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{warning}</p>
              ))}
            </div>
          ) : null}
        </section>

        <section className="border border-slate-200 bg-white p-5">
          <h3 className="text-lg font-semibold text-slate-950">Books Configuration</h3>
          <p className="mt-1 text-sm text-slate-600">Preferences determine how reliable class, location, item, and inventory-based job costing can be.</p>
          <div className="mt-4 space-y-3 text-sm">
            {[
              ["Class tracking", books.classesEnabled],
              ["Department / location tracking", books.locationsEnabled],
              ["Product / service items", books.itemsEnabled],
              ["Inventory quantities", books.inventoryEnabled],
              ["Purchase orders", books.purchaseOrdersEnabled],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-3 border border-slate-200 px-3 py-2">
                <span className="text-slate-700">{label}</span>
                <Pill tone={value === true ? statusTone("completed") : value === false ? statusTone("pending") : ""}>
                  {value === null || value === undefined ? "Unknown" : value ? "Enabled" : "Disabled"}
                </Pill>
              </div>
            ))}
          </div>
          {books.warnings?.length ? (
            <div className="mt-4 space-y-2">
              {books.warnings.map((warning) => (
                <p key={warning} className="border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{warning}</p>
              ))}
            </div>
          ) : null}
        </section>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section className="border border-slate-200 bg-white p-5">
          <h3 className="text-lg font-semibold text-slate-950">Local Mirror Coverage</h3>
          <p className="mt-1 text-sm text-slate-600">Raw QuickBooks payloads are stored before normalized parsing so missing fields can be recovered later.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {entities.length ? entities.map(([entityType, count]) => (
              <div key={entityType} className="flex items-center justify-between border border-slate-200 px-3 py-2 text-sm">
                <span className="font-medium text-slate-800">{entityType}</span>
                <span className="text-slate-600">{count}</span>
              </div>
            )) : <p className="text-sm text-slate-600">No mirrored entities yet.</p>}
          </div>
        </section>

        <section className="border border-slate-200 bg-white p-5">
          <h3 className="text-lg font-semibold text-slate-950">Mapping Workspaces</h3>
          <div className="mt-4 space-y-3 text-sm text-slate-700">
            <p className="border border-slate-200 p-3">Chart of accounts to job-cost categories</p>
            <p className="border border-slate-200 p-3">Customers and projects to REBUILDIT jobs</p>
            <p className="border border-slate-200 p-3">Classes to divisions, crews, and service lines</p>
            <p className="border border-slate-200 p-3">Departments/locations to operating branches</p>
          </div>
        </section>
      </div>
      <MappingControls busyAction={busyAction} onAction={onAction} />
    </div>
  );
}

function MonthCloseControls({ closeControls = {}, blockers = {}, busyAction, onAction }) {
  const [draft, setDraft] = useState({
    periodStart: "",
    periodEnd: "",
    status: "closed",
    notes: "",
  });
  const [formError, setFormError] = useState("");
  const periods = closeControls.periods || [];

  async function submitPeriod(event) {
    event.preventDefault();
    setFormError("");
    if (!draft.periodStart || !draft.periodEnd) {
      setFormError("Period start and end are required.");
      return;
    }
    const response = await onAction("closePeriod", "/api/dashboard/accounting/close-periods", {
      periodStart: draft.periodStart,
      periodEnd: draft.periodEnd,
      status: draft.status,
      notes: draft.notes,
      exceptionsRemaining: blockers.missingReceipts + blockers.missingData + blockers.suspiciousTransactions + blockers.pendingWriteback,
    });
    if (response) {
      setDraft((current) => ({ ...current, notes: "" }));
    }
  }

  return (
    <section className="border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">Month Close Controls</h3>
          <p className="mt-1 text-sm text-slate-600">
            Local close periods protect reviewed months inside REBUILDIT. They do not close periods inside QuickBooks.
          </p>
        </div>
        <Pill tone={closeControls.pendingWritebacksInClosedPeriods ? statusTone("failed") : statusTone("completed")}>
          {closeControls.latestClosedPeriodEnd ? `closed through ${formatDate(closeControls.latestClosedPeriodEnd)}` : "no local lock"}
        </Pill>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <StatCell label="Closed-period txns" value={closeControls.closedPeriodTransactionCount || 0} detail="Mirrored transactions covered by local locks" icon={ShieldCheck} />
        <StatCell label="Closed-period issues" value={closeControls.unresolvedClosedPeriodTransactionCount || 0} detail="Receipts, missing data, suspicious items, approvals" icon={AlertTriangle} />
        <StatCell label="Old unresolved" value={closeControls.oldUnresolvedTransactionCount || 0} detail="Open cleanup older than 90 days" icon={FileText} />
        <StatCell label="Closed writebacks" value={closeControls.pendingWritebacksInClosedPeriods || 0} detail="Pending or approved changes in locked months" icon={ClipboardCheck} />
      </div>

      <form className="mt-5 grid gap-3 xl:grid-cols-[160px_160px_160px_minmax(0,1fr)_auto]" onSubmit={submitPeriod}>
        <div className="grid gap-1 text-sm font-medium text-slate-700 xl:col-span-2">Period
          <TimecardDateRange accounting fromDay={draft.periodStart} throughDay={draft.periodEnd} setFromDay={periodStart=>setDraft(current=>({...current,periodStart}))} setThroughDay={periodEnd=>setDraft(current=>({...current,periodEnd}))}/>
        </div>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Status
          <SiteSelect className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value }))}>
            <option value="closed">Closed locally</option>
            <option value="reviewing">Reviewing</option>
            <option value="reopened">Reopened</option>
            <option value="open">Open</option>
          </SiteSelect>
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Notes
          <input className="min-h-10 border border-slate-200 px-3 text-sm" value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="Reviewer note" />
        </label>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={busyAction === "closePeriod"}
            className="inline-flex min-h-10 items-center gap-2 border border-[#D1B064] bg-[#FFF8E5] px-4 text-sm font-semibold text-slate-950 hover:bg-[#F7EAC2] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "closePeriod" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Save period
          </button>
        </div>
        {formError ? <div className="border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900 xl:col-span-5">{formError}</div> : null}
      </form>

      <div className="mt-5 overflow-hidden border border-slate-200">
        {!periods.length ? (
          <div className="p-4 text-sm text-slate-600">No local close periods have been recorded yet.</div>
        ) : (
          <AccountingGrid className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Period</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Exceptions</th>
                <th className="px-4 py-3">Closed</th>
                <th className="px-4 py-3">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {periods.map((period) => (
                <AccountingRecordRow record={{ ...period, entityType:"@period", qboId:period.id, displayName:period.periodEnd }} key={period.id}>
                  <td className="px-4 py-3 font-medium text-slate-950">{formatDate(period.periodStart)} - {formatDate(period.periodEnd)}</td>
                  <td className="px-4 py-3"><Pill tone={period.status === "closed" ? statusTone("completed") : statusTone("pending")}>{period.status}</Pill></td>
                  <td className="px-4 py-3">{period.exceptionsRemaining || 0}</td>
                  <td className="px-4 py-3">{formatDateTime(period.closedAt)}</td>
                  <td className="px-4 py-3 text-slate-600">{period.notes || "-"}</td>
                </AccountingRecordRow>
              ))}
            </tbody>
          </AccountingGrid>
        )}
      </div>
    </section>
  );
}

export function MonthClosePanel({ snapshot = {}, summary = {}, busyAction, onAction, onNavigate }) {
  const monthClose = snapshot?.monthClose || {};
  const checklist = monthClose.checklist || [];
  const packet = snapshot?.accountantPacket || {};
  const blockers = packet.blockers || {};
  const closeBlockers = {
    missingReceipts: blockers.missingReceipts ?? summary.missingReceipts ?? 0,
    missingData: blockers.missingData ?? summary.missingData ?? 0,
    suspiciousTransactions: blockers.suspiciousTransactions ?? summary.suspiciousTransactions ?? 0,
    pendingWriteback: blockers.pendingWriteback ?? summary.pendingWriteback ?? 0,
  };
  const completed = monthClose.completedCount || 0;
  const total = monthClose.totalCount || checklist.length || 0;
  const percent = total ? Math.round((completed / total) * 100) : 0;

  function runChecklistAction(item) {
    if (item.action === "sync") {
      return onAction("manualSync", "/api/qbo/sync/manual", { mode: "incremental" });
    }
    if (item.action === "cdc") {
      return onAction("cdc", "/api/qbo/sync/cdc", { lookbackDays: 3 });
    }
    if (item.action === "reports") {
      return onAction("queueCloseReports", "/api/dashboard/accounting/reports", {
        reportTypes: CLOSE_PACKET_REPORT_TYPES,
        accountingMethod: "Accrual",
        executeNow: false,
      });
    }
    onNavigate?.(item.target || "overview");
    return null;
  }

  return (
    <div className="space-y-4">
      <section className="border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-950">Month Close Checklist</h3>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">
              Operational close workflow from mirrored QuickBooks data. Complete sync, CDC, reports, exceptions, approvals, accountant packet, and the local month lock before carrying the same workflow into mobile.
            </p>
          </div>
          <Pill tone={monthClose.ready ? statusTone("completed") : statusTone("pending")}>{percent}% complete</Pill>
        </div>
        <nav aria-label="Month close progress" className="mt-5 flex flex-wrap gap-x-6 gap-y-3 text-sm text-slate-700">
          <a href="#month-close-checklist" className="underline">Completed: {completed}/{total} · Open items: {monthClose.openCount || 0}</a>
          <button type="button" onClick={() => onNavigate?.("handoff")} className="underline">Packet readiness: {packet.readinessScore ?? monthClose.readinessScore ?? 0}%</button>
          <a href="#month-close-controls" className="underline">Local lock: {snapshot?.closeControls?.latestClosedPeriodEnd ? formatDate(snapshot.closeControls.latestClosedPeriodEnd) : "Not locked"}</a>
        </nav>
      </section>

      <section className="border border-slate-200 bg-white p-5">
        <div className="overflow-x-auto border border-slate-200">
          <AccountingGrid id="month-close-checklist" className="min-w-full scroll-mt-20 text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="px-4 py-3">Step</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Count</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {checklist.map((item) => (
                <tr key={item.id}>
                  <td className="px-4 py-3">
                    <div className="flex items-start gap-2">
                      {item.status === "completed" ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      )}
                      <div>
                        <button type="button" onClick={() => runChecklistAction(item)} disabled={Boolean(busyAction)} className="text-left font-semibold text-slate-950 hover:underline">{item.title}</button>
                        <p className="mt-1 text-xs text-slate-500">{item.detail}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3"><Pill tone={statusTone(item.status)}>{item.status}</Pill></td>
                  <td className="px-4 py-3 font-semibold text-slate-950"><button type="button" onClick={() => runChecklistAction(item)} disabled={Boolean(busyAction)} className="hover:underline" aria-label={`Open ${item.title}`}>{item.count || 0}</button></td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      disabled={["sync", "cdc", "reports"].includes(item.action) && Boolean(busyAction)}
                      onClick={() => runChecklistAction(item)}
                      className="min-h-8 border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {item.action === "sync" ? "Queue sync" : item.action === "cdc" ? "Run CDC" : item.action === "reports" ? "Queue reports" : "Open"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </AccountingGrid>
        </div>
      </section>

      <div id="month-close-controls" className="scroll-mt-20"><MonthCloseControls closeControls={snapshot?.closeControls || {}} blockers={closeBlockers} busyAction={busyAction} onAction={onAction} /></div>
    </div>
  );
}

function HandoffPanel({ snapshot = {}, summary = {}, busyAction, onAction }) {
  const packet = snapshot?.accountantPacket || {};
  const evidence = packet.evidence || {};
  const blockers = packet.blockers || {};
  const syncWarnings = snapshot?.syncHealthWarnings || [];
  const reports = snapshot?.reportSnapshots || [];
  const closeControls = snapshot?.closeControls || {};
  const closeBlockers = {
    missingReceipts: blockers.missingReceipts ?? summary.missingReceipts ?? 0,
    missingData: blockers.missingData ?? summary.missingData ?? 0,
    suspiciousTransactions: blockers.suspiciousTransactions ?? summary.suspiciousTransactions ?? 0,
    pendingWriteback: blockers.pendingWriteback ?? summary.pendingWriteback ?? 0,
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section className="border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-slate-950">Accountant / Bookkeeper Packet</h3>
              <p className="mt-1 max-w-3xl text-sm text-slate-600">
                Close-readiness summary, cleanup transactions, local review notes, receipt evidence, approval queue, and report freshness for human review.
              </p>
            </div>
            <Pill tone={(packet.readinessScore || 0) >= 85 ? statusTone("completed") : statusTone("pending")}>
              {packet.readinessScore ?? 0}% ready
            </Pill>
          </div>
          <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <StatCell label="Cleanup blockers" value={packet.cleanupIssueCount || 0} detail="Receipts, missing data, suspicious items, approvals" icon={AlertTriangle} />
            <StatCell label="Fresh reports" value={packet.reportFreshnessCount || 0} detail={`${reports.length} latest snapshots loaded`} icon={BarChart3} />
            <StatCell label="Receipt evidence" value={evidence.receiptCount || 0} detail={`${evidence.uploaded || 0} attached in QuickBooks`} icon={Paperclip} />
            <StatCell label="Queued receipt writes" value={evidence.queuedForApproval || 0} detail={`${evidence.failed || 0} failed uploads`} icon={ClipboardCheck} />
          </div>
          <a
            href="/api/dashboard/accounting/handoff"
            className="mt-5 inline-flex min-h-10 items-center gap-2 border border-slate-900 bg-slate-950 px-4 text-sm font-semibold text-white"
          >
            <Download className="h-4 w-4" />
            Download close packet CSV
          </a>
        </section>

        <section className="border border-slate-200 bg-white p-5">
          <h3 className="text-lg font-semibold text-slate-950">Close Readiness</h3>
          <div className="mt-4 space-y-3 text-sm text-slate-700">
            <p className="flex items-center justify-between border border-slate-200 p-3"><span>Missing receipts</span><strong>{blockers.missingReceipts ?? summary.missingReceipts ?? 0}</strong></p>
            <p className="flex items-center justify-between border border-slate-200 p-3"><span>Missing data</span><strong>{blockers.missingData ?? summary.missingData ?? 0}</strong></p>
            <p className="flex items-center justify-between border border-slate-200 p-3"><span>Suspicious charges</span><strong>{blockers.suspiciousTransactions ?? summary.suspiciousTransactions ?? 0}</strong></p>
            <p className="flex items-center justify-between border border-slate-200 p-3"><span>Pending writeback approvals</span><strong>{blockers.pendingWriteback ?? summary.pendingWriteback ?? 0}</strong></p>
          </div>
        </section>
      </div>

      <MonthCloseControls closeControls={closeControls} blockers={closeBlockers} busyAction={busyAction} onAction={onAction} />

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="border border-slate-200 bg-white p-5">
          <h3 className="text-lg font-semibold text-slate-950">Last Export</h3>
          <div className="mt-4 space-y-3 text-sm text-slate-700">
            <p className="flex items-center justify-between border border-slate-200 p-3"><span>Exported</span><strong>{formatDateTime(packet.lastExportAt)}</strong></p>
            <p className="flex items-center justify-between border border-slate-200 p-3"><span>By user</span><strong>{packet.lastExportedByUserId || "None"}</strong></p>
            <p className="flex items-center justify-between border border-slate-200 p-3"><span>Limit</span><strong>{packet.lastExportLimit || "Default"}</strong></p>
          </div>
        </section>

        <section className="border border-slate-200 bg-white p-5">
          <h3 className="text-lg font-semibold text-slate-950">Evidence Status</h3>
          <div className="mt-4 space-y-3 text-sm text-slate-700">
            <p className="flex items-center justify-between border border-slate-200 p-3"><span>Last upload</span><strong>{formatDateTime(evidence.lastUploadedAt)}</strong></p>
            <p className="flex items-center justify-between border border-slate-200 p-3"><span>Queued</span><strong>{evidence.queuedForApproval || 0}</strong></p>
            <p className="flex items-center justify-between border border-slate-200 p-3"><span>Failed</span><strong>{evidence.failed || 0}</strong></p>
          </div>
        </section>

        <section className="border border-slate-200 bg-white p-5">
          <h3 className="text-lg font-semibold text-slate-950">Sync Warnings</h3>
          <div className="mt-4 space-y-2 text-sm">
            {syncWarnings.length ? syncWarnings.slice(0, 4).map((warning) => (
              <p key={warning} className="border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">{warning}</p>
            )) : <p className="border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">No sync warnings in the latest snapshot.</p>}
          </div>
        </section>
      </div>
    </div>
  );
}

export function AccountingTab({ userName } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const [layout, setLayout] = useState(null);
  const [selectedSubtab, setActiveSubtab] = useState(() => requestedView("accounting", "accountingView") || null);
  const modules = layout?.pins || DEFAULT_ACCOUNTING_PINS;
  const bookGroup = booksWorkspaces.find(group=>group.pages.some(([id])=>id===selectedSubtab));
  const bookTitle = bookGroup?.pages.find(([id])=>id===selectedSubtab)?.[1];
  const quickBooksPage = accountingPages.find(page => page.id === selectedSubtab);
  const [advancedSearch,setAdvancedSearch] = useState(false);
  const showTransactions = selectedSubtab === "transactions";
  const [record, setRecord] = useState(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    const realmId=params.get("accountingRealm"), entityType=params.get("accountingType"), qboId=params.get("accountingRecord");
    return realmId && entityType && qboId ? {realmId,entityType,qboId,openUpdates:true,updateId:params.get("accountingUpdate")} : null;
  });
  const detailRequest = useRef(0);
  const [query, setQuery] = useState("");
  const [transactionRows, setTransactionRows] = useState([]);
  const [transactionPageInfo, setTransactionPageInfo] = useState({ hasNextPage: false, nextCursor: null });
  const [transactionLoading, setTransactionLoading] = useState(false);
  const [transactionFilters, setTransactionFilters] = useState(EMPTY_TRANSACTION_FILTERS);
  const [transactionDetail, setTransactionDetail] = useState(null);
  const [transactionDetailLoading, setTransactionDetailLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadLayout = useCallback(async (signal) => {
    const response = await fetch("/api/dashboard/accounting/workspace", { signal, cache: "no-store" });
    const next = await response.json();
    if (!response.ok || !validAccountingPins(next.pins)) {
      throw new Error(next.error || "Unable to load the shared layout.");
    }
    setLayout(next);
    return next;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadLayout(controller.signal).catch(() => {
      // The built-in navigation remains usable while shared layout settings are unavailable.
    });
    return () => controller.abort();
  }, [loadLayout]);

  const [revision, setRevision] = useState(0);
  const loadSnapshot = useCallback(async function loadSnapshot({ force = false } = {}) {
    setError("");
    const response = await fetch(`/api/dashboard/accounting/bootstrap${force ? "?refresh=1" : ""}`, { cache: "no-store" });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload?.ok) {
      throw new Error(payload?.error || "Unable to load Accounting.");
    }
    setSnapshot(payload);
    setTransactionRows((current) => (current.length ? current : payload.recentTransactions || []));
  }, []);

  useEffect(() => subscribeLiveUpdates(async event => {
    // Transport readiness also fires when other dashboard listeners mount.
    // Reuse the shared snapshot on readiness, and refresh after actual changes.
    await loadSnapshot({ force: event.type !== "ready" });
    if (event.type === "ready") return;
    setRevision(current => current + 1);
  }, { feature: "accounting" }), [loadSnapshot]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadSnapshot()
      .catch((loadError) => {
        if (!cancelled) setError(String(loadError?.message || "Unable to load Accounting."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function requestAction(actionId, path, body = {}, method = "POST") {
    setBusyAction(actionId);
    setNotice("");
    setError("");
    try {
      const response = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.ok === false) {
        throw new Error(payload?.error || "Action failed.");
      }
      await loadSnapshot({ force: true });
      setNotice(method === "PATCH" ? "Transaction review saved." : "Request accepted. Accounting data refreshed.");
      return payload;
    } catch (actionError) {
      setError(String(actionError?.message || "Action failed."));
      return null;
    } finally {
      setBusyAction("");
    }
  }

  async function postAction(actionId, path, body = {}) {
    return requestAction(actionId, path, body, "POST");
  }

  async function decideApproval(id, status) {
    await postAction(`${status === "approved" ? "approve" : "reject"}:${id}`, "/api/dashboard/accounting/approvals", {
      mode: "decide",
      id,
      status,
    });
  }

  async function executeApproval(id) {
    await postAction(`execute:${id}`, `/api/dashboard/accounting/approvals/${encodeURIComponent(id)}/execute`);
  }

  async function queueWriteback(body) {
    return postAction("queueWriteback", "/api/dashboard/accounting/approvals", body);
  }

  function openAttentionTransactions(kind) {
    const filtersByKind = {
      missing_receipt: { attention: "missing_receipts", entityType: "" },
      unassigned_job: { attention: "unassigned", entityType: "" },
      suspicious_charge: { attention: "suspicious", entityType: "" },
      overdue_bill: { attention: "open_ap", entityType: "Bill" },
      bill_due_soon: { attention: "open_ap", entityType: "Bill" },
      overdue_invoice: { attention: "open_ar", entityType: "Invoice" },
      open_vendor_credit: { attention: "", entityType: "VendorCredit" },
      unapplied_payment: { attention: "", entityType: "Payment" },
      estimate_not_invoiced: { attention: "", entityType: "Estimate" },
    };
    openTransactionsWithFilters(filtersByKind[kind] || { attention: "", entityType: "" });
  }

  function openTransactionsWithFilters(filters = {}) {
    setTransactionDetail(null);
    setTransactionFilters({
      ...EMPTY_TRANSACTION_FILTERS,
      attention: filters.attention || "",
      entityType: filters.entityType || "",
    });
    setQuery("");
    setActiveSubtab("transactions");
  }

  const saveNotice = useRef(null);
  async function reviewTransaction(id, patch) {
    const payload = await requestAction(
      patch?.localProjectId ? `linkJob:${id}` : patch?.suspiciousStatus === "flagged" ? `flag:${id}` : patch?.receiptStatus === "required" ? `require:${id}` : `clear:${id}`,
      `/api/dashboard/accounting/transactions/${encodeURIComponent(id)}/review`,
      patch,
      "PATCH",
    );
    if (payload?.transaction) {
      if ((patch.suspiciousStatus === "cleared" && payload.transaction.suspiciousStatus === "cleared") ||
          (patch.missingDataStatus === "complete" && payload.transaction.missingDataStatus === "complete")) {
        requestAnimationFrame(() => pulse(saveNotice.current));
      }
      setTransactionRows((current) => current.map((row) => (String(row.id) === String(id) ? { ...row, ...payload.transaction } : row)));
      setTransactionDetail((current) => String(current?.transaction?.id) === String(id)
        ? { ...current, transaction: { ...current.transaction, ...payload.transaction } }
        : current);
    }
    return payload;
  }

  async function uploadReceipt(id, file) {
    setBusyAction(`receipt:${id}`);
    setError("");
    try {
      const uploaded = await directBlobUpload(file, "accounting-receipts");
      const response = await fetch(`/api/dashboard/accounting/transactions/${encodeURIComponent(id)}/receipts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          blob: uploaded,
          fileName: file.name,
          contentType: file.type,
          sizeBytes: file.size,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Receipt upload failed.");
      }
      await loadSnapshot({ force: true });
      await loadTransactions({ reset: true });
    } catch (uploadError) {
      setError(String(uploadError?.message || "Receipt upload failed."));
    } finally {
      setBusyAction("");
    }
  }

  async function loadTransactionDetail(id) {
    const request = ++detailRequest.current;
    setRecord(null);
    setTransactionDetail(null);
    setBusyAction(`detail:${id}`);
    setTransactionDetailLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/dashboard/accounting/transactions/${encodeURIComponent(id)}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load transaction detail.");
      }
      if (request === detailRequest.current) setTransactionDetail(payload);
    } catch (detailError) {
      if (request === detailRequest.current) setError(String(detailError?.message || "Unable to load transaction detail."));
    } finally {
      if (request === detailRequest.current) { setTransactionDetailLoading(false); setBusyAction(""); }
    }
  }

  async function addTransactionNote(id, note) {
    setBusyAction(`note:${id}`);
    setError("");
    try {
      const response = await fetch(`/api/dashboard/accounting/transactions/${encodeURIComponent(id)}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(note),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to add transaction note.");
      }
      setNotice("Transaction note saved.");
      setTransactionDetail((current) => String(current?.transaction?.id) === String(id)
        ? { ...current, notes: [payload.note, ...(current.notes || [])] }
        : current);
      return true;
    } catch (noteError) {
      setError(String(noteError?.message || "Unable to add transaction note."));
    } finally {
      setBusyAction("");
    }
  }

  const loadTransactions = useCallback(async ({ reset = true, cursor = null } = {}) => {
    setTransactionLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      params.set("limit", "50");
      if (cursor) params.set("cursor", cursor);
      if (transactionFilters.attention) params.set("attention", transactionFilters.attention);
      if (transactionFilters.entityType) params.set("entityType", transactionFilters.entityType);
      for (const key of [
        "dateFrom",
        "dateTo",
        "amountMin",
        "amountMax",
        "paidStatus",
        "receiptStatus",
        "approvalStatus",
        "suspiciousStatus",
        "missingDataStatus",
        "source",
      ]) {
        if (transactionFilters[key]) params.set(key, transactionFilters[key]);
      }
      if (query.trim()) params.set("search", query.trim());
      const response = await fetch(`/api/dashboard/accounting/transactions?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || "Unable to load transactions.");
      }
      setTransactionRows((current) => (reset ? payload.items || [] : [...current, ...(payload.items || [])]));
      setTransactionPageInfo(payload.pageInfo || { hasNextPage: false, nextCursor: null });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load transactions."));
    } finally {
      setTransactionLoading(false);
    }
  }, [query, transactionFilters]);

  useEffect(() => {
    if (!showTransactions || !snapshot) return undefined;
    const timer = window.setTimeout(() => {
      loadTransactions({ reset: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [showTransactions, snapshot, loadTransactions]);


  if (loading) {
    return (
      <div className="flex min-h-[420px] items-center justify-center border border-slate-200 bg-white">
        <div className="flex items-center gap-3 text-sm font-semibold text-slate-700">
          <Loader2 className="h-5 w-5 animate-spin text-[#8C6D1F]" />
          Loading Accounting
        </div>
      </div>
    );
  }

  if (error && !snapshot) {
    return (
      <div className="border border-rose-200 bg-rose-50 p-5 text-rose-900">
        <p className="font-semibold">Accounting unavailable</p>
        <p className="mt-1 text-sm">{error}</p>
      </div>
    );
  }

  const summary = snapshot?.summary || {};
  const permissions = snapshot?.permissions || {};
  const extraFilterCount = Object.entries(transactionFilters)
    .filter(([key, value]) => key !== "attention" && key !== "entityType" && Boolean(value)).length;

  function closeRecord() {
    detailRequest.current++;
    setBusyAction(current => current.startsWith("detail:") ? "" : current);
    setRecord(null);
    setTransactionDetail(null);
    setTransactionDetailLoading(false);
  }
  const inspected = record || transactionDetail?.transaction;
  const dashboard = <AccountingCanvas userName={userName} snapshot={snapshot} pins={modules} tabs={SUBTABS} navigate={setActiveSubtab} inspect={loadTransactionDetail}
    sync={<AccountingSyncButton connection={snapshot.connection || {}} latestRun={snapshot.recentSyncRuns?.[0]} busy={Boolean(busyAction)}
      onDetails={() => setActiveSubtab("connection")} onRefresh={() => postAction("runCdc", "/api/qbo/sync/cdc", { lookbackDays: 2, executeNow: true })} />} />;
  const renderModule = (activeSubtab, embedded = false) => (
    <>
      {activeSubtab === "overview" ? (
        dashboard
      ) : null}

      {activeSubtab === "salesTransactions" && <SalesReceivablesPanel view="all" embedded/>}
      {activeSubtab === "connection" ? (
        <div className="space-y-4">
          <ConnectionPanel snapshot={snapshot} busyAction={busyAction} onAction={postAction} />
          <OperationsLogPanel snapshot={snapshot} />
        </div>
      ) : null}

      {activeSubtab === "transactions" ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-2 p-3">
              <label className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-lg border border-slate-200 px-3 focus-within:border-[#9a7623] sm:w-auto sm:min-w-56 sm:flex-1">
                <Search className="h-4 w-4 text-slate-500" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label="Search transactions"
                  placeholder="Search transactions…"
                  className="min-h-8 min-w-0 flex-1 bg-transparent text-sm outline-none"
                />
              </label>
              <SiteSelect
                value={transactionFilters.attention}
                onChange={(event) => setTransactionFilters((current) => ({ ...current, attention: event.target.value }))}
                className="min-h-10 border border-slate-200 bg-white px-3 text-sm text-slate-800"
                aria-label="Accounting attention filter"
              >
                {TRANSACTION_FILTERS.map((filter) => (
                  <option key={filter.id} value={filter.id}>{filter.label}</option>
                ))}
              </SiteSelect>
              <SiteSelect
                value={transactionFilters.entityType}
                onChange={(event) => setTransactionFilters((current) => ({ ...current, entityType: event.target.value }))}
                className="min-h-10 border border-slate-200 bg-white px-3 text-sm text-slate-800"
                aria-label="QuickBooks transaction type"
              >
                {TRANSACTION_TYPES.map((type) => (
                  <option key={type || "all"} value={type}>{type || "All transaction types"}</option>
                ))}
              </SiteSelect>
              {(query || Object.values(transactionFilters).some(Boolean)) && (
                <button
                  type="button"
                  onClick={() => {
                    setTransactionFilters(EMPTY_TRANSACTION_FILTERS);
                    setQuery("");
                  }}
                  className="rounded-lg px-2 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
                >
                  Clear filters
                </button>
              )}
            </div>
            <details className="group border-t border-slate-100">
              <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
                <SlidersHorizontal aria-hidden="true" className="size-4" />
                More filters
                {extraFilterCount > 0 && <span className="rounded-full bg-[#fbf7ec] px-1.5 text-xs text-[#604913]">{extraFilterCount} active</span>}
                <ChevronDown aria-hidden="true" className="ml-auto size-4 group-open:rotate-180" />
              </summary>
              <div className="grid grid-cols-2 gap-2 px-3 pb-3 pt-1 md:grid-cols-4">
                <TimecardDateRange accounting fromDay={transactionFilters.dateFrom} throughDay={transactionFilters.dateTo} setFromDay={dateFrom=>setTransactionFilters(current=>({...current,dateFrom}))} setThroughDay={dateTo=>setTransactionFilters(current=>({...current,dateTo}))}/>
                <input
                  type="number"
                  inputMode="decimal"
                  value={transactionFilters.amountMin}
                  onChange={(event) => setTransactionFilters((current) => ({ ...current, amountMin: event.target.value }))}
                  placeholder="Min amount"
                  className="min-h-10 min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800"
                  aria-label="Minimum transaction amount"
                />
                <input
                  type="number"
                  inputMode="decimal"
                  value={transactionFilters.amountMax}
                  onChange={(event) => setTransactionFilters((current) => ({ ...current, amountMax: event.target.value }))}
                  placeholder="Max amount"
                  className="min-h-10 min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800"
                  aria-label="Maximum transaction amount"
                />
                {[
                  ["paidStatus", "Paid status"],
                  ["receiptStatus", "Receipt status"],
                  ["approvalStatus", "Approval status"],
                  ["suspiciousStatus", "Suspicious status"],
                  ["missingDataStatus", "Missing data status"],
                  ["source", "Source"],
                ].map(([key, label]) => (
                  <SiteSelect
                    key={key}
                    value={transactionFilters[key]}
                    onChange={(event) => setTransactionFilters((current) => ({ ...current, [key]: event.target.value }))}
                    className="min-h-10 min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800"
                    aria-label={label}
                  >
                    {TRANSACTION_STATUS_OPTIONS[key].map((option) => (
                      <option key={option || "all"} value={option}>
                        {option === "initial_import" ? "Initial import" : option || `All ${label.toLowerCase()}`}
                      </option>
                    ))}
                  </SiteSelect>
                ))}
              </div>
            </details>
          </div>
          {advancedSearch ? <AdvancedRegister rows={transactionRows} inspect={loadTransactionDetail}/> : (<TransactionTable
            embedded={embedded}
            transactions={transactionRows}
            busyAction={busyAction}
            onReview={reviewTransaction}
            onReceiptUpload={uploadReceipt}
            onOpenDetail={loadTransactionDetail}
            onAddNote={addTransactionNote}
          />)}
          <div className="flex justify-between gap-3">
            <p className="text-sm text-slate-600">
              {transactionLoading ? "Loading transactions…" : transactionRows.length ? "" : "No transactions to display."}
            </p>
            {transactionPageInfo?.hasNextPage ? (
              <AccountingNextPage cursor={transactionPageInfo.nextCursor} loading={transactionLoading} onLoad={() => loadTransactions({ reset: false, cursor: transactionPageInfo.nextCursor })}/>
            ) : null}
          </div>
        </div>
      ) : null}

      {activeSubtab === "receipts" ? (
        <ReceiptWorkspace />
      ) : null}

      {activeSubtab === "exceptions" ? (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <StatCell label="Missing receipts" value={summary.missingReceipts || 0} detail="Purchases, bills, and card charges without evidence" icon={FileText} />
            <StatCell label="Missing data" value={summary.missingData || 0} detail="Transactions missing vendor, customer, class, department, or job context" icon={AlertTriangle} />
            <StatCell label="Suspicious charges" value={summary.suspiciousTransactions || 0} detail="Duplicate, unusual, uncategorized, or high-risk charges" icon={Bot} />
          </div>
          <ExceptionRulesPanel
            rulesState={snapshot?.exceptionRules || {}}
            permissions={permissions}
            busyAction={busyAction}
            onAction={postAction}
            onOpenTransactions={openTransactionsWithFilters}
          />
          <AttentionQueuePanel
            items={snapshot?.attentionQueue || []}
            onFilterTransactions={openAttentionTransactions}
            onOpenApprovals={() => setActiveSubtab("approvals")}
          />
          <LineCoveragePanel lineCoverage={snapshot?.lineCoverage || {}} booksConfiguration={snapshot?.booksConfiguration || {}} />
        </div>
      ) : null}

      {activeSubtab === "suspicious" ? (
        <div className="space-y-4">
          <SuspiciousChargesPanel
            signals={snapshot?.suspiciousSignals || {}}
            summary={summary}
            onOpenTransactions={openTransactionsWithFilters}
          />
          <TransactionWorkspace
            workspace={SUSPICIOUS_WORKSPACE}
            busyAction={busyAction}
            onReview={reviewTransaction}
            onReceiptUpload={uploadReceipt}
            onOpenDetail={loadTransactionDetail}
            onAddNote={addTransactionNote}
          />
        </div>
      ) : null}

      {activeSubtab === "missingData" ? (
        <div className="space-y-4">
          <MissingDataPanel
            signals={snapshot?.missingDataSignals || {}}
            lineCoverage={snapshot?.lineCoverage || {}}
            booksConfiguration={snapshot?.booksConfiguration || {}}
            onOpenTransactions={openTransactionsWithFilters}
          />
          <TransactionWorkspace
            workspace={MISSING_DATA_WORKSPACE}
            busyAction={busyAction}
            onReview={reviewTransaction}
            onReceiptUpload={uploadReceipt}
            onOpenDetail={loadTransactionDetail}
            onAddNote={addTransactionNote}
          />
        </div>
      ) : null}

      {activeSubtab === "reports" ? (
        <ReportsPanel snapshot={snapshot} busyAction={busyAction} onAction={postAction} />
      ) : null}

      {activeSubtab === "assistant" ? (
        <AssistantPanel snapshot={snapshot} />
      ) : null}

      {activeSubtab === "reviewQueue" ? (
        <AttentionQueuePanel
          embedded={embedded}
          items={snapshot?.attentionQueue || []}
          onFilterTransactions={openAttentionTransactions}
          onOpenApprovals={() => setActiveSubtab("approvals")}
        />
      ) : null}

      {activeSubtab === "approvals" ? (
        <ApprovalsPanel
          approvals={snapshot?.pendingApprovals || []}
          permissions={permissions}
          busyAction={busyAction}
          onDecision={decideApproval}
          onExecute={executeApproval}
          onQueue={queueWriteback}
        />
      ) : null}

      {activeSubtab === "accounts" ? (
        <AccountInsightsPanel />
      ) : null}

      {activeSubtab === "customers" ? (
        <CustomerProjectsPanel />
      ) : null}

      {activeSubtab === "classes" ? (
        <ClassesLocationsPanel lineCoverage={snapshot?.lineCoverage || {}} booksConfiguration={snapshot?.booksConfiguration || {}} />
      ) : null}

      {activeSubtab === "items" ? (
        <ItemServicesPanel />
      ) : null}

      {activeSubtab === "employees" ? (
        <EmployeeLaborPanel />
      ) : null}

      {activeSubtab === "tax" ? (
        <TaxReviewPanel lineCoverage={snapshot?.lineCoverage || {}} />
      ) : null}

      {activeSubtab === "references" ? (
        <ReferenceDataPanel />
      ) : null}

      {activeSubtab === "vendors" ? (
        <VendorPayablesPanel embedded={embedded} />
      ) : null}

      {["invoices", "estimates", "payments", "creditsRefunds"].includes(activeSubtab) ? (
        <SalesReceivablesPanel embedded={embedded} view={activeSubtab === "creditsRefunds" ? "credits" : activeSubtab} />
      ) : null}

      {activeSubtab === "banking" ? (
        <CashMovementPanel embedded={embedded} />
      ) : null}

      {["bills", "billPayments", "expenses", "purchaseOrders"].includes(activeSubtab) ? (
        <ApOperationsPanel embedded={embedded} view={activeSubtab} />
      ) : null}

      {activeSubtab === "journalEntries" ? (
        <JournalEntriesPanel />
      ) : null}

      {Object.entries(TRANSACTION_WORKSPACES).filter(([id]) => !["banking", "bills", "invoices", "expenses", "estimates", "purchaseOrders", "payments", "creditsRefunds", "journalEntries"].includes(id)).map(([id, workspace]) => (
        activeSubtab === id ? (
          <TransactionWorkspace
            key={id}
            workspace={workspace}
            busyAction={busyAction}
            onReview={reviewTransaction}
            onReceiptUpload={uploadReceipt}
            onOpenDetail={loadTransactionDetail}
            onAddNote={addTransactionNote}
          />
        ) : null
      ))}

      {activeSubtab === "timeLabor" ? (
        <TimeLaborPanel embedded={embedded} />
      ) : null}

      {activeSubtab === "budgets" ? (
        <BudgetsPanel />
      ) : null}

      {activeSubtab === "recurring" ? (
        <RecurringTemplatesPanel />
      ) : null}

      {activeSubtab === "projects" ? (
        <div className="space-y-4">
          <div className="border border-slate-200 bg-white p-5">
            <h3 className="text-lg font-semibold text-slate-950">Job Costing and Margin</h3>
            <p className="mt-1 text-sm text-slate-600">Customer/project rollups surface revenue, costs, margin, and transactions that still need a confirmed job link.</p>
          </div>
          <ProjectMarginTable projects={snapshot?.projectMargins || []} />
        </div>
      ) : null}

      {activeSubtab === "monthClose" ? (
        <MonthClosePanel
          snapshot={snapshot}
          summary={summary}
          busyAction={busyAction}
          onAction={postAction}
          onNavigate={(target) => {
            if (target === "receipts") openTransactionsWithFilters({ attention: "missing_receipts" });
            else if (target === "missingData") openTransactionsWithFilters({ attention: "unassigned" });
            else setActiveSubtab(target);
          }}
        />
      ) : null}

      {activeSubtab === "handoff" ? (
        <HandoffPanel snapshot={snapshot} summary={summary} busyAction={busyAction} onAction={postAction} />
      ) : null}

      {activeSubtab === "settings" ? <SettingsPanel snapshot={snapshot} busyAction={busyAction} onAction={postAction} /> : null}
    </>
  );

  return (
    <AccountingRevision.Provider value={revision}>
    <AccountingRecordContext.Provider value={(next, transactionId) => { if (transactionId) return loadTransactionDetail(transactionId); closeRecord(); setRecord(next); }}>
    <div onPointerDownCapture={ripplePress} className="accounting-suite min-w-0 space-y-3">
      {transactionDetailLoading && <p role="status">Loading transaction…</p>}
      {inspected && <AccountingInspector key={JSON.stringify([inspected.realmId,inspected.entityType,inspected.qboId])} record={inspected}
        realm={snapshot.connection?.realmId} writable={permissions.canReviewApprovals} onClose={closeRecord}>
        {transactionDetail && ((section) => <TransactionDetailPanel section={section} detail={transactionDetail} onReview={reviewTransaction} onAddNote={addTransactionNote} busyAction={busyAction}/>)}
      </AccountingInspector>}
      <div className="contents">
        <AccountingSearch revision={revision} recent={snapshot.recentTransactions} reports={snapshot.reportSnapshots} tabs={SUBTABS} navigate={id => { closeRecord(); setActiveSubtab(id); }} advanced={term => { setAdvancedSearch(true); closeRecord(); openTransactionsWithFilters({}); setQuery(term); }} inspect={loadTransactionDetail} openEntity={row => { closeRecord(); setRecord(row); }} />
        {selectedSubtab && !bookGroup && !quickBooksPage && <div className="flex justify-between bg-white px-4 py-2 print:hidden">
          <button onClick={() => { closeRecord(); setActiveSubtab(null); }}>← Accounting home</button>
          <button onClick={() => window.print()}>Print</button>
        </div>}
      </div>
      {error && <p role="alert" className="border-l-2 border-amber-400 px-3 py-2 text-sm text-amber-900">{error}</p>}
      {notice && <p ref={saveNotice} role="status" className="flex items-center gap-2 border-l-2 border-emerald-600 px-3 py-2 text-sm text-emerald-800"><SaveGlyph saved />{notice}</p>}
      {selectedSubtab !== null ? (
        <section className={quickBooksPage ? "accounting-books" : undefined} aria-label={SUBTABS.find(({ id }) => id === selectedSubtab)?.label}>
          {bookGroup ? <div className="books-workspace">
            <AccountingWorkspaceSidebar active={selectedSubtab} navigate={id=>{closeRecord();setActiveSubtab(id);}}/>
            <main key={selectedSubtab} className="min-w-0"><header className="mb-6 flex items-center justify-between gap-3">
              <h2 className="mr-auto text-2xl font-semibold">{bookTitle}</h2><button className="work-flow-icon-button print:hidden" aria-label="Print page" title="Print page" onClick={()=>window.print()}><Printer size={16}/></button>{permissions.canRunSync && ["salesTransactions","salesOverview","invoices"].includes(selectedSubtab) && <InvoiceLauncher/>}
            </header>
            {selectedSubtab==="salesOverview" && <SalesFunnel revision={revision} navigate={setActiveSubtab}/>}
            {["taxCategories","contractors","forms1099"].includes(selectedSubtab) && <ReferenceRegister view={selectedSubtab} revision={revision} canSync={permissions.canRunSync}/>}
            {selectedSubtab==="taxSettings" && <TaxReferenceUsagePanel entityType="TaxAgency" title="Tax agencies" />}
            {["taxReturns","economicNexus","merchantPayouts"].includes(selectedSubtab) &&
              <p className="text-sm text-slate-600">The connected ledger does not supply {bookTitle.toLowerCase()} records.</p>}
            {renderModule(selectedSubtab,true)}</main></div> : quickBooksPage ? (
            <div className="books-workspace">
              <AccountingWorkspaceSidebar active={selectedSubtab} navigate={id=>{closeRecord();setActiveSubtab(id);}}/>
              <div className="min-w-0">
                <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
                  <h2 className="mr-auto text-2xl font-semibold">{quickBooksPage.label}</h2>
                  <button className="work-flow-icon-button print:hidden" aria-label="Print page" title="Print page" onClick={()=>window.print()}><Printer size={16}/></button>
                  <a href={"https://qbo.intuit.com/app/" + quickBooksPage.path + "?jobId=accounting"} target="_blank" rel="noreferrer" className="text-sm font-medium text-blue-700 hover:underline">
                    {quickBooksPage.action} in QuickBooks ↗
                  </a>
                </header>
                {quickBooksPage.detail && <p className="px-4 py-3 text-sm text-slate-600">{quickBooksPage.detail}</p>}
                {selectedSubtab === "banking" && <p className="px-4 py-3 text-sm text-slate-600">Posted ledger activity appears here. Pending bank-feed matches and exclusions are in QuickBooks.</p>}
                {selectedSubtab === "prepaidExpenses" && <AccountInsightsPanel accountSubType="PrepaidExpenses" />}
                {selectedSubtab === "fixedAssets" && <AccountInsightsPanel initialType="Fixed Asset" />}
                {renderModule(selectedSubtab)}
              </div>
            </div>
          ) : renderModule(selectedSubtab)}
        </section>
      ) : (
        <div role="region" aria-label="Shared workspace" className="space-y-5">
          {dashboard}
        </div>
      )}
    </div>
    </AccountingRecordContext.Provider>
    </AccountingRevision.Provider>
  );
}
