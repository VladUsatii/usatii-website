import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";

import { appendStaffMessage, getConversationById, listConversationMessages, setLiveChatStaffTyping } from "@/lib/live-chat";
import { normalizeChatMessage } from "@/lib/live-chat-shared";
import { getActiveStaffSession } from "@/lib/staff-session";

const messageSchema = z.object({
  conversationId: z.string().trim().min(1).max(40),
  message: z.string().trim().min(1).max(2000),
});

async function postHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = messageSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid message payload." }, { status: 400 });
  }

  const normalizedMessage = normalizeChatMessage(parsed.data.message);
  if (!normalizedMessage) {
    return NextResponse.json({ error: "Message is required." }, { status: 400 });
  }

  const conversation = await getConversationById(parsed.data.conversationId);
  if (!conversation) {
    return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
  }

  if (conversation.status !== "open") {
    return NextResponse.json({ error: "This conversation is closed. Reopen it to reply." }, { status: 409 });
  }

  let result;
  try {
    result = await appendStaffMessage({ conversationId: conversation.id, staffUserId: session.user?.id, message: normalizedMessage });
    await setLiveChatStaffTyping({ conversationId: conversation.id, staffUserId: session.user?.id, staffName: session.user?.name, isTyping: false });
  } catch (error) {
    return NextResponse.json({ error: String(error?.message || "Unable to send this reply.") }, { status: 500 });
  }

  const messages = await listConversationMessages(conversation.id, { limit: 180 });

  return NextResponse.json({
    ok: true,
    conversation: result.conversation,
    messages,
  });
}

const aclOriginalPOST = postHandler;

export const POST = withPageAcl("/api/dashboard/live-chat/message", "POST", aclOriginalPOST);
