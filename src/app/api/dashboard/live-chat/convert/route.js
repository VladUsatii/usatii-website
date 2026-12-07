import { NextResponse } from "next/server";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { convertLiveChatToCustomer } from "@/lib/live-chat-customers";

async function postHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const payload = await request.json().catch(() => null);
  const conversationId = String(payload?.conversationId || "").trim();
  if (!/^\d{1,18}$/.test(conversationId)) {
    return NextResponse.json({ error: "A valid conversation is required." }, { status: 400 });
  }
  try {
    const result = await convertLiveChatToCustomer(conversationId, session.user.id);
    if (!result) return NextResponse.json({ error: "Conversation not found or missing a visitor name or phone number." }, { status: 404 });
    return NextResponse.json({ ok: true, ...result }, { status: result.created ? 201 : 200 });
  } catch {
    return NextResponse.json({ error: "Unable to convert this chat to a customer. Please try again." }, { status: 500 });
  }
}

export const POST = withPageAcl("/api/dashboard/live-chat/convert", "POST", postHandler);
