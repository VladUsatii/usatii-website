import "server-only";

import { streamOpenAIChatCompletion } from "@/lib/ai/openaiClient";
import { getDefaultModelId } from "@/lib/ai/modelRegistry";

function cleanJson(value) {
  const source = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(source);
}

function columnByHint(columns, pattern, types = []) {
  return columns.find((column) => (!types.length || types.includes(column.type)) && pattern.test(`${column.label} ${column.stableKey || ""}`));
}

function safeStepKey(value, fallback) {
  const key = String(value || fallback || "step").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return key || "step";
}

export function normalizeWorkFlowAutomationDraft(draft, fallback) {
  const source = draft && typeof draft === "object" && !Array.isArray(draft) ? draft : fallback;
  const fallbackSteps = Array.isArray(fallback?.steps) ? fallback.steps : [];
  const incomingSteps = Array.isArray(source?.steps) && source.steps.length ? source.steps : fallbackSteps;
  const usedKeys = new Set();
  const keyMap = new Map();
  const steps = incomingSteps.map((rawStep, index) => {
    const step = rawStep && typeof rawStep === "object" ? { ...rawStep } : {};
    const type = String(step.type || step.action || fallbackSteps[index]?.type || "").trim();
    const base = safeStepKey(step.key, type || `step_${index + 1}`);
    let key = base;
    let suffix = 2;
    while (usedKeys.has(key)) key = `${base}_${suffix++}`;
    usedKeys.add(key);
    if (step.key && !keyMap.has(String(step.key))) keyMap.set(String(step.key), key);
    return { ...step, key, type };
  });
  for (const step of steps) {
    if (!step.next) continue;
    const next = (Array.isArray(step.next) ? step.next : [step.next]).map((key) => keyMap.get(String(key)) || String(key));
    step.next = Array.isArray(step.next) ? next : next[0];
  }
  return {
    ...source,
    name: String(source?.name || fallback?.name || "Work Flow automation").trim().slice(0, 120),
    enabled: source?.enabled !== false,
    trigger: source?.trigger && typeof source.trigger === "object" ? source.trigger : fallback?.trigger,
    steps,
  };
}

export function fallbackWorkFlowAutomationDraft({ prompt, board, smsInboxes = [] } = {}) {
  const source = String(prompt || "").trim();
  const lower = source.toLowerCase();
  const columns = board.columns || [];
  const phoneColumn = columnByHint(columns, /(phone|mobile|cell|text)/i, ["phone", "text"]);
  const emailColumn = columnByHint(columns, /email/i, ["email", "text"]);
  const statusColumn = columnByHint(columns, /status|stage/i, ["status"]);
  const trigger = lower.includes("manually") || lower.includes("button") ? { type: "manual" }
    : lower.includes("when") && statusColumn ? { type: "cell.changed", columnId: statusColumn.id }
    : { type: "item.created" };
  if (/\b(text|sms)\b/.test(lower)) return { name: source.slice(0, 90) || "Send text message", enabled: true, trigger, steps: [{ key: "send_sms", type: "send_sms", inboxId: smsInboxes[0]?.id || "", ...(phoneColumn ? { recipientColumnId: phoneColumn.id } : {}), message: "{{item.name}} was updated. Open Work Flow for details." }] };
  if (/\bemail\b/.test(lower)) return { name: source.slice(0, 90) || "Send email", enabled: true, trigger, steps: [{ key: "send_email", type: "send_email", ...(emailColumn ? { recipientColumnId: emailColumn.id } : {}), subject: "Work Flow update: {{item.name}}", message: "{{item.name}} was updated. Open Work Flow for details." }] };
  return { name: source.slice(0, 90) || "Notify the team", enabled: true, trigger, steps: [{ key: "notify", type: "notify", audience: "board_subscribers", message: source || "A board item changed." }] };
}

export async function composeWorkFlowAutomationWithAi({ prompt, board, smsInboxes = [], userId = "" } = {}) {
  const fallback = fallbackWorkFlowAutomationDraft({ prompt, board, smsInboxes });
  if (!String(process.env.OPENAI_API_KEY || "").trim()) return { draft: normalizeWorkFlowAutomationDraft(fallback, fallback), generatedBy: "rules" };
  const schema = {
    board: { id: board.id, name: board.name, groups: (board.groups || []).map(({ id, title }) => ({ id, title })), columns: (board.columns || []).map(({ id, stableKey, label, type, settings }) => ({ id, stableKey, label, type, options: settings?.options || [] })) },
    smsInboxes,
    allowedTriggers: ["item.created", "cell.changed", "status.entered", "date.reached", "form.submitted", "update.posted", "schedule.recurring", "manual"],
    allowedActions: ["notify", "set_cell", "create_update", "create_item", "move_item", "archive_item", "delay", "send_sms", "send_email"],
    templates: ["{{item.name}}", "{{column.COLUMN_ID}}", "{{input.FIELD}}"],
  };
  const completion = await streamOpenAIChatCompletion({
    modelId: getDefaultModelId(), userId, maxTokens: 1800, reasoningEffort: "low", responseFormat: { type: "json_object" },
    messages: [
      { role: "system", content: "You compile plain-English requests into one editable Work Flow automation. Return strict JSON only: {name,enabled:true,trigger,steps}. Every step must contain a short unique key and an allowed type. Use only supplied IDs and allowed trigger/action types. For send_sms, choose an smsInboxes id and a phone/text recipientColumnId; never use or invent a voice/call number. For send_email choose an email/text recipientColumnId. Include concrete subject/message templates. Do not execute anything." },
      { role: "user", content: JSON.stringify({ request: String(prompt || "").slice(0, 4000), context: schema }) },
    ],
  });
  try { return { draft: normalizeWorkFlowAutomationDraft(cleanJson(completion.content), fallback), generatedBy: "rebuildit_ai", modelId: completion.modelId }; }
  catch { return { draft: normalizeWorkFlowAutomationDraft(fallback, fallback), generatedBy: "rules" }; }
}
