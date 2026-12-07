import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { createCallComment, createFollowUpTask, getCallById, listCallComments, listFollowUpTasks, updateFollowUpTask } from "@/lib/communications/store";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("comment"), body: z.string().trim().min(1).max(4000), mentionedUserIds: z.array(z.string().regex(/^\d+$/)).max(30).optional() }),
  z.object({ action: z.literal("create_task"), title: z.string().trim().min(1).max(240), ownerUserId: z.string().regex(/^\d+$/).nullable().optional(), dueAt: z.string().datetime().nullable().optional() }),
  z.object({ action: z.literal("update_task"), taskId: z.string().regex(/^\d+$/), status: z.enum(["open", "completed", "cancelled"]).optional(), ownerUserId: z.string().regex(/^\d+$/).nullable().optional(), dueAt: z.string().datetime().nullable().optional() }),
]);

async function authorize(write = false) {
  const session = await getActiveStaffSession();
  if (!session) return { response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) });
  if (!(write ? permissions.canWrite : permissions.canRead)) return { response: NextResponse.json({ error: "Forbidden." }, { status: 403 }) };
  return { session };
}

async function aclOriginalGET(_request, { params }) {
  const auth = await authorize(); if (auth.response) return auth.response;
  const { callId } = await params;
  const call = await getCallById(callId);
  if (!call) return NextResponse.json({ error: "Call not found." }, { status: 404 });
  return NextResponse.json({ ok: true, comments: await listCallComments(callId), tasks: await listFollowUpTasks({ callId }) });
}

async function aclOriginalPOST(request, { params }) {
  const auth = await authorize(true); if (auth.response) return auth.response;
  const { callId } = await params;
  const call = await getCallById(callId);
  if (!call) return NextResponse.json({ error: "Call not found." }, { status: 404 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid workflow request." }, { status: 400 });
  if (parsed.data.action === "comment") await createCallComment({ callId, threadId: call.threadId, body: parsed.data.body, mentionedUserIds: parsed.data.mentionedUserIds || [], authorUserId: auth.session.user.id });
  if (parsed.data.action === "create_task") await createFollowUpTask({ threadId: call.threadId, callId, title: parsed.data.title, ownerUserId: parsed.data.ownerUserId, dueAt: parsed.data.dueAt, actorUserId: auth.session.user.id });
  if (parsed.data.action === "update_task") await updateFollowUpTask({ ...parsed.data, actorUserId: auth.session.user.id });
  return NextResponse.json({ ok: true, comments: await listCallComments(callId), tasks: await listFollowUpTasks({ callId }) });
}

export const GET = withPageAcl("/api/dashboard/communications/calls/[callId]/workflow", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/calls/[callId]/workflow", "POST", aclOriginalPOST);
