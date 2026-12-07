import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { canAccessCommunicationsInbox, getCommunicationsPermissions } from "@/lib/communications/permissions";
import { createInbox, deleteInbox, listInboxes, updateInbox } from "@/lib/communications/store";

const createInboxSchema = z.object({ name: z.string().trim().min(1).max(140), emoji: z.string().trim().max(6).optional(), phoneNumber: z.string().trim().max(60).optional(), provider: z.string().trim().max(80).optional(), assignedUserIds: z.array(z.string().trim()).optional() });
const deleteInboxSchema = z.object({ inboxId: z.string().trim().min(1) });

const updateInboxSchema = z.object({
  inboxId: z.string().trim().min(1),
  name: z.string().trim().max(140).optional(),
  emoji: z.string().trim().max(6).optional(),
  phoneNumber: z.string().trim().max(60).optional(),
  provider: z.string().trim().max(80).optional(),
  assignedUserIds: z.array(z.string().trim()).optional(),
  callSettings: z.object({
    recordingEnabled: z.boolean().optional(),
    transcriptionEnabled: z.boolean().optional(),
    voicemailEnabled: z.boolean().optional(),
    recordingRetentionDays: z.number().int().min(1).max(3650).optional(),
    deleteTranscriptsWithRecording: z.boolean().optional(),
    callbackSlaMinutes: z.number().int().min(1).max(10080).optional(),
  }).partial().optional(),
});

async function getHandler() {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const inboxes = (await listInboxes()).filter((inbox) => canAccessCommunicationsInbox({ user: session.user, inbox }));
  return NextResponse.json({
    ok: true,
    inboxes,
  });
}

async function patchHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canManageInboxSettings) {
    return NextResponse.json({ error: "Only admins can manage inbox settings." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = updateInboxSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid inbox payload." }, { status: 400 });
  }

  try {
    const inbox = await updateInbox({
      inboxId: parsed.data.inboxId,
      patch: parsed.data,
    });

    return NextResponse.json({
      ok: true,
      inbox,
      inboxes: await listInboxes(),
    });
  } catch (error) {
    if (String(error?.code || "") === "INBOX_NOT_FOUND") {
      return NextResponse.json({ error: "Inbox not found." }, { status: 404 });
    }
    if (String(error?.code || "") === "VOICE_DID_PROTECTED") return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ error: "Unable to update inbox." }, { status: 500 });
  }
}

async function requireManager() {
  const session = await getActiveStaffSession();
  if (!session) return { response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  const capabilities = await getStaffDashboardCapabilities(session.user);
  if (!getCommunicationsPermissions({ user: session.user, capabilities }).canManageInboxSettings) return { response: NextResponse.json({ error: "Only admins can manage inbox settings." }, { status: 403 }) };
  return { session };
}

async function postHandler(request) {
  const auth = await requireManager(); if (auth.response) return auth.response;
  const parsed = createInboxSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid inbox payload." }, { status: 400 });
  try { const inbox = await createInbox(parsed.data); return NextResponse.json({ ok: true, inbox, inboxes: await listInboxes() }, { status: 201 }); }
  catch (error) { if (error?.code === "VOICE_DID_PROTECTED") return NextResponse.json({ error: error.message }, { status: 409 }); return NextResponse.json({ error: "Unable to create inbox." }, { status: 500 }); }
}

async function deleteHandler(request) {
  const auth = await requireManager(); if (auth.response) return auth.response;
  const parsed = deleteInboxSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid inbox payload." }, { status: 400 });
  try { await deleteInbox(parsed.data.inboxId); return NextResponse.json({ ok: true, inboxes: await listInboxes() }); }
  catch (error) {
    if (error?.code === "INBOX_NOT_FOUND") return NextResponse.json({ error: error.message }, { status: 404 });
    if (["DEFAULT_INBOX", "INBOX_IN_USE"].includes(error?.code)) return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ error: "Unable to delete inbox." }, { status: 500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_communications_inboxes_get", getHandler);
const aclOriginalPATCH = withApiMetrics("dashboard_communications_inboxes_patch", patchHandler);
const aclOriginalPOST = withApiMetrics("dashboard_communications_inboxes_post", postHandler);
const aclOriginalDELETE = withApiMetrics("dashboard_communications_inboxes_delete", deleteHandler);

export const GET = withPageAcl("/api/dashboard/communications/inboxes", "GET", aclOriginalGET);

export const PATCH = withPageAcl("/api/dashboard/communications/inboxes", "PATCH", aclOriginalPATCH);

export const POST = withPageAcl("/api/dashboard/communications/inboxes", "POST", aclOriginalPOST);

export const DELETE = withPageAcl("/api/dashboard/communications/inboxes", "DELETE", aclOriginalDELETE);
