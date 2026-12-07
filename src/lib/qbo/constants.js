export const QBO_ORG_ID = "usatii";
export const QBO_MINOR_VERSION = 75;

export const QBO_ENVIRONMENTS = new Set(["sandbox", "production"]);

export const QBO_SCOPES = [
  "com.intuit.quickbooks.accounting",
  "openid",
  "profile",
  "email",
];

export const QBO_CORE_ENTITY_TYPES = [
  "CompanyInfo",
  "Preferences",
  "Account",
  "Attachable",
  "Bill",
  "BillPayment",
  "Budget",
  "Class",
  "CreditMemo",
  "Currency",
  "Customer",
  "Department",
  "Deposit",
  "Employee",
  "Estimate",
  "Invoice",
  "Item",
  "JournalEntry",
  "Payment",
  "PaymentMethod",
  "Purchase",
  "PurchaseOrder",
  "RecurringTransaction",
  "RefundReceipt",
  "SalesReceipt",
  "TaxAgency",
  "TaxCode",
  "TaxRate",
  "Term",
  "TimeActivity",
  "Transfer",
  "Vendor",
  "VendorCredit",
];

export const QBO_CDC_ENTITY_TYPES = QBO_CORE_ENTITY_TYPES.filter(
  (entityType) => !new Set([
    "JournalCode",
    "TaxAgency",
    "TimeActivity",
    "TaxCode",
    "TaxRate",
  ]).has(entityType),
);

export const QBO_TRANSACTION_ENTITY_TYPES = [
  "Bill",
  "BillPayment",
  "CreditMemo",
  "Deposit",
  "Estimate",
  "Invoice",
  "JournalEntry",
  "Payment",
  "Purchase",
  "PurchaseOrder",
  "RefundReceipt",
  "SalesReceipt",
  "Transfer",
  "VendorCredit",
];

export const QBO_REPORT_TYPES = [
  "ProfitAndLoss",
  "ProfitAndLossDetail",
  "BalanceSheet",
  "TrialBalance",
  "CashFlow",
  "InventoryValuationSummary",
  "CustomerSales",
  "ItemSales",
  "DepartmentSales",
  "ClassSales",
  "CustomerIncome",
  "CustomerBalance",
  "CustomerBalanceDetail",
  "AgedReceivables",
  "AgedReceivableDetail",
  "VendorBalance",
  "VendorBalanceDetail",
  "AgedPayables",
  "AgedPayableDetail",
  "VendorExpenses",
  "AccountList",
  "GeneralLedger",
  "TaxSummary",
];

export const QBO_DASHBOARD_REPORT_TYPES = [
  "ProfitAndLoss",
  "BalanceSheet",
  "CashFlow",
  "AgedReceivables",
  "AgedPayables",
];

export const QBO_LIST_ENTITY_TYPES = [
  "Account",
  "Class",
  "Currency",
  "Customer",
  "Department",
  "Employee",
  "Item",
  "PaymentMethod",
  "TaxAgency",
  "TaxCode",
  "TaxRate",
  "Term",
  "Vendor",
];

export const QBO_APPROVAL_ACTION_TYPES = [
  "review_receipt",
  "create",
  "update",
  "delete",
  "void",
  "send",
  "email",
  "attach_receipt",
  "map_job",
];

export const QBO_SIMPLIFIED_DELETE_ENTITY_TYPES = [
  "Bill",
  "BillPayment",
  "CreditMemo",
  "Estimate",
  "Invoice",
  "JournalEntry",
  "Payment",
  "Purchase",
  "PurchaseOrder",
  "RefundReceipt",
  "SalesReceipt",
  "TimeActivity",
  "VendorCredit",
];

export const QBO_VOID_ENTITY_TYPES = [
  "Invoice",
];

export const QBO_SEND_ENTITY_TYPES = [
  "Estimate",
  "Invoice",
  "SalesReceipt",
];

export const QBO_CREATE_ENTITY_TYPES = [
  "Bill",
  "CreditMemo",
  "Customer",
  "Estimate",
  "Invoice",
  "Item",
  "Payment",
  "Purchase",
  "PurchaseOrder",
  "RefundReceipt",
  "SalesReceipt",
  "Vendor",
  "VendorCredit",
];

export function normalizeQboEnvironment(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return QBO_ENVIRONMENTS.has(normalized) ? normalized : "sandbox";
}

export function qboApiBaseUrl(environment = "sandbox") {
  return normalizeQboEnvironment(environment) === "production"
    ? "https://quickbooks.api.intuit.com"
    : "https://sandbox-quickbooks.api.intuit.com";
}

export function qboAuthBaseUrl() {
  return "https://appcenter.intuit.com/connect/oauth2";
}

export function qboTokenUrl() {
  return "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
}

export function qboRevokeUrl() {
  return "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";
}

export function qboApiUrl({ environment = "sandbox", realmId, path, params = {} } = {}) {
  const cleanRealmId = String(realmId || "").trim();
  const cleanPath = String(path || "").replace(/^\/+/, "");
  if (!cleanRealmId) {
    throw new Error("realmId is required for QuickBooks API URLs.");
  }
  if (!cleanPath) {
    throw new Error("path is required for QuickBooks API URLs.");
  }

  const url = new URL(`/v3/company/${encodeURIComponent(cleanRealmId)}/${cleanPath}`, qboApiBaseUrl(environment));
  url.searchParams.set("minorversion", String(QBO_MINOR_VERSION));
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

export function isQboTransactionEntityType(entityType) {
  return QBO_TRANSACTION_ENTITY_TYPES.includes(String(entityType || "").trim());
}

export function isQboReportType(reportName) {
  return QBO_REPORT_TYPES.includes(String(reportName || "").trim());
}
