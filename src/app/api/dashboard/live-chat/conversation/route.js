import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";

import { updateConversationStatus } from "@/lib/live-chat";
import { getActiveStaffSession } from "@/lib/staff-session";

const statusSchema = z.object({
  conversationId: z.string().trim().min(1).max(40),
  status: z.enum(["open", "closed"]),
});

async function patchHandler(request) {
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

  const parsed = statusSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid status payload." }, { status: 400 });
  }

  const conversation = await updateConversationStatus({
    conversationId: parsed.data.conversationId,
    status: parsed.data.status,
  });

  if (!conversation) {
    return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, conversation });
}

const aclOriginalPATCH = patchHandler;

export const PATCH = withPageAcl("/api/dashboard/live-chat/conversation", "PATCH", aclOriginalPATCH);
