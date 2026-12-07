const sources = {
  work_flow: {
    operations: /^(?:(?:list|read|query|create|update|move|add|resolve)_(?:my_)?workflow_)/,
    entry: "list_workflow_v1_boards",
    instruction: "Use live Work Flow boards for project facts. Resolve the workspace and board, read the schema, and query the actual business fields. Keep an empty or unavailable Work Flow result attributed to Work Flow.",
  },
  crm: {
    operations: /^(?:(?:list|read|search|resolve|load|propose|update)_(?:sales_|customer_)|read_relationship_context$)/,
    entry: "search_sales_customers",
    instruction: "Use the Sales CRM for customer identity, estimates, proposals, signatures, and sales-cycle activity. Search for the customer and read the relevant CRM record or document.",
  },
};

export const RECORD_SOURCE_POLICY = `${sources.work_flow.instruction} ${sources.crm.instruction}
`;

export function routeRecordRequest(request) {
  const text = String(request ?? "").toLowerCase().replace(/[’]/g, "'");
  // Remove negative source instructions before identifying explicit source references.
  const allowedText = text.replace(/\b(?:do not|don't|never|without|exclude|avoid|no)\s+(?:(?:use|using|search|query|check|look at|the)\s+)*(?:work\s*flow|sales\s+crm|crm|one\s*click|monday(?:\.com)?|customers\s+tab)\b/g, match => {
    return /work\s*flow/.test(match) ? " excluded_workflow " : /crm|one\s*click|customers/.test(match) ? " excluded_crm " : " ";
  });
  const explicitWorkflow = /\b(?:work\s*flow|20\d{2}\s+workspace)\b/.test(allowedText) && !/\bautomation workflows?\b/.test(allowedText);
  const explicitCrm = /\b(?:crm|one\s*click|customers\s+tab|sales\s+cycle)\b/.test(allowedText);
  const excludedWorkflow = allowedText.includes("excluded_workflow");
  const excludedCrm = allowedText.includes("excluded_crm");
  const recentClients = /\b(?:recent|newest|latest|last|newly contracted|new)\s+(?:\w+\s+){0,2}(?:clients?|customers?|homeowners?|contracted (?:jobs|projects))\b/.test(allowedText);
  const installs = /\b(?:installs|installations?|install\s+(?:jobs?|board|status|dates?|schedule|progress|assignments?|blockers?)|production\s+(?:jobs?|status|schedule|progress|blockers?))\b/.test(allowedText);
  const project = installs || /\b(?:projects?|job status|project management|blockers?|waiting (?:on|for) materials|assigned crews?|permit status|(?:latest|newest|current|active|upcoming)\s+jobs(?!\s+openings?))\b/.test(allowedText);
  const sales = /\b(?:estimates?|proposals?|quotes?|quoted|sales follow[- ]?ups?|sales pipeline|deal history|sales leads|agreement status|customer records?)\b/.test(allowedText);
  const otherDomain = /\b(?:hours|payroll|timecards?|timesheets?|overtime|sales coaching|sales scorecard|library document|automation|employment|job openings)\b/.test(allowedText);
  const mixedRecency = recentClients && /\b(?:clients?|customers?|contracted (?:jobs|projects))\b.*(?:\band\b|\bwith\b|[;,]).*\b(?:estimates?|proposals?|quotes?|quoted|follow[- ]?ups?)\b/.test(allowedText);
  const workflow = !excludedWorkflow && (explicitWorkflow || (!otherDomain && (project || (recentClients && ((!explicitCrm && !sales) || mixedRecency)))));
  const crm = !excludedCrm && (explicitCrm || (!otherDomain && sales));
  const domains = [workflow && "work_flow", crm && "crm"].filter(Boolean);
  const useRecent = workflow && recentClients && (!explicitCrm || mixedRecency) && !/\b(?:20(?!26)\d{2}\s+workspace|created|added|updated|imported)\b/.test(allowedText);
  const entries = [
    ...(workflow ? [sources.work_flow.entry] : []),
    ...(crm ? [sources.crm.entry, "read_sales_customer"] : []),
    ...(workflow && crm ? ["read_relationship_context"] : []),
  ];
  return { domains, entries, useRecent, excludedWorkflow, excludedCrm };
}

export function recordOperationDomain(name) {
  return Object.keys(sources).find(domain => sources[domain].operations.test(name));
}

export function recordRouteMessage(request, availableTools) {
  const route = routeRecordRequest(request);
  if (!route.domains.length && !route.excludedWorkflow && !route.excludedCrm) return "";
  const directions = route.domains.map(domain => sources[domain].instruction);
  const available = route.entries.filter(name => availableTools.includes(name));
  if (available.length) directions.push(`Starting operations: ${available.join(", ")}.`);
  const unavailable = route.domains.filter(domain => !availableTools.some(name => recordOperationDomain(name) === domain));
  if (unavailable.length) directions.push(`No authorized operations for: ${unavailable.join(", ")}. Report unavailable access.`);
  if (route.excludedWorkflow) directions.push("The user excluded Work Flow.");
  if (route.excludedCrm) directions.push("The user excluded CRM.");
  if (route.domains.length > 1) directions.push("Use both sources for their respective facts. Join only on verified identifiers or confirmed links.");
  return directions.join(" ");
}

export function initialRecordToolChoice(request, availableTools) {
  const route = routeRecordRequest(request);
  const [name] = route.entries;
  // For broader or mixed tasks the model needs to choose arguments and may need both domains.
  if (route.domains.length !== 1 || !availableTools.includes(name)) return undefined;
  if (name !== "read_workflow_recent_clients" && name !== "read_workflow_installs") return undefined;
  if (/\b(?:create|add|update|change|delete|move|send|assign|archive|mark|edit|cancel|reschedule|count|how many)\b/i.test(request)) return undefined;
  return { type: "function", function: { name } };
}
