import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { canAccessCommunicationsInbox, getCommunicationsPermissions } from "@/lib/communications/permissions";
import { createContact, ensureThreadForContact, getInboxById, listThreads } from "@/lib/communications/store";

const createThreadSchema = z.object({
  contactId: z.string().trim().min(1).optional(),
  inboxId: z.string().trim().min(1).optional(),
  assignedToUserId: z.string().trim().min(1).optional(),
  recipientName: z.string().trim().min(1).max(180).optional(),
  recipientPhone: z.string().trim().min(7).max(60).optional(),
}).refine((value) => Boolean(value.contactId || value.recipientPhone), { message: "Choose a contact or enter a phone number." });

async function getHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const searchParams = request.nextUrl.searchParams;
  const requestedInboxId = searchParams.get("inboxId") || "";
  if (requestedInboxId) {
    const inbox = await getInboxById(requestedInboxId);
    if (!canAccessCommunicationsInbox({ user: session.user, inbox })) return NextResponse.json({ error: "Inbox access required." }, { status: 403 });
  }

  const snapshot = await listThreads({
    tab: searchParams.get("tab") || "chats",
    status: searchParams.get("status") || "open",
    unread: searchParams.get("unread"),
    unresponded: searchParams.get("unresponded"),
    missed: searchParams.get("missed"),
    voicemail: searchParams.get("voicemail"),
    direction: searchParams.get("direction") || "",
    handledByTeam: searchParams.get("handledByTeam") || "",
    assignedTo: searchParams.get("assignedTo") || "",
    inboxId: requestedInboxId,
    channel: searchParams.get("channel") || "",
    dateRange: searchParams.get("dateRange") || "",
    search: searchParams.get("search") || "",
    cursor: searchParams.get("cursor") || "0",
    limit: Number(searchParams.get("limit") || 40),
    aclUserId: permissions.canManageInboxSettings ? "" : session.user.id,
  });

  return NextResponse.json({
    ok: true,
    items: snapshot.items,
    nextCursor: snapshot.nextCursor,
  });
}

async function postHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canWrite) {
    return NextResponse.json({ error: "Write access required." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = createThreadSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid thread payload." }, { status: 400 });
  }

  if (parsed.data.inboxId) {
    const inbox = await getInboxById(parsed.data.inboxId);
    if (!canAccessCommunicationsInbox({ user: session.user, inbox })) return NextResponse.json({ error: "Inbox access required." }, { status: 403 });
    if (String(inbox?.provider || "").toLowerCase() === "asterisk") return NextResponse.json({ error: "The selected inbox is configured for calls, not text messages." }, { status: 400 });
  }

  try {
    const contact = parsed.data.contactId ? null : await createContact({
      name: parsed.data.recipientName || parsed.data.recipientPhone,
      phone: parsed.data.recipientPhone,
      creatorUserId: session.user.id,
      source: "outbound_sms",
    });
    const thread = await ensureThreadForContact({
      contactId: parsed.data.contactId || contact.id,
      inboxId: parsed.data.inboxId || null,
      assignedToUserId: parsed.data.assignedToUserId || null,
    });

    return NextResponse.json({
      ok: true,
      thread,
    });
  } catch {
    return NextResponse.json({ error: "Unable to create/open thread." }, { status: 500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_communications_threads_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_communications_threads_post", postHandler);

export const GET = withPageAcl("/api/dashboard/communications/threads", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/threads", "POST", aclOriginalPOST);
