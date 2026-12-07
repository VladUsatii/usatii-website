// Existing Accounting tools that can render as modules on the shared workspace.
export const ACCOUNTING_PIN_OPTIONS = [
  "overview", "transactions", "invoices", "payments", "banking", "expenses",
  "accounts","customers","items","employees","journalEntries","budgets","recurring","classes","tax","references","estimates",
  "creditsRefunds","bills","purchaseOrders","projects","exceptions","suspicious","missingData","handoff",
  "vendors", "receipts", "reviewQueue", "reports", "timeLabor", "approvals", "monthClose", "connection",
];

export const DEFAULT_ACCOUNTING_PINS = ["transactions"];

export function validAccountingPins(pins) {
  return Array.isArray(pins) && pins.length <= ACCOUNTING_PIN_OPTIONS.length &&
    new Set(pins).size === pins.length && pins.every((id) => ACCOUNTING_PIN_OPTIONS.includes(id));
}
