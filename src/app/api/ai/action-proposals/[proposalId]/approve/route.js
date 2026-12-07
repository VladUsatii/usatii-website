import { withPageAcl } from "@/lib/dashboard-acl-guard";
import {NextResponse} from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { executeApprovedAiActionProposal } from "@/lib/ai/actionExecutor";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import {decideAiActionProposal,getAiActionProposalForUser,getAiConversationForUser,markAiActionProposalFailed,updateAiConversationState} from "@/lib/ai/store";
import {applyApprovedSalesExecution,reconcileApprovedSalesTodo} from "@/lib/ai/decisionContinuation";
import {getCustomer} from "@/lib/customers-store";
import {summarizeCustomerSalesProgress} from "@/lib/ai/toolRegistry";
import {resumeAiAfterDecision} from "@/lib/ai/resume-after-decision";

export const runtime = "nodejs";
export const maxDuration = 300;

async function getProposalId(context) {
  const params = await context?.params;
  return String(params?.proposalId || "").trim();
}

async function postHandler(request, context) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canSendMessage) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const payload = await request.json().catch(() => ({}));
  try {
    const proposalId=await getProposalId(context);
    let proposal;
    try{
      proposal=await decideAiActionProposal({user:session.user,proposalId,decision:"approved",note:payload.note});
    }catch(error){
      if(error?.code!=="AI_PROPOSAL_ALREADY_REVIEWED")throw error;
      const existing=await getAiActionProposalForUser({user:session.user,proposalId});
      if(existing?.status!=="approved"||!["government_customer_from_bid","qbo_record"].includes(existing.entityType))throw error;
      proposal=existing;
    }
    if (!proposal) return NextResponse.json({ error: "Not found." }, { status: 404 });
    try {
      const execution = await executeApprovedAiActionProposal({ user: session.user, proposal });
      const resumed=await resumeAiAfterDecision({ conversationId: execution.proposal.conversationId, proposalId: execution.proposal.id });
      const result=execution.execution.result||{};
      const customerId=String(result.customerId||result.customer?.id||execution.proposal.proposedPayload?.customerId||"");
      const reconciliationErrors=[];
      let conversation=null,nextState=null;
      try{
        conversation=await getAiConversationForUser({user:session.user,conversationId:execution.proposal.conversationId});
        const executedState=applyApprovedSalesExecution(conversation?.state||{},execution.proposal,result);
        const customer=customerId?await getCustomer(customerId):null;
        nextState=customer
          ?reconcileApprovedSalesTodo(executedState,execution.proposal,{...customer,salesProgress:summarizeCustomerSalesProgress(customer)})
          :executedState;
        await updateAiConversationState({user:session.user,conversationId:execution.proposal.conversationId,state:nextState});
      }catch(error){
        reconciliationErrors.push(`state: ${String(error?.message||error)}`);
        nextState=conversation?.state||{};
      }
      return NextResponse.json({
        ok: true,
        proposal: execution.proposal,
        executed: true,
        result,
        continuationQueued:resumed>0,
        continuationId:resumed>0?execution.proposal.id:null,
        reconciliationPending:reconciliationErrors.length>0,
        reconciliationErrors,
      });
    } catch (executionError) {
      if((proposal.entityType==="monday_item"&&["MONDAY_ITEM_CHANGED","MONDAY_ITEM_NOT_FOUND","MONDAY_BOARD_NOT_FOUND","MONDAY_COLUMN_NOT_FOUND","MONDAY_VALUES_INVALID","MONDAY_ID_INVALID"].includes(executionError?.code))||
         (proposal.entityType==="qbo_record"&&["QBO_AI_PROPOSAL_INVALID","QBO_APPROVAL_REALM_CHANGED","QBO_APPROVAL_UNSUPPORTED_CREATE","QBO_APPROVAL_INVALID_CREATE"].includes(executionError?.code))){
        const failed=await markAiActionProposalFailed({user:session.user,proposalId:proposal.id,code:executionError.code,message:executionError.message});
        if(failed)await resumeAiAfterDecision({conversationId:failed.conversationId,proposalId:failed.id});
        return NextResponse.json({ok:true,proposal:failed,executed:false,message:executionError.message});
      }
      if(proposal.entityType==="qbo_record"&&executionError?.code!=="AI_ACTION_EXECUTOR_UNSUPPORTED")throw executionError;
      const uncertain=executionError?.code!=="AI_ACTION_EXECUTOR_UNSUPPORTED"&&executionError?.preExecution!==true;
      const failed=await markAiActionProposalFailed({user:session.user,proposalId:proposal.id,code:executionError.code||"AI_ACTION_EXECUTION_UNCERTAIN",message:executionError.message,executionUncertain:uncertain});
      if(failed)await resumeAiAfterDecision({conversationId:failed.conversationId,proposalId:failed.id});
      return NextResponse.json({
        ok: true,
        proposal:failed||proposal,
        executed: false,
        message: String(executionError.message),
        reconciliationPending:uncertain,
      });
    }
  } catch (error) {
    const status = error?.status === 403 || error?.code === "AI_TOOL_FORBIDDEN" ? 403 : error?.code === "AI_PROPOSAL_ALREADY_REVIEWED" ? 409 : 400;
    return NextResponse.json({ error: String(error?.message || "Unable to approve action proposal.") }, { status });
  }
}

const aclOriginalPOST = withApiMetrics("ai_action_proposal_approve_post", postHandler);

export const POST = withPageAcl("/api/ai/action-proposals/[proposalId]/approve", "POST", aclOriginalPOST);
