// QuickBooks Online Accounting destinations, in the order shown in its navigation.
export const accountingPages = [
  { id: "banking", label: "Bank transactions", path: "banking", action: "Review bank feed" },
  { id: "receipts", label: "Receipts", path: "receipts", action: "Open receipt capture" },
  { id: "accounts", label: "Chart of accounts", path: "chartofaccounts", action: "Manage accounts" },
  { id: "recurring", label: "Recurring transactions", path: "recurring", action: "Manage recurring templates" },
  { id: "revenueRecognition", label: "Revenue recognition", path: "revenue-recognition", action: "View recognition schedules", detail: "Recognition schedules and their posting controls are managed in QuickBooks." },
  { id: "fixedAssets", label: "Fixed assets", path: "fixed-assets", action: "Open asset register", detail: "The table shows fixed asset ledger accounts. Individual assets and depreciation schedules are in the QuickBooks register." },
  { id: "prepaidExpenses", label: "Prepaid expenses", path: "accruals", action: "View schedules and eligible transactions", detail: "QuickBooks manages prepaid schedules and transaction eligibility." },
];
