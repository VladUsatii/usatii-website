import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import {
  archiveAiConversation,
  getAiConversationForUser,
  listAiActionProposals,
  listAiMessages,
  restoreAiConversation,
  updateAiConversation,
} from "@/lib/ai/store";

async function getConversationId(context) {
  const params = await context?.params;
  return String(params?.conversationId || "").trim();
}

async function getHandler(_request, context) {
  const { session, permissions } = await getAiRouteContext(_request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReadHistory) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const conversationId = await getConversationId(context);
  const conversation = await getAiConversationForUser({ user: session.user, conversationId });
  if (!conversation) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const [messages, actionProposals] = await Promise.all([
    listAiMessages({ user: session.user, conversationId, limit: _request.nextUrl.searchParams.get("fullHistory") === "true" ? null : undefined }),
    listAiActionProposals({ user: session.user, conversationId }),
  ]);
  return NextResponse.json({ ok: true, conversation, messages, actionProposals });
}

async function patchHandler(request, context) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReadHistory) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const payload = await request.json().catch(() => ({}));
  if (payload.archived === false) {
    const conversation = await restoreAiConversation({ user: session.user, conversationId: await getConversationId(context) });
    if (!conversation) return NextResponse.json({ error: "Archived chat not found." }, { status: 404 });
    return NextResponse.json({ ok: true, conversation });
  }
  const existing=await getAiConversationForUser({user:session.user,conversationId:await getConversationId(context)});
  if(!existing||!["owner","read_write"].includes(existing.access||"owner"))return NextResponse.json({error:"This chat is read-only."},{status:403});
  const conversation = await updateAiConversation({
    user: session.user,
    conversationId: await getConversationId(context),
    patch: {
      title: payload.title,
      starred: payload.starred,
    },
  });
  if (!conversation) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ ok: true, conversation });
}

async function deleteHandler(_request, context) {
  const { session, permissions } = await getAiRouteContext(_request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReadHistory) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const archived = await archiveAiConversation({
    user: session.user,
    conversationId: await getConversationId(context),
  });
  if (!archived) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}

const aclOriginalGET = withApiMetrics("ai_conversation_get", getHandler);
const aclOriginalPATCH = withApiMetrics("ai_conversation_patch", patchHandler);
const aclOriginalDELETE = withApiMetrics("ai_conversation_delete", deleteHandler);

export const GET = withPageAcl("/api/ai/conversations/[conversationId]", "GET", aclOriginalGET);

export const PATCH = withPageAcl("/api/ai/conversations/[conversationId]", "PATCH", aclOriginalPATCH);

export const DELETE = withPageAcl("/api/ai/conversations/[conversationId]", "DELETE", aclOriginalDELETE);
