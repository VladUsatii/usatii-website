import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { createAiFeedback, getAiMessageForUser } from "@/lib/ai/store";
import { getAiRouteContext } from "@/lib/ai/routeContext";

async function postHandler(request, context) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canSendMessage) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const params = await context?.params;
  const message = await getAiMessageForUser({ user: session.user, messageId: params?.messageId });
  if (!message) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const payload = await request.json().catch(() => ({}));
  await createAiFeedback({
    user: session.user,
    messageId: message.id,
    conversationId: message.conversationId,
    feedbackType: "regenerate_feedback",
    feedbackText: String(payload?.feedback || "").slice(0, 2000),
  });

  return NextResponse.json({
    ok: true,
    conversationId: message.conversationId,
    prompt: [
      "Regenerate your previous response.",
      payload?.feedback ? `User feedback: ${String(payload.feedback).slice(0, 2000)}` : "",
    ].filter(Boolean).join("\n"),
  });
}

const aclOriginalPOST = withApiMetrics("ai_message_regenerate_post", postHandler);

export const POST = withPageAcl("/api/ai/messages/[messageId]/regenerate", "POST", aclOriginalPOST);
