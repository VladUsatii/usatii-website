export const WORK_FLOW_MENTION_PUSH_TOPIC = "workflow.notification.push";

const escape = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function containsWorkFlowMention(bodyText, name) {
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_@])@${escape(name)}(?![\\p{L}\\p{N}_])`, "iu").test(bodyText);
}

export function resolveWorkFlowMentions({ bodyText = "", candidates = [], explicitIds = [] } = {}) {
  const ids = new Set(explicitIds.map(String));
  const available = new Set(candidates.map((person) => String(person.id)));
  if ([...ids].some((id) => !available.has(id))) throw Object.assign(new Error("One or more mentioned people cannot access this board."), { code: "VALIDATION_FAILED", status: 400 });
  const everyone = containsWorkFlowMention(bodyText, "everyone");
  return candidates.filter((person) => ids.has(String(person.id)) || everyone || (person.displayName && containsWorkFlowMention(bodyText, person.displayName)));
}
