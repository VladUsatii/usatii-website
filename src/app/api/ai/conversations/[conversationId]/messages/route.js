import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { runAiAgentTurnStream } from "@/lib/ai/agentLoop";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import { getDefaultModelId,getSalesExpertModelId } from "@/lib/ai/modelRegistry";
import { getAiConversationForUser,listAiMessages } from "@/lib/ai/store";

async function getConversationId(context) {
  const params = await context?.params;
  return String(params?.conversationId || "").trim();
}

async function getHandler(_request, context) {
  const { session, permissions } = await getAiRouteContext(_request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReadHistory) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const conversation=await getAiConversationForUser({user:session.user,conversationId:await getConversationId(context)});
  if(!conversation)return NextResponse.json({error:"Not found."},{status:404});
  if(!["owner","read","read_write"].includes(conversation.access||"owner"))return NextResponse.json({error:"This share does not include transcript access."},{status:403});

  const messages = await listAiMessages({
    user: session.user,
    conversationId: await getConversationId(context),
  });
  return NextResponse.json({ ok: true, messages });
}

const aclOriginalGET = withApiMetrics("ai_messages_get", getHandler);

async function postHandler(request, context) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canSendMessage) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const payload = await request.json().catch(() => ({}));
  const content = String(payload?.message || payload?.content || "").trim();
  const requestedMode=String(payload?.mode||"");
  const mode=["sales_expert","bid"].includes(requestedMode)?requestedMode:"assistant";
  if (!content) return NextResponse.json({ error: "Message is required." }, { status: 400 });
  const conversation=await getAiConversationForUser({user:session.user,conversationId:await getConversationId(context)});
  if(!conversation)return NextResponse.json({error:"Not found."},{status:404});
  if(!["owner","read_write"].includes(conversation.access||"owner"))return NextResponse.json({error:"This chat is read-only."},{status:403});

  const message = await runAiAgentTurnStream({
    user: session.user,
    conversationId: await getConversationId(context),
    content,
    modelId: String(payload?.modelId || "").trim() || (mode==="sales_expert"?getSalesExpertModelId():getDefaultModelId()),
    mode,
    signal: request.signal,
  });
  return NextResponse.json({ ok: true, message });
}

const aclOriginalPOST = withApiMetrics("ai_messages_post", postHandler);

export const GET = withPageAcl("/api/ai/conversations/[conversationId]/messages", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/ai/conversations/[conversationId]/messages", "POST", aclOriginalPOST);
