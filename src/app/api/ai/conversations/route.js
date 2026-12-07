import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import { createAiConversation, listAiConversations } from "@/lib/ai/store";

async function getHandler(request) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReadHistory) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const includeArchived = request.nextUrl.searchParams.get("includeArchived") === "true";
  const conversations = await listAiConversations({
    user: session.user,
    includeArchived,
    query: request.nextUrl.searchParams.get("q")||"",
    limit: request.nextUrl.searchParams.has("q") ? 8 : request.nextUrl.searchParams.get("fullHistory") === "true" ? null : undefined,
  });
  return NextResponse.json({ ok: true, conversations: request.nextUrl.searchParams.has("q")?conversations.map(({id,title})=>({id,title})):conversations });
}

async function postHandler(request) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canSendMessage) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const payload = await request.json().catch(() => ({}));
  const conversation = await createAiConversation({
    user: session.user,
    title: String(payload?.title || "New chat").slice(0, 160),
  });
  return NextResponse.json({ ok: true, conversation });
}

const aclOriginalGET = withApiMetrics("ai_conversations_get", getHandler);
const aclOriginalPOST = withApiMetrics("ai_conversations_post", postHandler);

export const GET = withPageAcl("/api/ai/conversations", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/ai/conversations", "POST", aclOriginalPOST);
