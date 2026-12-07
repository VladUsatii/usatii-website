import {markAiActionProposalExecuted} from "@/lib/ai/store";
import { dashboardReviewTypes } from "@/lib/ai/mcp/codex-tools";
import { assertAiPageAccess } from "@/lib/dashboard-acl-ai";
function normalize(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}
export async function executeApprovedAiActionProposal({ user, proposal } = {}) {
  if (!proposal) throw new Error("Action proposal is required.");
  if (proposal.status !== "approved") {
    const error = new Error("Action proposal must be approved before execution.");
    error.code = "AI_PROPOSAL_NOT_APPROVED";
    throw error;
  }

  const entityType = normalize(proposal.entityType);
  const currentAcl = await assertAiPageAccess(user, entityType, { write: true });
  if (currentAcl) user = currentAcl.user;
  const actionType = normalize(proposal.actionType);
  const proposalPayload = proposal.proposedPayload && typeof proposal.proposedPayload === "object" ? proposal.proposedPayload : {};
  if (dashboardReviewTypes.includes(entityType) && actionType === "execute") {
    const { dashboardOperations, canUseDashboardOperation } = await import("@/lib/ai/mcp/dashboard-operations");
    const { runWithDashboardAcl } = await import("@/lib/dashboard-acl-context");
    const { operation, input } = proposalPayload;
    const tool = Object.hasOwn(dashboardOperations, operation) && dashboardOperations[operation];
    const context = { acl: currentAcl, user, pages: currentAcl.pages };
    if (!tool?.review || operation !== proposal.entityId || entityType !== `mcp_${tool.page}_action` || !canUseDashboardOperation(tool, context)) {
      throw Object.assign(new Error("This reviewed operation is no longer available."), { status: 403 });
    }
    const result = await runWithDashboardAcl(currentAcl, () => tool.run(context, tool.args.parse(input)));
    const after = {
      operation, ok: true,
      ...(result.message?.id ? { messageId: result.message.id, deliveryStatus: result.message.status, threadId: result.threadId } : {}),
      ...(result.call?.id ? { callId: result.call.id } : {}),
      ...(result.entry?.id ? { entryId: result.entry.id } : {}),
      ...(tool.page === "automations" && result.id ? { runId: result.id } : {}),
      ...(result.changeRequest?.id ? { changeRequestId: result.changeRequest.id } : {}),
      ...(result.warning ? { warning: result.warning } : {}),
    };
    const executed = await markAiActionProposalExecuted({ user, proposalId: proposal.id, afterPayload: after });
    return { proposal: executed, execution: { riskLevel: "HIGH_WRITE", traceLabel: "Completed reviewed dashboard operation", result }, beforePayload: null, afterPayload: after };
  }
  if (entityType === "automation_publish" && actionType === "create") {
    const { publishWorkflow } = await import("@/lib/automations/store");
    const { workflowId, expectedRevision } = proposalPayload;
    if (workflowId !== proposal.entityId || !Number.isInteger(expectedRevision) || expectedRevision < 1) {
      throw new Error("The automation publication review is invalid.");
    }
    const published = await publishWorkflow(workflowId, expectedRevision, user);
    const after = { workflowId, name: published.name, version: published.published_version, enabled: published.enabled };
    const executedProposal = await markAiActionProposalExecuted({ user, proposalId: proposal.id, beforePayload: proposal.beforePayload, afterPayload: after });
    return { proposal: executedProposal, execution: { riskLevel: "HIGH_WRITE", traceLabel: "Published approved automation", result: after }, beforePayload: proposal.beforePayload, afterPayload: after };
  }
  if (entityType === "automation_live_run" && actionType === "create") {
    const { queueReviewedLiveRun } = await import("@/lib/automations/store");
    const { workflowId, expectedRevision, version, input } = proposalPayload;
    if (workflowId !== proposal.entityId || !Number.isInteger(version) || version < 1 || !input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("The live automation run review is invalid.");
    }
    const queued = await queueReviewedLiveRun(workflowId, user, { input, version, expectedRevision, proposalId: proposal.id });
    const after = { workflowId, version, runId: queued.id, mode: "live" };
    const executedProposal = await markAiActionProposalExecuted({ user, proposalId: proposal.id, afterPayload: after });
    return { proposal: executedProposal, execution: { riskLevel: "HIGH_WRITE", traceLabel: "Queued approved live automation run", result: after }, beforePayload: null, afterPayload: after };
  }
  if (entityType === "automation_status" && actionType === "update") {
    const { archiveWorkflow, setWorkflowEnabled } = await import("@/lib/automations/store");
    const { workflowId, expectedRevision, operation } = proposalPayload;
    if (workflowId !== proposal.entityId || !Number.isInteger(expectedRevision) || expectedRevision < 1 || !["enable", "disable", "archive"].includes(operation)) {
      throw new Error("The automation status review is invalid.");
    }
    const workflow = operation === "archive"
      ? await archiveWorkflow(workflowId, expectedRevision)
      : await setWorkflowEnabled(workflowId, operation === "enable", expectedRevision);
    const after = { workflowId, name: workflow.name, version: workflow.published_version, enabled: workflow.enabled, archived: workflow.archived };
    const executedProposal = await markAiActionProposalExecuted({ user, proposalId: proposal.id, beforePayload: proposal.beforePayload, afterPayload: after });
    return { proposal: executedProposal, execution: { riskLevel: "HIGH_WRITE", traceLabel: "Changed approved automation status", result: after }, beforePayload: proposal.beforePayload, afterPayload: after };
  }
  throw new Error("Unsupported action proposal.");
}
