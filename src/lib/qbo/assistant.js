import "server-only";

function count(value) {
  return Number(value || 0);
}

function money(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);
}

function topItems(items = [], labelKey, amountKey, limit = 3) {
  return [...items]
    .sort((a, b) => count(b?.[amountKey]) - count(a?.[amountKey]))
    .slice(0, limit)
    .map((item) => `${item?.[labelKey] || "Unnamed"} (${money(item?.[amountKey])})`);
}

function openChecklistItems(monthClose = {}, limit = 4) {
  return (monthClose.checklist || [])
    .filter((item) => item?.status !== "completed")
    .slice(0, limit)
    .map((item) => `${item.title}${count(item.count) ? ` (${count(item.count)})` : ""}`);
}

function openExceptionMatches(exceptionRules = {}, limit = 3) {
  return (exceptionRules.matches || [])
    .slice(0, limit)
    .map((match) => `${match.ruleName || "Exception"} on ${match.entityType || "transaction"} ${match.docNumber || match.qboId || match.transactionId}`);
}

function topicFromQuestion(question) {
  const text = String(question || "").toLowerCase();
  if (/today|changed|new|daily|morning/.test(text)) return "daily_books";
  if (/handoff|close packet|bookkeeper|accountant|cpa|month.?end|close/.test(text)) return "close_readiness";
  if (/receipt|evidence|attach/.test(text)) return "receipts";
  if (/\b(cash|bank|payables?|receivables?|ar|ap)\b/.test(text)) return "cash";
  if (/margin|job|project|profit/.test(text)) return "job_costing";
  if (/approval|writeback|write-back|execute/.test(text)) return "approvals";
  if (/vendor|spend|supplier/.test(text)) return "vendors";
  if (/suspicious|weird|duplicate|risk/.test(text)) return "risk";
  return "close_readiness";
}

function actionList(topic, { summary = {}, daily = {}, lineCoverage = {}, packet = {} } = {}) {
  const actions = [];
  if (count(summary.missingReceipts)) actions.push("Collect or waive missing receipts before month-end handoff.");
  if (count(summary.missingData)) actions.push("Clear transactions missing vendor, customer, class, department, account, or job context.");
  if (count(summary.suspiciousTransactions)) actions.push("Review suspicious or unusual charges before approving writebacks.");
  if (count(summary.unassignedJobs)) actions.push("Confirm project/customer links for unassigned job-cost transactions.");
  if (count(summary.pendingWriteback)) actions.push("Approve, reject, or execute queued QuickBooks writeback actions.");
  if (count(daily.missingReceiptsToday)) actions.push("Handle same-day missing receipts while vendor context is still fresh.");
  if (count(daily.suspiciousToday)) actions.push("Review today's suspicious transactions before they age into close cleanup.");
  if (count(lineCoverage.missingTaxCode)) actions.push("Resolve line-level tax-code gaps before accountant handoff.");
  if (count(packet.cleanupIssueCount)) actions.push("Use the close packet CSV to hand blockers, notes, receipts, approvals, and report freshness to the accountant.");
  if (!actions.length) actions.push("Run a fresh import, CDC sweep, and report refresh before closing the books.");
  if (topic === "daily_books") actions.unshift("Start with today's imported, updated, money-in, money-out, and cleanup counts.");
  if (topic === "cash") actions.unshift("Refresh cash flow, balance sheet, AR aging, and AP aging reports before making cash decisions.");
  if (topic === "job_costing") actions.unshift("Confirm QuickBooks customer/project, class, and department mappings before trusting margin rollups.");
  return [...new Set(actions)].slice(0, 6);
}

export function buildQboAccountingBriefing({ snapshot = {}, question = "" } = {}) {
  const summary = snapshot.summary || {};
  const daily = snapshot.dailySummary || {};
  const cash = snapshot.cashPosition || {};
  const lineCoverage = snapshot.lineCoverage || {};
  const packet = snapshot.accountantPacket || {};
  const monthClose = snapshot.monthClose || {};
  const exceptionRules = snapshot.exceptionRules || {};
  const topic = topicFromQuestion(question);
  const vendorLeaders = topItems(snapshot.vendorSpend || [], "vendorName", "totalAmount");
  const projectLeaders = topItems(snapshot.projectMargins || [], "customerName", "margin");
  const openCloseItems = openChecklistItems(monthClose);
  const exceptionMatches = openExceptionMatches(exceptionRules);
  const needsAttention = count(summary.missingReceipts) + count(summary.missingData) + count(summary.suspiciousTransactions);
  const cleanupToday = count(daily.missingReceiptsToday) +
    count(daily.missingDataToday) +
    count(daily.suspiciousToday) +
    count(daily.unassignedJobsToday);
  const lineGaps = count(lineCoverage.missingAccount) +
    count(lineCoverage.missingItem) +
    count(lineCoverage.missingCustomer) +
    count(lineCoverage.missingClass) +
    count(lineCoverage.missingDepartment) +
    count(lineCoverage.missingTaxCode) +
    count(lineCoverage.missingBillableStatus);
  const guardrails = [
    "QuickBooks remains the ledger of record.",
    "This assistant summarizes cleanup signals from mirrored data and does not provide tax, legal, or CPA judgment.",
    "Every QuickBooks writeback must stay behind explicit approval.",
  ];

  const lines = [];
  if (topic === "daily_books") {
    lines.push(`${count(daily.transactionsToday)} transactions are dated today, and ${count(daily.importedToday)} records were imported into the mirror today.`);
    lines.push(`Today's net indexed movement is ${money(count(daily.moneyInAmount) - count(daily.moneyOutAmount))} from ${count(daily.moneyInCount)} money-in items and ${count(daily.moneyOutCount)} money-out items.`);
    lines.push(`${cleanupToday} same-day cleanup signals need review before they become close blockers.`);
  } else if (topic === "receipts") {
    lines.push(`${count(summary.missingReceipts)} transactions still need receipt review.`);
    lines.push(`${count(summary.pendingWriteback)} writeback actions are queued or approved, including receipt attachable work if present.`);
  } else if (topic === "cash") {
    lines.push(`Latest report snapshots show ${money(cash.cashAndBank)} in cash/bank signal, ${money(cash.totalReceivables)} receivables, and ${money(cash.totalPayables)} payables.`);
    lines.push(`Cash movement for the refreshed period is ${money(cash.netCashChange)}.`);
  } else if (topic === "job_costing") {
    lines.push(`Indexed job margin is ${money(summary.projectedMargin)} from ${money(summary.invoiceTotal)} revenue and ${money(summary.costTotal)} costs.`);
    lines.push(`${count(summary.unassignedJobs)} transactions still need confirmed job/customer assignment.`);
  } else if (topic === "approvals") {
    lines.push(`${count(summary.pendingWriteback)} QuickBooks writeback actions need approval or execution.`);
    lines.push("Approved receipt attachments can be executed only through the explicit approval executor.");
  } else if (topic === "vendors") {
    lines.push(vendorLeaders.length ? `Top vendor spend: ${vendorLeaders.join(", ")}.` : "Vendor spend has not been indexed yet.");
    const vendorRisks = (snapshot.vendorSpend || [])
      .filter((vendor) => count(vendor.missingReceipts) || count(vendor.suspiciousCount))
      .slice(0, 3)
      .map((vendor) => `${vendor.vendorName || "Unnamed"}: ${count(vendor.missingReceipts)} missing receipts, ${count(vendor.suspiciousCount)} suspicious`);
    if (vendorRisks.length) lines.push(`Vendor cleanup risks: ${vendorRisks.join("; ")}.`);
  } else if (topic === "risk") {
    lines.push(`${count(summary.suspiciousTransactions)} suspicious transactions and ${count(summary.missingData)} missing-data items need cleanup.`);
    if (exceptionMatches.length) lines.push(`Open rule matches include: ${exceptionMatches.join("; ")}.`);
  } else {
    lines.push(`${count(summary.totalTransactions)} QuickBooks transactions are mirrored, with ${needsAttention} items needing cleanup.`);
    lines.push(`${count(summary.openBills)} bills and ${count(summary.openInvoices)} invoices are still open.`);
    lines.push(`The accountant packet is ${count(packet.readinessScore)}% ready with ${count(packet.cleanupIssueCount)} cleanup blockers and ${count(packet.reportFreshnessCount)} fresh report snapshots.`);
    if (openCloseItems.length) lines.push(`Month-close checklist still needs: ${openCloseItems.join("; ")}.`);
  }
  if (projectLeaders.length && ["job_costing", "close_readiness"].includes(topic)) {
    lines.push(`Largest indexed project margins: ${projectLeaders.join(", ")}.`);
  }
  if (topic === "job_costing") {
    const negativeMargins = (snapshot.projectMargins || [])
      .filter((project) => count(project.margin) < 0)
      .slice(0, 3)
      .map((project) => `${project.customerName || "Unnamed"} (${money(project.margin)})`);
    if (negativeMargins.length) lines.push(`Negative indexed margins needing review: ${negativeMargins.join(", ")}.`);
  }
  if (lineGaps && ["job_costing", "close_readiness"].includes(topic)) {
    lines.push(`${lineGaps} line-level account, item, job, class, location, tax, or billable gaps remain.`);
  }

  return {
    generatedAt: new Date().toISOString(),
    topic,
    question: String(question || "").trim(),
    answer: lines.join(" "),
    actions: actionList(topic, { summary, daily, lineCoverage, packet }),
    signals: {
      totalTransactions: count(summary.totalTransactions),
      needsAttention,
      transactionsToday: count(daily.transactionsToday),
      cleanupToday,
      missingReceipts: count(summary.missingReceipts),
      missingData: count(summary.missingData),
      suspiciousTransactions: count(summary.suspiciousTransactions),
      pendingWriteback: count(summary.pendingWriteback),
      projectedMargin: count(summary.projectedMargin),
      lineGaps,
      readinessScore: count(packet.readinessScore),
      cleanupIssueCount: count(packet.cleanupIssueCount),
      monthCloseOpenCount: count(monthClose.openCount),
      exceptionOpenMatches: count(exceptionRules.openMatches),
      cashAndBank: count(cash.cashAndBank),
      totalReceivables: count(cash.totalReceivables),
      totalPayables: count(cash.totalPayables),
    },
    guardrails,
  };
}
