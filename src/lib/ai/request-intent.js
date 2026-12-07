// A question about records is not permission to modify those records. This
// intentionally covers informational requests, not a domain-specific task.
export function isRecordLookupRequest(text) {
  const request = String(text || "").trim();
  const lookup = /^(?:(?:please|can you|could you|would you)\s+)?(?:what|which|who|where|when|how many|how much|show|list|find|look up|search|tell me|report|check|read|summarize)\b/i.test(request);
  const explicitAction = /(?:^|[.!?;\n]\s*|\b(?:and|then|also)\s+)(?:please\s+)?(?:create|update|change|edit|delete|archive|remove|set|mark|move|assign|send|submit|apply for)\b/i.test(request);
  return lookup && !explicitAction;
}
