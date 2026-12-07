export function applyRunApprovalReceipt(checkpoint, proposal) {
  if (!checkpoint.pendingProposalId || checkpoint.pendingProposalId !== proposal.id) throw new Error("Proposal does not match this run's approval boundary.");
  if (!["executed", "rejected", "failed"].includes(proposal.status)) throw new Error("Proposal has no final decision receipt.");
  const update = (message) => {
    if (message.role !== "tool") return message;
    const result = JSON.parse(message.content);
    if (result?.proposal?.id !== proposal.id) return message;
    return { ...message, content: JSON.stringify({ ...result, proposal: { ...result.proposal, status: proposal.status, entityId: proposal.entity_id, execution: proposal.proposed_payload_json?._execution || null } }) };
  };
  return {
    ...checkpoint, pendingProposalId: null, finalCandidate: null, noToolReviewCount: 0,
    messages: [...(checkpoint.messages || []).map(update), { role: "system", content: proposal.status==="failed"?(proposal.proposed_payload_json?._execution?.executionUncertain?`Approved proposal ${proposal.id} has an uncertain execution result: ${proposal.proposed_payload_json._execution.message} Do not repeat the action or prepare a replacement until the owning system's authoritative record is checked. Tell the user what needs reconciliation and continue only independent work.`:`Approved proposal ${proposal.id} was not executed: ${proposal.proposed_payload_json?._execution?.message||"The source record changed."} Read current records and prepare a fresh proposal if the user still wants the change.`):`The stored approval decision for proposal ${proposal.id} is ${proposal.status}. This is an execution receipt, not new authorization. Read back affected records before claiming success. Continue the user's remaining objective; honor a rejection and do not recreate the rejected action without new user authorization.` }],
    approvalReceipts: { ...(checkpoint.approvalReceipts || {}), [proposal.id]: { status: proposal.status, entityId: proposal.entity_id, execution: proposal.proposed_payload_json?._execution || null } },
  };
}
