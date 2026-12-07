import { QBO_LIST_ENTITY_TYPES, isQboTransactionEntityType } from "@/lib/qbo/constants";

function text(value, max = 1000) {
  const normalized = String(value ?? "").trim();
  return normalized ? normalized.slice(0, max) : null;
}

function number(value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function moneyNumber(value) {
  const numeric = number(value);
  if (numeric === null) return null;
  const sign = numeric < 0 ? -1 : 1;
  return sign * (Math.round((Math.abs(numeric) * 100) + 1e-8) / 100);
}

function money(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const negative = /^\(.+\)$/.test(raw) || raw.startsWith("-");
  const cleaned = raw.replace(/[()$,\s]/g, "").replace(/^[-+]/, "");
  if (!cleaned || Number.isNaN(Number(cleaned))) return null;
  const amount = moneyNumber(cleaned);
  return negative ? -amount : amount;
}

function refId(ref) {
  if (!ref || typeof ref !== "object") return null;
  return text(ref.value || ref.Id || ref.id, 128);
}

function refName(ref) {
  if (!ref || typeof ref !== "object") return null;
  return text(ref.name || ref.Name || ref.DisplayName, 512);
}

function reportColText(colData = []) {
  return (Array.isArray(colData) ? colData : [])
    .map((col) => text(col?.value, 1000))
    .filter(Boolean);
}

function reportRowAmount(row = {}) {
  return [...reportColText(row.Summary?.ColData || row.ColData)].reverse()
    .map(money)
    .find((value) => value !== null) ?? null;
}

function collectReportRows(row, rows = [], depth = 0) {
  if (!row || typeof row !== "object") return rows;
  const label = reportColText(row.Header?.ColData || row.ColData || row.Summary?.ColData)[0] || "";
  const amount = reportRowAmount(row);
  if (label || amount !== null) {
    rows.push({
      label,
      amount,
      type: text(row.type || row.group, 128),
      depth,
    });
  }
  const children = Array.isArray(row.Rows?.Row) ? row.Rows.Row : [];
  for (const child of children) collectReportRows(child, rows, depth + 1);
  return rows;
}

function metricFromLabels(rows, labels) {
  const needles = labels.map((label) => label.toLowerCase());
  const row = rows.find((candidate) => {
    const label = String(candidate.label || "").toLowerCase();
    return candidate.amount !== null && needles.some((needle) => label.includes(needle));
  });
  return row?.amount ?? null;
}

function reportMetrics(reportName, rows, payload) {
  const topRows = Array.isArray(payload?.Rows?.Row) ? payload.Rows.Row : [];
  const summaryAmount = [...topRows].reverse()
    .map(reportRowAmount)
    .find((value) => value !== null) ?? null;

  if (reportName === "ProfitAndLoss") {
    return {
      totalIncome: metricFromLabels(rows, ["total income", "total revenue"]),
      totalExpenses: metricFromLabels(rows, ["total expenses"]),
      netIncome: metricFromLabels(rows, ["net income", "net earnings"]) ?? summaryAmount,
    };
  }
  if (reportName === "BalanceSheet") {
    return {
      cashAndBank: metricFromLabels(rows, ["total bank accounts", "cash and cash equivalents", "bank accounts"]),
      totalAssets: metricFromLabels(rows, ["total assets"]),
      totalLiabilities: metricFromLabels(rows, ["total liabilities"]),
      totalEquity: metricFromLabels(rows, ["total equity"]),
    };
  }
  if (reportName === "CashFlow") {
    return {
      cashAtBeginning: metricFromLabels(rows, ["cash at beginning", "beginning cash"]),
      cashAtEnd: metricFromLabels(rows, ["cash at end", "ending cash"]),
      netCashChange: metricFromLabels(rows, ["net cash increase", "net cash decrease", "net change in cash"]) ?? summaryAmount,
    };
  }
  if (reportName === "AgedReceivables") {
    // Aging reports contain nested customer/vendor subtotals. The top-level
    // report summary is the ledger-wide total and must take precedence.
    return { totalReceivables: summaryAmount ?? metricFromLabels(rows, ["total"]) };
  }
  if (reportName === "AgedPayables") {
    return { totalPayables: summaryAmount ?? metricFromLabels(rows, ["total"]) };
  }
  return { total: summaryAmount };
}

export function normalizeQboAttachableReferences(payload = {}) {
  const references = Array.isArray(payload.AttachableRef) ? payload.AttachableRef : [];
  const seen = new Set();
  return references.flatMap((reference) => {
    const entityRef = reference?.EntityRef;
    const entityType = text(entityRef?.type, 128);
    const qboId = refId(entityRef);
    if (!entityType || !qboId) return [];
    const key = `${entityType}:${qboId}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ entityType, qboId }];
  });
}

function lineDetail(line = {}) {
  if (!line || typeof line !== "object") return {};
  const detailType = text(line.DetailType, 128);
  return {
    detailType,
    detail:
      line.SalesItemLineDetail ||
      line.ItemBasedExpenseLineDetail ||
      line.AccountBasedExpenseLineDetail ||
      line.DepositLineDetail ||
      line.JournalEntryLineDetail ||
      line.DiscountLineDetail ||
      line.DescriptionLineDetail ||
      {},
  };
}

function firstLineRef(payload = {}, refKey) {
  const lines = Array.isArray(payload.Line) ? payload.Line : [];
  for (const line of lines) {
    const { detail } = lineDetail(line);
    const value = refId(detail?.[refKey]);
    if (value) return value;
  }
  return null;
}

function hasAnyLineRef(payload = {}, refKey) {
  return Boolean(firstLineRef(payload, refKey));
}

function hasAttachmentSignal(payload = {}) {
  return Boolean(
    payload.AttachableRef ||
      payload.Attachable ||
      payload.AttachableRefs ||
      payload.MetaData?.LastUpdatedTime && String(payload.PrivateNote || payload.Memo || "").toLowerCase().includes("receipt"),
  );
}

function arApSide(entityType) {
  if (["Invoice", "Estimate", "SalesReceipt", "Payment", "CreditMemo", "RefundReceipt"].includes(entityType)) {
    return "ar";
  }
  if (["Bill", "BillPayment", "VendorCredit", "Purchase", "PurchaseOrder"].includes(entityType)) {
    return "ap";
  }
  return null;
}

function cashImpactSide(entityType, amount) {
  if (["Payment", "SalesReceipt", "Deposit"].includes(entityType)) return "inflow";
  if (["BillPayment", "Purchase", "RefundReceipt"].includes(entityType)) return "outflow";
  if (entityType === "Transfer") return "internal";
  if (entityType === "JournalEntry") return "non_cash_or_adjustment";
  if (amount && amount < 0) return "outflow";
  return null;
}

const TRANSACTION_POSTING_DIRECTIONS = {
  Bill: { side: "credit", account: "Accounts payable" },
  BillPayment: { side: "debit", account: "Accounts payable" },
  CreditMemo: { side: "credit", account: "Accounts receivable" },
  Deposit: { side: "debit", account: "Cash" },
  Estimate: { side: "non_posting", account: null },
  Invoice: { side: "debit", account: "Accounts receivable" },
  JournalEntry: { side: "split", account: null },
  Payment: { side: "credit", account: "Accounts receivable" },
  Purchase: { side: "credit", account: "Cash / card" },
  PurchaseOrder: { side: "non_posting", account: null },
  RefundReceipt: { side: "credit", account: "Cash" },
  SalesReceipt: { side: "debit", account: "Cash" },
  Transfer: { side: "split", account: "Cash" },
  VendorCredit: { side: "debit", account: "Accounts payable" },
};

export function qboTransactionPostingDirection(entityType, amount = null) {
  const direction = TRANSACTION_POSTING_DIRECTIONS[entityType] || { side: "unknown", account: null };
  const numericAmount = moneyNumber(amount);
  if (numericAmount !== null && numericAmount < 0 && ["debit", "credit"].includes(direction.side)) {
    return {
      ...direction,
      side: direction.side === "debit" ? "credit" : "debit",
    };
  }
  return direction;
}

function paidStatus(entityType, payload = {}) {
  const balance = number(payload.Balance);
  if (["Invoice", "Bill"].includes(entityType)) {
    if (balance === 0) return "paid";
    if (balance && balance > 0) return "open";
  }
  if (payload.TxnStatus) return text(payload.TxnStatus, 64);
  if (payload.PrintStatus || payload.EmailStatus) return "issued";
  return null;
}

function openBalance(entityType, payload = {}) {
  if (entityType === "Payment") return moneyNumber(payload.UnappliedAmt) ?? 0;
  if (["CreditMemo", "RefundReceipt"].includes(entityType)) {
    return moneyNumber(payload.RemainingCredit) ?? moneyNumber(payload.Balance) ?? 0;
  }
  return moneyNumber(payload.Balance) ?? 0;
}

function receiptStatus(entityType, payload = {}) {
  if (!["Bill", "Purchase", "PurchaseOrder", "VendorCredit", "RefundReceipt"].includes(entityType)) {
    return "not_required";
  }
  return hasAttachmentSignal(payload) ? "attached" : "missing";
}

function missingDataStatus(entityType, payload = {}) {
  if (["Bill", "Purchase", "PurchaseOrder"].includes(entityType)) {
    if (!refId(payload.VendorRef) || (!refId(payload.CustomerRef) && !hasAnyLineRef(payload, "CustomerRef"))) {
      return "missing";
    }
  }
  if (["Invoice", "Estimate", "SalesReceipt", "Payment"].includes(entityType) && !refId(payload.CustomerRef)) {
    return "missing";
  }
  if (["Purchase", "Bill"].includes(entityType) && !hasAnyLineRef(payload, "AccountRef") && !hasAnyLineRef(payload, "ItemRef")) {
    return "needs_review";
  }
  return "complete";
}

function suspiciousStatus(entityType, payload = {}) {
  const amount = Math.abs(number(payload.TotalAmt) || 0);
  if (amount >= 10000 && ["Purchase", "Bill", "RefundReceipt", "JournalEntry"].includes(entityType)) {
    return "needs_review";
  }
  if (entityType === "Purchase" && !refId(payload.PaymentMethodRef)) {
    return "needs_review";
  }
  return "not_flagged";
}

export function normalizeQboTransaction(entityType, payload = {}) {
  if (!isQboTransactionEntityType(entityType)) return null;
  const totalAmount = moneyNumber(payload.TotalAmt) ?? moneyNumber(payload.Amount);
  const customerId = refId(payload.CustomerRef) || firstLineRef(payload, "CustomerRef");
  const vendorId = refId(payload.VendorRef) || refId(payload.EntityRef);

  const postingDirection = qboTransactionPostingDirection(entityType, totalAmount);

  return {
    entityType,
    qboId: text(payload.Id || payload.id, 128),
    qboSyncToken: text(payload.SyncToken, 128),
    txnDate: text(payload.TxnDate, 32),
    dueDate: text(payload.DueDate, 32),
    docNumber: text(payload.DocNumber, 128),
    privateNote: text(payload.PrivateNote, 2000),
    memo: text(payload.Memo || payload.CustomerMemo?.value, 2000),
    vendorId,
    customerId,
    employeeId: refId(payload.EmployeeRef),
    accountId: refId(payload.AccountRef) || firstLineRef(payload, "AccountRef"),
    paymentMethodId: refId(payload.PaymentMethodRef),
    currency: refId(payload.CurrencyRef) || "USD",
    totalAmount,
    openBalance: openBalance(entityType, payload),
    paidStatus: paidStatus(entityType, payload),
    postingStatus: text(payload.TxnStatus || payload.status || payload.Status, 64),
    arApSide: arApSide(entityType),
    cashImpactSide: cashImpactSide(entityType, totalAmount),
    postingSide: postingDirection.side,
    postingAccount: postingDirection.account,
    jobId: customerId,
    localProjectId: null,
    localCustomerId: null,
    localEmployeeId: null,
    receiptStatus: receiptStatus(entityType, payload),
    approvalStatus: "none",
    suspiciousStatus: suspiciousStatus(entityType, payload),
    missingDataStatus: missingDataStatus(entityType, payload),
    lastUpdatedTime: text(payload.MetaData?.LastUpdatedTime, 64),
  };
}

export function normalizeQboTransactionLines(entityType, payload = {}) {
  if (!isQboTransactionEntityType(entityType)) return [];
  const lines = Array.isArray(payload.Line) ? payload.Line : [];
  return lines.map((line, index) => {
    const { detailType, detail } = lineDetail(line);
    return {
      entityType,
      qboId: text(payload.Id || payload.id, 128),
      qboLineId: text(line.Id || line.id, 128),
      lineNum: number(line.LineNum) ?? index + 1,
      description: text(line.Description, 2000),
      amount: moneyNumber(line.Amount),
      detailType,
      postingType: text(detail.PostingType, 32)?.toLowerCase() || null,
      accountRefId: refId(detail.AccountRef),
      itemRefId: refId(detail.ItemRef),
      customerRefId: refId(detail.CustomerRef),
      classRefId: refId(detail.ClassRef),
      departmentRefId: refId(detail.DepartmentRef),
      projectRefId: refId(detail.ProjectRef),
      billableStatus: text(detail.BillableStatus, 64),
      taxCodeRefId: refId(detail.TaxCodeRef),
      quantity: number(detail.Qty),
      unitPrice: number(detail.UnitPrice),
      serviceDate: text(detail.ServiceDate, 32),
      rawLine: line,
    };
  });
}

export function normalizeQboListEntity(entityType, payload = {}) {
  if (!QBO_LIST_ENTITY_TYPES.includes(entityType)) return null;
  return {
    entityType,
    qboId: text(payload.Id || payload.id, 128),
    syncToken: text(payload.SyncToken, 128),
    displayName: text(payload.DisplayName || payload.FullyQualifiedName || payload.Name || payload.PrintOnCheckName, 512),
    name: text(payload.Name || payload.DisplayName || payload.FullyQualifiedName, 512),
    fullyQualifiedName: text(payload.FullyQualifiedName, 1024),
    active: payload.Active === undefined ? true : Boolean(payload.Active),
    type: text(payload.AccountType || payload.Type || payload.ItemCategoryType || (payload.Vendor1099 ? "vendor_1099" : null), 128),
    subType: text(payload.AccountSubType || payload.SubType || payload.ItemType, 128),
    email: text(payload.PrimaryEmailAddr?.Address || payload.PrimaryEmailAddress, 320),
    phone: text(payload.PrimaryPhone?.FreeFormNumber || payload.Mobile?.FreeFormNumber || payload.Phone, 64),
    balance: moneyNumber(payload.Balance) ?? moneyNumber(payload.CurrentBalance) ?? 0,
    taxable: payload.Taxable === undefined ? null : Boolean(payload.Taxable),
    parentRefId: refId(payload.ParentRef),
    currency: refId(payload.CurrencyRef) || null,
    lastUpdatedTime: text(payload.MetaData?.LastUpdatedTime, 64),
    raw: payload,
  };
}

export function summarizeQboReportPayload(reportName, payload = {}) {
  const cleanReportName = text(reportName || payload?.Header?.ReportName, 128) || "";
  const rows = (Array.isArray(payload?.Rows?.Row) ? payload.Rows.Row : [])
    .flatMap((row) => collectReportRows(row, [], 0))
    .filter((row) => row.label || row.amount !== null);
  const header = payload?.Header || {};

  return {
    reportName: cleanReportName,
    title: text(header.ReportName, 128) || cleanReportName,
    startDate: text(header.StartPeriod || payload?.start_date, 32),
    endDate: text(header.EndPeriod || payload?.end_date, 32),
    accountingMethod: text(header.ReportBasis, 64),
    currency: text(header.Currency || payload?.currency, 16),
    generatedAt: text(header.Time, 64),
    rowCount: rows.length,
    metrics: reportMetrics(cleanReportName, rows, payload),
    highlights: rows
      .filter((row) => row.amount !== null)
      .slice(0, 12)
      .map((row) => ({
        label: row.label,
        amount: row.amount,
        depth: row.depth,
      })),
  };
}

export function summarizeQboEntityForUi(entityType, payload = {}) {
  const listEntity = normalizeQboListEntity(entityType, payload);
  if (listEntity) {
    return {
      entityType,
      id: listEntity.qboId,
      label: listEntity.displayName || listEntity.name || `${entityType} ${listEntity.qboId}`,
      subtitle: [listEntity.type, listEntity.subType].filter(Boolean).join(" / "),
      amount: listEntity.balance || 0,
      status: listEntity.active ? "active" : "inactive",
    };
  }
  const transaction = normalizeQboTransaction(entityType, payload);
  if (transaction) {
    return {
      entityType,
      id: transaction.qboId,
      label: transaction.docNumber || `${entityType} ${transaction.qboId}`,
      subtitle: [transaction.paidStatus, transaction.missingDataStatus].filter(Boolean).join(" / "),
      amount: transaction.totalAmount || 0,
      status: transaction.suspiciousStatus,
    };
  }
  return null;
}
