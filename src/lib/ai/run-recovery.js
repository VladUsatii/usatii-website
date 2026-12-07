// These legacy guards rejected the operation before creating any proposal.
// Only this known pre-execution failure is safe to return to the model.
export function recoverLegacyEstimateRejection(checkpoint) {
  const message = checkpoint?.error?.message;
  const known = new Set([
    "Estimate calculation and preview do not require confirmation. Present the completed draft instead; prepare a Customer write only after the salesperson explicitly asks to save or add it.",
    "Estimate calculation and preview do not require confirmation. Present all three completed drafts instead; prepare a Customer write only after the salesperson explicitly asks to save or add them.",
  ]);
  const call = checkpoint?.pendingCalls?.[0];
  let operation = call?.function?.name;
  if (operation === "execute_workspace_operation") {
    try {
      const args = typeof call.function.arguments === "string"
        ? JSON.parse(call.function.arguments)
        : call.function.arguments;
      operation = args?.operationId;
    } catch { return checkpoint; }
  }
  if (!known.has(message) || !["propose_customer_estimate", "propose_customer_estimate_set"].includes(operation)) return checkpoint;
  return {
    ...checkpoint,
    error: null,
    reconciliation: null,
    finalCandidate: null,
    pendingCalls: checkpoint.pendingCalls.slice(1),
    messages: [...(checkpoint.messages || []), { role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: "The estimate was not saved and no proposal was created. The stale workflow restriction has been removed. Continue the user's estimate request using the current tools.", code: "ESTIMATE_PREPARATION_NOT_EXECUTED" }) }],
  };
}
