import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import { updateAiConversation } from "@/lib/ai/store";

async function postHandler(_request, context) {
  const { session, permissions } = await getAiRouteContext(_request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReadHistory) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  const params = await context?.params;
  const conversation = await updateAiConversation({
    user: session.user,
    conversationId: params?.conversationId,
    patch: { starred: false },
  });
  if (!conversation) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ ok: true, conversation });
}

const aclOriginalPOST = withApiMetrics("ai_conversation_unstar_post", postHandler);

export const POST = withPageAcl("/api/ai/conversations/[conversationId]/unstar", "POST", aclOriginalPOST);
