import { createHash } from "node:crypto";
import { topologicalWorkFlowOrder } from "@/lib/workflow-platform/graph";
import { getWorkFlowDomainAdapter } from "@/lib/workflow-platform/domain-adapters";

export const WORK_FLOW_AUTOMATION_TRIGGERS = Object.freeze(["item.created", "item.moved", "item.archived", "item.restored", "item.trashed", "cell.changed", "status.entered", "status.left", "assignment.changed", "date.reached", "schedule.recurring", "dependency.changed", "form.submitted", "update.posted", "mention.posted", "asset.attached", "approval.decided", "domain.event", "webhook.received", "manual", "api", "workflow.child"]);
export const WORK_FLOW_AUTOMATION_STEPS = Object.freeze(["set_cell", "create_item", "move_item", "archive_item", "create_update", "notify", "send_email", "send_sms", "webhook", "domain_command", "delay", "approval", "branch", "child_workflow", "ai_proposal"]);
export const WORK_FLOW_EVENT_TRIGGER_MAP = Object.freeze({
  "workflow.item.created": "item.created",
  "workflow.item.moved": "item.moved",
  "workflow.item.archived": "item.archived",
  "workflow.item.restored": "item.restored",
  "workflow.item.trashed": "item.trashed",
  "workflow.item.updated": Object.freeze(["cell.changed", "status.entered", "status.left", "assignment.changed"]),
  "workflow.dependency.changed": "dependency.changed",
  "workflow.form.submitted": "form.submitted",
  "workflow.update.posted": "update.posted",
  "workflow.mention.posted": "mention.posted",
  "workflow.asset.attached": "asset.attached",
  "workflow.schedule.date.reached": "date.reached",
  "workflow.schedule.recurring": "schedule.recurring",
});
export function workFlowTriggerTypesForEvent(topic) { const value = WORK_FLOW_EVENT_TRIGGER_MAP[topic]; return Array.isArray(value) ? value : value ? [value] : []; }

function error(message, path, code = "INVALID_AUTOMATION") { throw Object.assign(new Error(message), { code: "VALIDATION_FAILED", status: 400, fieldErrors: [{ field: path, code, message }] }); }
function canonical(value) { if (Array.isArray(value)) return value.map(canonical); if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])); return value; }
function eventValue(input, field) { return String(field || "").split(".").filter(Boolean).reduce((value, key) => value && typeof value === "object" ? value[key] : undefined, input); }

export function evaluateWorkFlowAutomationCondition(condition, input = {}) {
  if (!condition || (typeof condition === "object" && !Array.isArray(condition) && !Object.keys(condition).length)) return true;
  if (condition.op === "and") return (condition.children || []).every((child) => evaluateWorkFlowAutomationCondition(child, input));
  if (condition.op === "or") return (condition.children || []).some((child) => evaluateWorkFlowAutomationCondition(child, input));
  if (condition.op === "not") return !evaluateWorkFlowAutomationCondition(condition.child || condition.children?.[0], input);
  const actual = eventValue(input, condition.field);
  const expected = condition.value;
  if (condition.op === "is_empty") return actual === null || actual === undefined || actual === "" || (Array.isArray(actual) && !actual.length);
  if (condition.op === "is_not_empty") return !evaluateWorkFlowAutomationCondition({ ...condition, op: "is_empty" }, input);
  if (condition.op === "contains") return Array.isArray(actual) ? actual.map(String).includes(String(expected)) : String(actual ?? "").toLocaleLowerCase().includes(String(expected ?? "").toLocaleLowerCase());
  if (condition.op === "in") return Array.isArray(expected) && expected.map(String).includes(String(actual));
  if (condition.op === "neq") return String(actual ?? "") !== String(expected ?? "");
  if (condition.op === "gt") return Number(actual) > Number(expected);
  if (condition.op === "gte") return Number(actual) >= Number(expected);
  if (condition.op === "lt") return Number(actual) < Number(expected);
  if (condition.op === "lte") return Number(actual) <= Number(expected);
  return String(actual ?? "") === String(expected ?? "");
}

export function workFlowAutomationMatchesEvent({ trigger, condition }, event) {
  const triggerTypes = workFlowTriggerTypesForEvent(event?.topic);
  if (!triggerTypes.includes(trigger?.type)) return false;
  const payload = event.payload || {};
  if (trigger.columnId && ![].concat(payload.changedColumns || [], payload.columnId || []).map(String).includes(String(trigger.columnId))) return false;
  const relevantChanges = (payload.changes || []).filter((change) => !trigger.columnId || String(change.columnId) === String(trigger.columnId));
  if (trigger.type === "status.entered" && !relevantChanges.some((change) => change.type === "status" && (trigger.value === undefined || String(change.after ?? "") === String(trigger.value)))) return false;
  if (trigger.type === "status.left" && !relevantChanges.some((change) => change.type === "status" && (trigger.value === undefined || String(change.before ?? "") === String(trigger.value)))) return false;
  if (trigger.type === "assignment.changed" && !relevantChanges.some((change) => ["person_refs", "team_refs", "assignee_refs"].includes(change.type))) return false;
  if (trigger.groupId && String(payload.groupId || "") !== String(trigger.groupId)) return false;
  if (trigger.itemId && String(payload.itemId || "") !== String(trigger.itemId)) return false;
  return evaluateWorkFlowAutomationCondition(condition, { event: payload, ...payload });
}

export function validateWorkFlowAutomation(input, { allowedColumnIds = [], allowedConnectionIds = [] } = {}) {
  const trigger = input?.trigger;
  if (!trigger || !WORK_FLOW_AUTOMATION_TRIGGERS.includes(trigger.type)) error("Unsupported automation trigger.", "trigger.type", "UNSUPPORTED_TRIGGER");
  if (["cell.changed", "status.entered", "status.left", "assignment.changed", "date.reached"].includes(trigger.type) && (!trigger.columnId || !allowedColumnIds.includes(trigger.columnId))) error("Trigger references an unavailable column.", "trigger.columnId", "UNKNOWN_COLUMN");
  if (trigger.type === "schedule.recurring" && !["daily", "weekly", "monthly"].includes(trigger.frequency)) error("Recurring triggers require a daily, weekly, or monthly frequency.", "trigger.frequency", "INVALID_FREQUENCY");
  const steps = Array.isArray(input.steps) ? input.steps : [];
  if (!steps.length || steps.length > 100) error("Automation requires between 1 and 100 steps.", "steps", "STEP_LIMIT");
  const ids = new Set();
  for (const [index, step] of steps.entries()) {
    const key = String(step?.key || "").trim();
    if (!key || ids.has(key)) error("Every automation step needs a unique key.", `steps.${index}.key`, "DUPLICATE_STEP_KEY");
    ids.add(key);
    if (!WORK_FLOW_AUTOMATION_STEPS.includes(step.type)) error("Unsupported automation step.", `steps.${index}.type`, "UNSUPPORTED_STEP");
    if (step.columnId && !allowedColumnIds.includes(step.columnId)) error("Step references an unavailable column.", `steps.${index}.columnId`, "UNKNOWN_COLUMN");
    if (step.connectionId && !allowedConnectionIds.includes(step.connectionId)) error("Step references an unavailable integration connection.", `steps.${index}.connectionId`, "UNKNOWN_CONNECTION");
    if (step.type === "delay" && (!Number.isFinite(Number(step.durationSeconds ?? step.duration)) || Number(step.durationSeconds ?? step.duration) < 0)) error("Delay duration must be non-negative.", `steps.${index}.duration`);
    if (step.type === "send_sms") {
      if (!String(step.inboxId || "").trim()) error("SMS steps require a VoIP.ms text inbox.", `steps.${index}.inboxId`, "SMS_INBOX_REQUIRED");
      if (!String(step.to || step.recipient || step.recipientColumnId || "").trim()) error("SMS steps require a recipient or recipient column.", `steps.${index}.recipientColumnId`, "SMS_RECIPIENT_REQUIRED");
      if (!String(step.message || step.body || "").trim()) error("SMS steps require a message.", `steps.${index}.message`, "SMS_MESSAGE_REQUIRED");
      if (step.recipientColumnId && !allowedColumnIds.includes(step.recipientColumnId)) error("SMS recipient references an unavailable column.", `steps.${index}.recipientColumnId`, "UNKNOWN_COLUMN");
    }
    if (step.type === "send_email") {
      if (!String(step.to || step.recipient || step.recipientColumnId || "").trim()) error("Email steps require a recipient or recipient column.", `steps.${index}.recipientColumnId`, "EMAIL_RECIPIENT_REQUIRED");
      if (!String(step.subject || "").trim()) error("Email steps require a subject.", `steps.${index}.subject`, "EMAIL_SUBJECT_REQUIRED");
      if (!String(step.message || step.body || "").trim()) error("Email steps require a message.", `steps.${index}.message`, "EMAIL_MESSAGE_REQUIRED");
      if (step.recipientColumnId && !allowedColumnIds.includes(step.recipientColumnId)) error("Email recipient references an unavailable column.", `steps.${index}.recipientColumnId`, "UNKNOWN_COLUMN");
    }
    if (step.type === "domain_command") {
      const adapter = getWorkFlowDomainAdapter(step.domainType);
      if (!adapter) error("Domain command references an unknown adapter.", `steps.${index}.domainType`, "UNKNOWN_DOMAIN_ADAPTER");
      if (!String(step.entityId || "").trim()) error("Domain command requires an entity id.", `steps.${index}.entityId`, "DOMAIN_ENTITY_REQUIRED");
      if (!adapter.commands.includes(step.command)) error("Domain command is not registered by its owning adapter.", `steps.${index}.command`, "UNKNOWN_DOMAIN_COMMAND");
    }
    if (step.type === "ai_proposal" && step.autoExecute === true) error("AI proposals cannot auto-execute consequential actions.", `steps.${index}.autoExecute`, "AI_CONFIRMATION_REQUIRED");
  }
  const edges = [];
  for (const [index, step] of steps.entries()) {
    for (const next of Array.isArray(step.next) ? step.next : step.next ? [step.next] : []) {
      if (!ids.has(String(next))) error("Step points to an unknown next step.", `steps.${index}.next`, "UNKNOWN_STEP");
      edges.push({ from: step.key, to: String(next) });
    }
  }
  const order = topologicalWorkFlowOrder([...ids], edges);
  const limits = { maxExecutionsPerMinute: Math.max(1, Math.min(10000, Number(input?.limits?.maxExecutionsPerMinute) || 100)), maxStepsPerExecution: Math.max(1, Math.min(100, Number(input?.limits?.maxStepsPerExecution) || 100)), debounceSeconds: Math.max(0, Math.min(86400, Number(input?.limits?.debounceSeconds) || 0)) };
  const definition = { trigger: canonical(trigger), condition: canonical(input.condition || null), steps: canonical(steps), limits };
  return { definition, order, hash: createHash("sha256").update(JSON.stringify(definition)).digest("hex") };
}
