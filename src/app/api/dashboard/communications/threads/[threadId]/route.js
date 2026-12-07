import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { canAccessCommunicationsInbox, getCommunicationsPermissions } from "@/lib/communications/permissions";
import { canUserAccessCommunicationThread, getContactById, getInboxById, getThreadById, getThreadDetail, markCommunicationThreadMemberViewed, markThreadRead, replaceCommunicationThreadMembers, updateThreadAssignment, updateThreadStatus } from "@/lib/communications/store";

const patchThreadSchema = z
  .object({
    status: z.enum(["open", "closed", "archived"]).optional(),
    markRead: z.boolean().optional(),
    assignedToUserId: z.string().regex(/^\d+$/).nullable().optional(),
    assignedTeamKey: z.string().trim().max(80).nullable().optional(),
    members: z.array(z.object({userId:z.string().regex(/^\d+$/),canRead:z.boolean().optional(),canWrite:z.boolean().optional()})).max(100).optional(),
  })
  .strict();

async function getHandler(_request, { params }) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const resolvedParams = await params;
  const threadId = String(resolvedParams?.threadId || "").trim();
  if (!threadId) {
    return NextResponse.json({ error: "Thread id is required." }, { status: 400 });
  }
  const thread = await getThreadById(threadId);
  const inbox = thread?.inboxId ? await getInboxById(thread.inboxId) : null;
  if (!canAccessCommunicationsInbox({ user: session.user, inbox })) return NextResponse.json({ error: "Inbox access required." }, { status: 403 });
  if(!permissions.canManageInboxSettings&&!await canUserAccessCommunicationThread({threadId,userId:session.user.id}))return NextResponse.json({error:"Conversation access required."},{status:403});
  await markCommunicationThreadMemberViewed({threadId,userId:session.user.id});

  const detail = await getThreadDetail(threadId, {
    markReadForStaff: true,
  });

  if (!detail) {
    return NextResponse.json({ error: "Thread not found." }, { status: 404 });
  }

  return NextResponse.json({
    ok: true,
    ...detail,
  });
}

async function patchHandler(request, { params }) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = patchThreadSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid thread payload." }, { status: 400 });
  }

  const resolvedParams = await params;
  const threadId = String(resolvedParams?.threadId || "").trim();
  if (!threadId) {
    return NextResponse.json({ error: "Thread id is required." }, { status: 400 });
  }
  const sourceThread = await getThreadById(threadId);
  const sourceInbox = sourceThread?.inboxId ? await getInboxById(sourceThread.inboxId) : null;
  if (!canAccessCommunicationsInbox({ user: session.user, inbox: sourceInbox })) return NextResponse.json({ error: "Inbox access required." }, { status: 403 });
  if(!permissions.canManageInboxSettings&&!await canUserAccessCommunicationThread({threadId,userId:session.user.id,write:true}))return NextResponse.json({error:"Conversation write access required."},{status:403});

  let updatedThread = null;

  try {
    if (parsed.data.markRead) {
      updatedThread = await markThreadRead(threadId);
    }

    if (parsed.data.status) {
      if (!permissions.canWrite) {
        return NextResponse.json({ error: "Write access required." }, { status: 403 });
      }
      updatedThread = await updateThreadStatus({
        threadId,
        status: parsed.data.status,
        actorUserId: session.user.id,
      });
    }
    if (Object.hasOwn(parsed.data, "assignedToUserId") || Object.hasOwn(parsed.data, "assignedTeamKey")) {
      if (!permissions.canWrite) return NextResponse.json({ error: "Write access required." }, { status: 403 });
      updatedThread = await updateThreadAssignment({ threadId, assignedToUserId: parsed.data.assignedToUserId, assignedTeamKey: parsed.data.assignedTeamKey });
    }
    if(parsed.data.members){
      if(!permissions.canWrite)return NextResponse.json({error:"Write access required."},{status:403});
      await replaceCommunicationThreadMembers({threadId,members:parsed.data.members,actorUserId:session.user.id});
    }
  } catch (error) {
    if (String(error?.code || "") === "THREAD_NOT_FOUND") {
      return NextResponse.json({ error: "Thread not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to update thread." }, { status: 500 });
  }

  try {
    const detail = await getThreadDetail(threadId, {
      markReadForStaff: false,
      includeContactTimeline: false,
    });

    if (detail) {
      return NextResponse.json({
        ok: true,
        ...detail,
      });
    }
  } catch {
    // The write already succeeded. Fall back to a lightweight response below.
  }

  const fallbackThread = (await getThreadById(threadId).catch(() => null)) || updatedThread;
  if (!fallbackThread) {
    return NextResponse.json({ error: "Thread not found." }, { status: 404 });
  }

  const fallbackContact = fallbackThread.contactId
    ? await getContactById(fallbackThread.contactId).catch(() => null)
    : null;

  return NextResponse.json({
    ok: true,
    thread: fallbackThread,
    contact: fallbackContact || fallbackThread.contact || null,
    messages: [],
    calls: [],
    notes: [],
    activity: [],
    contactTimeline: [],
    detailStale: true,
  });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_thread_get", getHandler);
const aclOriginalPATCH = withApiMetrics("dashboard_communications_thread_patch", patchHandler);

export const GET = withPageAcl("/api/dashboard/communications/threads/[threadId]", "GET", aclOriginalGET);

export const PATCH = withPageAcl("/api/dashboard/communications/threads/[threadId]", "PATCH", aclOriginalPATCH);
