import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import { createAiFeedback, getAiMessageForUser } from "@/lib/ai/store";

const FEEDBACK_TYPES = new Set(["thumbs_up", "thumbs_down"]);

async function postHandler(request, context) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canGiveFeedback) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const params = await context?.params;
  const message = await getAiMessageForUser({ user: session.user, messageId: params?.messageId });
  if (!message) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const payload = await request.json().catch(() => ({}));
  const feedbackType = String(payload?.type || payload?.feedbackType || "").trim();
  if (!FEEDBACK_TYPES.has(feedbackType)) {
    return NextResponse.json({ error: "Invalid feedback type." }, { status: 400 });
  }

  const feedback = await createAiFeedback({
    user: session.user,
    messageId: message.id,
    conversationId: message.conversationId,
    feedbackType,
  });
  return NextResponse.json({ ok: true, feedback });
}

const aclOriginalPOST = withApiMetrics("ai_message_feedback_post", postHandler);

export const POST = withPageAcl("/api/ai/messages/[messageId]/feedback", "POST", aclOriginalPOST);
