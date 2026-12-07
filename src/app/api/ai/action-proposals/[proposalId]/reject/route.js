import { withPageAcl } from "@/lib/dashboard-acl-guard";
import {NextResponse} from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import {salesStateAfterProposalDecision} from "@/lib/ai/decisionContinuation";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import {decideAiActionProposal,getAiConversationForUser,updateAiConversationState} from "@/lib/ai/store";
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
    const proposal = await decideAiActionProposal({
      user: session.user,
      proposalId: await getProposalId(context),
      decision: "rejected",
      note: payload.note,
    });
    if (!proposal) return NextResponse.json({ error: "Not found." }, { status: 404 });
    const resumed=await resumeAiAfterDecision({ conversationId: proposal.conversationId, proposalId: proposal.id });
    const conversation=await getAiConversationForUser({user:session.user,conversationId:proposal.conversationId});
    const nextState=salesStateAfterProposalDecision(conversation?.state||{},proposal,"rejected");
    if(JSON.stringify(nextState)!==JSON.stringify(conversation?.state||{}))await updateAiConversationState({user:session.user,conversationId:proposal.conversationId,state:nextState});
    return NextResponse.json({ok:true,proposal,message:"Rejected. No Customer data was changed.",continuationQueued:resumed>0,continuationId:resumed>0?proposal.id:null});
  } catch (error) {
    const status = error?.code === "AI_PROPOSAL_ALREADY_REVIEWED" ? 409 : 400;
    return NextResponse.json({ error: String(error?.message || "Unable to reject action proposal.") }, { status });
  }
}

const aclOriginalPOST = withApiMetrics("ai_action_proposal_reject_post", postHandler);

export const POST = withPageAcl("/api/ai/action-proposals/[proposalId]/reject", "POST", aclOriginalPOST);
