import { z } from "zod";
import { recordOperationDomain, routeRecordRequest } from "../record-routing.js";

const args = z.strictObject({
  query: z.string().trim().min(1).max(300),
  access: z.enum(["any", "read", "write"]).default("any"),
  limit: z.number().int().min(1).max(12).default(8),
});
export const toolSearch = {
  name: "find_usatii_tools",
  description: "Search the authorized USATII operation catalog by business task. Returns MCP operation names and input schemas. Use Codex's native tool discovery to load the matching operation and call it directly.",
  inputSchema: z.toJSONSchema(args, { io: "input" }),
  annotations: { readOnlyHint: true },
};

const stopWords = new Set("a accessible an all and are can did do does for get how i in it last many me of on our please show that the this to was week were what when which who with would you".split(" "));
const synonyms = [
  ["hours", "work", "worked", "timecard", "timesheet", "shifts", "payroll", "clock", "overtime"],
  ["employee", "employees", "staff", "people", "person", "team"],
  ["lead", "leads", "inquiry", "inquiries", "prospect"],
  ["calendar", "appointment", "appointments", "event", "events", "booking", "bookings"],
  ["quickbooks", "qbo"],
  ["academy", "learning", "lms"],
  ["signature", "signatures", "signing", "esign"],
  ["file", "files", "document", "documents", "attachment", "attachments"],
  ["calls", "call", "voicemail", "phone"],
  ["message", "messages", "sms", "text", "texts"],
  ["permission", "permissions", "access", "acl"],
  ["payment", "payments", "payout", "payouts", "paid"],
  ["purchase", "purchasing", "vendor", "supplier", "bill"],
  ["publish", "publication", "launch", "activate"],
  ["report", "summary", "summarize", "analytics", "scorecard", "totals"],
];
const words = value => String(value || "").toLowerCase().match(/[a-z0-9]+/g) || [];
const singular = word => word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
const relatedWords = new Map();
for (const group of synonyms) {
  const normalized = group.map(singular);
  for (const word of normalized) relatedWords.set(word, normalized);
}

export function findRebuilditTools(input, tools) {
  const { query, access, limit } = args.parse(input);
  const queryWords = words(query);
  const terms = [...new Set(words(query.replace(/\bwork flow\b/gi, "workflow")).filter(word => !stopWords.has(word)).map(singular))];
  const exactName = queryWords.join("_");
  const route = routeRecordRequest(query);
  const ranked = tools.flatMap(tool => {
    if (access !== "any" && (tool.annotations?.readOnlyHint === true) !== (access === "read")) return [];
    if (tool.name === exactName) return [{ tool, score: Infinity }];
    const domain = recordOperationDomain(tool.name);
    if ((domain === "work_flow" && route.excludedWorkflow) || (domain === "crm" && route.excludedCrm)) return [];
    const entryIndex = route.entries.indexOf(tool.name);
    if (access !== "write" && entryIndex >= 0) return [{ tool, score: 1000 - entryIndex }];
    if (route.domains.length && !route.domains.includes(domain)) return [];
    const nameWords = words(tool.name).map(singular);
    const name = new Set(nameWords);
    const description = new Set(words(tool.description).map(singular));
    const scores = terms.map(term => {
      if (name.has(term)) return 9;
      const related = relatedWords.get(term) || [];
      if (related.some(word => name.has(word))) return 5;
      if (description.has(term)) return 4;
      return related.some(word => description.has(word)) ? 2 : 0;
    });
    const matched = scores.filter(Boolean).length;
    if (!matched) return [];
    const action = nameWords[0];
    // Links, exports and calculators are useful when explicitly requested.
    // For broad lookups, prioritize operations that return business records.
    const indirect = /^(open|navigate|export|configure|calculate|prepare|preview)$/.test(action) && !terms.includes(action);
    const needsRecord = access === "read" && tool.inputSchema?.required?.some(key => /Id$/.test(key));
    const score = (route.domains.includes(domain) ? 100 : 0) + scores.reduce((sum, value) => sum + value, 0) + matched * 3 - (indirect ? 12 : 0) - (needsRecord ? 4 : 0);
    return [{ tool, score }];
  }).sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name));
  return { matches: ranked.slice(0, limit).map(({ tool }) => tool), totalMatches: ranked.length, ...(route.domains.length ? { domains: route.domains } : {}) };
}

export const reviewTool = {
  name: "read_codex_action_review",
  description: "Check whether an action proposed by Codex is pending, approved, executed, rejected, or failed. This tool does not approve or execute an action.",
  inputSchema: {
    type: "object", properties: { proposalId: { type: "string" } },
    required: ["proposalId"], additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
};
