import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getLiveChatCustomerId } from '@/lib/live-chat-customers';
import { NextResponse } from "next/server";


import { getLiveChatInboxSnapshot } from "@/lib/live-chat";
import { getActiveStaffSession } from "@/lib/staff-session";

async function getHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const selectedConversationId = String(request?.nextUrl?.searchParams?.get("conversationId") || "").trim();
  const afterMessageId = String(request?.nextUrl?.searchParams?.get("afterMessageId") || "").trim();
  const snapshot = await getLiveChatInboxSnapshot({
    selectedConversationId: selectedConversationId || undefined,
    afterMessageId: afterMessageId || undefined,
  });

  return NextResponse.json({
    ok: true,
    selectedConversationId: snapshot.selectedConversationId,
    selectedConversation: snapshot.selectedConversation ? {
      ...snapshot.selectedConversation,
      customerId: await getLiveChatCustomerId(snapshot.selectedConversation.id),

    } : null,
    conversations: snapshot.conversations,
    messages: snapshot.messages,
    typingStaff: snapshot.typingStaff,
    currentStaffUserId: String(session.user?.id || ""),
  });
}

const aclOriginalGET = getHandler;

export const GET = withPageAcl("/api/dashboard/live-chat", "GET", aclOriginalGET);
