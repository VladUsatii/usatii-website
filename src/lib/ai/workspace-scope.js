export const AI_INTEGRATION_SCOPES = {
  monday: {
    label: "Monday",
    pages: ["workflow", "inventory"],
    guidance: "Use the live Monday.com connector for board discovery and records. Verify current facts through Monday.com tools before answering. If access or the connection is unavailable, explain that in the answer. Work is a separate selection.",
  },
  quo: {
    label: "Quo",
    pages: ["communications"],
    guidance: "Use Communications operations for Quo calls, messages, and contacts. Check the inbox or record provider before attributing a result to Quo.",
  },
  voipms: {
    label: "VoIP.ms",
    pages: ["communications"],
    guidance: "Use Communications operations for VoIP.ms. Check the inbox or record provider before attributing a result to VoIP.ms.",
  },
  adp: { label: "ADP", pages: ["payroll", "time"] },
  quickbooks: { label: "QuickBooks", pages: ["accounting", "invoices"] },
  "google-calendar": { label: "Google Calendar", pages: ["appointments-calendar"] },
  gmail: { label: "Gmail", pages: ["permits"] },
  paypal: { label: "PayPal", pages: ["time"] },
};

export const AI_WORKSPACE_SCOPES = {
  workspace: "None",
  ...Object.fromEntries(Object.entries(AI_INTEGRATION_SCOPES).map(([id, config]) => [id, config.label])),
  workflow: "Work",
  accounting: "Accounting",
  library: "Library",
  customers: "Customers",
  catalog: "Catalog",
  scheduling: "Leads",
  communications: "Communications",
  inventory: "Inventory",
};

export function isAiWorkspaceScope(scope) {
  return Object.hasOwn(AI_WORKSPACE_SCOPES, scope);
}

export function canUseAiWorkspaceScope(scope, pages) {
  if (!isAiWorkspaceScope(scope)) return false;
  if (scope === "workspace") return true;
  if (scope === "monday") return pages?.workflow?.write === true || pages?.inventory?.write === true;
  const required = Object.hasOwn(AI_INTEGRATION_SCOPES, scope) ? AI_INTEGRATION_SCOPES[scope].pages : [scope];
  return required.some(page => pages?.[page]?.view === true);
}

export function defaultAiWorkspaceScope(pages) {
  return "workspace";
}

export function isMondayAiOperation(name) {
  return /^(?:list|read|propose)_monday_/.test(name);
}

export function allowsScopedAiOperation(scope, name, pages) {
  if (!scope || scope === "workspace" || name === "read_chat_document") return true;
  if (!pages.length) return false;
  switch (scope) {
    case "monday":
      return pages.every(page => page === "workflow" || page === "inventory") && isMondayAiOperation(name);
    case "quo":
      return name !== "read_communication_provider_finance" && pages.every(page => page === "communications");
    case "voipms":
      return pages.every(page => page === "communications");
    case "adp":
      return pages.every(page => page === "payroll" || page === "time") && /(?:^|_)adp(?:_|$)/.test(name);
    case "quickbooks":
      return pages.every(page => page === "accounting" || page === "invoices") ||
        (/^(?:read|propose)_qbo_job_link$/.test(name) && pages.includes("accounting"));
    case "google-calendar":
      return pages.every(page => page === "appointments-calendar");
    case "gmail":
      return pages.every(page => page === "permits");
    case "paypal":
      return pages.every(page => page === "time") && /(?:^|_)paypal(?:_|$)/.test(name);
    default:
      return pages.every(page => page === scope);
  }
}
