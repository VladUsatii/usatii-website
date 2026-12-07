import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { runAiAgentTurnStream } from "@/lib/ai/agentLoop";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import { consumeAiPromptQuota, getAiConversationForUser, getAiMessageForUser, recordAiAuditEvent,reviseAiUserMessageAndPrune, setAiConversationActiveTurn,updateAiConversationState } from "@/lib/ai/store";
import { deletePrunedAiSalesPhotos, persistAiSalesSourcePhotos } from "@/lib/ai/salesAssets";
import {registerActiveTurnController,unregisterActiveTurnController} from "@/lib/ai/turnControl";

const encoder = new TextEncoder();

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 300;

function sseFrame(event, data = {}) {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function permittedSalesUiDisplay(content="",displayMessage=""){
  if(!displayMessage||displayMessage.length>10000)return "";
  const intake=/^Analyze these before photos and act on the salesperson's explicit request\.\n\nCUSTOMER NEEDS\n([\s\S]*?)\n\nResolve the Customer from the supplied clues,/u.exec(content);
  if(intake&&intake[1].trim()===displayMessage)return displayMessage;
  if(displayMessage.length>500||displayMessage.includes("\n")||displayMessage===content)return "";
  const allowed=[
    /^Ask me the outstanding discovery and verification questions one at a time\./,
    /^Continue to the proposal with every unanswered discovery item/,
    /^Revise the selected .+ package\. Sales objection:/,
    /^I explicitly approve the .+ package key/,
    /^\d+\. Use .+ for this job and continue the pending request\.$/,
    /^Use the Estimator Catalog choice/,
    /^Configure .+ with these exact Catalog selections:/,
    /^Use measurement option \d+/,
    /^Use package .+ from comparison/,
    /^Export this exact inspection-needs table/,
    /^Use these appointment details and prepare the confirmation:/,
    /^Regenerate your previous response\./,
    /^Run the authorized Sales Expert production smoke check:/,
  ];
  return allowed.some((pattern)=>pattern.test(content))?displayMessage:"";
}

async function getConversationId(context) {
  const params = await context?.params;
  return String(params?.conversationId || "").trim();
}

async function postHandler(request, context) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canSendMessage) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const conversationId = await getConversationId(context);
  const conversation = await getAiConversationForUser({ user: session.user, conversationId });
  if (!conversation) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (!["owner","read_write"].includes(conversation.access||"owner")) return NextResponse.json({error:"This chat is read-only."},{status:403});

  const payload = await request.json().catch(() => ({}));
  const content = String(payload?.message || payload?.content || "").trim();
  const requestedVisibleContent=String(payload?.displayMessage||"").trim();
  const modelId = String(payload?.modelId || "").trim() || undefined;
  const editMessageId=String(payload?.editMessageId||"").trim();
  const requestedMode = String(payload?.mode || "");
  const mode = ["sales_expert", "bid"].includes(requestedMode) ? requestedMode : "assistant";
  const bidEntryDisplay=mode==="bid"&&requestedVisibleContent==="Bid"&&content.includes("refresh_todays_bid_shortlist")?"Bid":"";
  const visibleContent=bidEntryDisplay||permittedSalesUiDisplay(content,requestedVisibleContent);
  const requestedImages = Array.isArray(payload?.images) ? payload.images.slice(0, 4) : [];
  const images = requestedImages.filter((value) => /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(String(value)) && String(value).length <= 8_000_000);
  if (!content) return NextResponse.json({ error: "Message is required." }, { status: 400 });
  if (editMessageId&&requestedImages.length) return NextResponse.json({error:"Editing a prior message preserves its original attachments; new photos cannot be added during the edit."},{status:400});
  if (images.length !== requestedImages.length) return NextResponse.json({ error: "One or more photos are invalid, unsupported, or too large. Use JPEG, PNG, or WebP files." }, { status: 400 });
  if(editMessageId){const editable=await getAiMessageForUser({user:session.user,messageId:editMessageId});if(!editable||editable.conversationId!==conversationId||editable.role!=="user")return NextResponse.json({error:"Editable user message not found."},{status:404});}
  let closed = false;
  const turnId=crypto.randomUUID();
  const priorTurn=conversation.state?.activeTurn,priorTurnAt=new Date(priorTurn?.updatedAt||priorTurn?.startedAt||0).getTime();
  const staleAfterMs=Math.max(60000,Number(process.env.AI_ACTIVE_TURN_STALE_MS||180000)||180000);
  const stalePriorTurn=priorTurn&&(!Number.isFinite(priorTurnAt)||Date.now()-priorTurnAt>staleAfterMs||(priorTurn.status==="cancel_requested"&&Date.now()-priorTurnAt>30000));
  if(priorTurn&&["processing","cancel_requested"].includes(priorTurn.status)&&!stalePriorTurn){
    return NextResponse.json({error:"This conversation already has an active AI turn.",code:"AI_TURN_ALREADY_ACTIVE"},{status:409});
  }
  if(stalePriorTurn)await setAiConversationActiveTurn({user:session.user,conversationId,turn:null});
  const promptQuota = await consumeAiPromptQuota({ user: session.user });
  if (!promptQuota.allowed) {
    return NextResponse.json({error:`Daily AI usage reached. Your ${promptQuota.limit}-prompt allowance resets at ${promptQuota.resetAt}.`,code:"AI_PROMPT_LIMIT_REACHED",promptQuota},{status:429});
  }
  const turnController=new AbortController();
  registerActiveTurnController(turnId,turnController);
  const turnSignal=AbortSignal.any([request.signal,turnController.signal]);
  let activeTurn={id:turnId,status:"processing",mode,displayMessage:visibleContent||content,phase:"Starting",startedAt:new Date().toISOString()};
  let activeTurnWrite=Promise.resolve();
  await setAiConversationActiveTurn({user:session.user,conversationId,turn:activeTurn});
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event, data) => {
        if(event==="ai.trace"&&data?.label&&data.label!==activeTurn.phase){
          activeTurn={...activeTurn,phase:String(data.label).slice(0,240),updatedAt:new Date().toISOString()};
          activeTurnWrite=activeTurnWrite.then(()=>setAiConversationActiveTurn({user:session.user,conversationId,turn:activeTurn})).catch(()=>{});
        }
        if (!closed) controller.enqueue(sseFrame(event, data));
      };
      const close = () => {
        closed = true;
        try {
          controller.close();
        } catch {
          // The stream may already be closed by the runtime.
        }
      };
      turnSignal.addEventListener("abort", close, { once: true });

      try {
        emit("ai.open", { conversationId });
        emit("ai.quota", { promptQuota });
        let existingUserMessage=null;
        if(editMessageId){const revision=await reviseAiUserMessageAndPrune({user:session.user,messageId:editMessageId,content});existingUserMessage=revision.message;await deletePrunedAiSalesPhotos(revision.prunedPhotos);emit("ai.branch_pruned",{message:revision.message,prunedMessageCount:revision.prunedMessageCount,prunedProposalCount:revision.prunedProposalCount,preservedExecutedActionCount:revision.preservedExecutedActionCount});}
        const imageAttachments = images.length
          ? await persistAiSalesSourcePhotos({ user: session.user, conversationId, images })
          : [];
        await runAiAgentTurnStream({
          user: session.user,
          conversationId,
          content,
          visibleContent,
          modelId,
          mode,
          images,
          imageAttachments,
          existingUserMessage,
          signal: turnSignal,
          turnId,
          emit,
        });
        emit("ai.done", { conversationId });
      } catch (error) {
        await activeTurnWrite;
        const cancelled=turnSignal.aborted;
        activeTurn={...activeTurn,status:cancelled?"cancelled":"failed",error:cancelled?"Cancelled.":String(error?.message||"USATII AI could not complete this response."),finishedAt:new Date().toISOString()};
        await setAiConversationActiveTurn({user:session.user,conversationId,turn:activeTurn}).catch(()=>{});
        if(cancelled){const cancelledConversation=await getAiConversationForUser({user:session.user,conversationId}).catch(()=>null);if(cancelledConversation?.state?.salesPipeline)await updateAiConversationState({user:session.user,conversationId,state:{...cancelledConversation.state,salesPipeline:{...cancelledConversation.state.salesPipeline,status:"cancelled"}}}).catch(()=>{});const requestedAt=new Date(cancelledConversation?.state?.activeTurn?.cancelRequestedAt||Date.now()).getTime();await recordAiAuditEvent({user:session.user,conversationId,eventType:"sales_pipeline_turn_cancelled",afterPayload:{sales_pipeline_version:cancelledConversation?.state?.salesPipeline?.version||null,cancel_requested:true,cancel_latency_ms:Math.max(0,Date.now()-requestedAt),turn_id:turnId}}).catch(()=>{});}
        emit("ai.error", {
          error: String(error?.message || "USATII AI could not complete this response."),
        });
      } finally {
        await activeTurnWrite;
        const latest=await getAiConversationForUser({user:session.user,conversationId}).catch(()=>null);
        if(latest?.state?.activeTurn?.id===turnId)await setAiConversationActiveTurn({user:session.user,conversationId,turn:null}).catch(()=>{});
        unregisterActiveTurnController(turnId);
        close();
      }
    },
    cancel() {
      closed = true;
      turnController.abort(new DOMException("Browser disconnected.","AbortError"));
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "X-AI-Prompt-Limit": promptQuota.unlimited ? "unlimited" : String(promptQuota.limit),
      "X-AI-Prompt-Remaining": promptQuota.unlimited ? "unlimited" : String(promptQuota.remaining),
    },
  });
}

const aclOriginalPOST = withApiMetrics("ai_messages_stream_post", postHandler);

export const POST = withPageAcl("/api/ai/conversations/[conversationId]/messages/stream", "POST", aclOriginalPOST);
