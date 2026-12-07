import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";

import { setLiveChatStaffTyping } from "@/lib/live-chat";
import { getActiveStaffSession } from "@/lib/staff-session";

const schema = z.object({
  conversationId: z.string().trim().min(1).max(40),
  isTyping: z.boolean(),
});

async function postHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid typing payload." }, { status: 400 });
  try {
    const typingStaff = await setLiveChatStaffTyping({
      conversationId: parsed.data.conversationId,
      staffUserId: session.user.id,
      staffName: session.user.name || session.user.email || "A teammate",
      isTyping: parsed.data.isTyping,
    });
    return NextResponse.json({ ok: true, typingStaff });
  } catch (error) {
    return NextResponse.json({ error: String(error?.message || "Unable to update typing state.") }, { status: error?.code === "CONFLICT" ? 409 : 500 });
  }
}

const aclOriginalPOST = postHandler;

export const POST = withPageAcl("/api/dashboard/live-chat/typing", "POST", aclOriginalPOST);
