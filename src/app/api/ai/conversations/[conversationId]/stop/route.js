import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import {cancelAiConversationContinuation,getAiConversationForUser,recordAiAuditEvent,updateAiConversationState} from "@/lib/ai/store";
import { listAiRuns, controlAiRun } from "@/lib/ai/run-store";
import {abortActiveTurn} from "@/lib/ai/turnControl";

async function postHandler(request,context) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canSendMessage) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  const params=await context?.params,conversationId=String(params?.conversationId||"").trim();
  const conversation=await getAiConversationForUser({user:session.user,conversationId});
  if(!conversation)return NextResponse.json({error:"Not found."},{status:404});
  if(!["owner","read_write"].includes(conversation.access||"owner"))return NextResponse.json({error:"This chat is read-only."},{status:403});
  let cancelledRuns = [];
  try {
    const runs = await listAiRuns({ user: session.user, conversationId });
    for (const run of runs.filter(run => !["completed", "failed", "cancelled"].includes(run.status))) {
      cancelledRuns.push(await controlAiRun({ user: session.user, conversationId, runId: run.id, action: "cancel" }));
    }
  } catch {
    return NextResponse.json({ error: "Unable to stop AI work. Please retry." }, { status: 503 });
  }
  const activeTurn=conversation.state?.activeTurn;
  const continuation=conversation.state?.pendingContinuation;
  if(continuation?.id&&["pending","processing"].includes(continuation.status)){
    const aborted=abortActiveTurn(continuation.id);
    let cancelled=null,recovered=false;
    try{
      cancelled=await cancelAiConversationContinuation({user:session.user,conversationId,eventId:continuation.id});
    }catch(error){
      const cancelledAt=new Date().toISOString();
      const fallbackState={...(conversation.state||{})};
      delete fallbackState.pendingContinuation;
      fallbackState.salesPipeline={...(fallbackState.salesPipeline||{}),status:"cancelled",cancelledAt};
      const persisted=await updateAiConversationState({user:session.user,conversationId,state:fallbackState}).catch(()=>null);
      if(!persisted&&!aborted)return NextResponse.json({error:"Unable to persist the USATII AI stop request."},{status:500});
      recovered=true;
    }
    const createdAt=new Date(continuation.createdAt||Date.now()).getTime();
    await recordAiAuditEvent({user:session.user,conversationId,eventType:"sales_pipeline_turn_cancelled",entityId:continuation.id,afterPayload:{sales_pipeline_version:conversation.state?.salesPipeline?.version||null,cancel_requested:true,cancel_latency_ms:Math.max(0,Date.now()-createdAt),continuation_id:continuation.id,controller_aborted:aborted,persistence_recovered:recovered}}).catch(()=>{});
    return NextResponse.json({ok:true,stopped:true,aborted,cancelled:Boolean(cancelled),recovered,continuationId:continuation.id,status:"cancelled"});
  }
  if(!activeTurn?.id)return NextResponse.json({ok:true,stopped:cancelledRuns.length>0,status:cancelledRuns.length?"cancelled":"idle",runs:cancelledRuns});
  const turn={...activeTurn,status:"cancel_requested",cancelRequestedAt:new Date().toISOString(),phase:"Cancelling"};
  const state={...(conversation.state||{}),activeTurn:turn};
  if(state.salesPipeline)state.salesPipeline={...state.salesPipeline,status:"cancel_requested"};
  await updateAiConversationState({user:session.user,conversationId,state});
  const aborted=abortActiveTurn(activeTurn.id);
  return NextResponse.json({ok:true,stopped:true,aborted,turnId:activeTurn.id,status:"cancel_requested"});
}

const aclOriginalPOST = withApiMetrics("ai_conversation_stop_post", postHandler);

export const POST = withPageAcl("/api/ai/conversations/[conversationId]/stop", "POST", aclOriginalPOST);
