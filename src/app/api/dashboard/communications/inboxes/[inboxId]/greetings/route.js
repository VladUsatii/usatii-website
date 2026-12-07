import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { activateVoicemailGreeting, createVoicemailGreeting, deleteVoicemailGreetingRecord, getInboxById, listVoicemailGreetings } from "@/lib/communications/store";
import { buildVoicemailGreetingObjectKey, createCommunicationsRecordingUploadUrl, deleteCommunicationsRecordingObject, headCommunicationsRecordingObject } from "@/lib/communications/recordings";

export const runtime = "nodejs";
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("presign"), fileName: z.string().trim().min(1).max(240), contentType: z.string().regex(/^audio\//), sizeBytes: z.number().int().positive().max(25 * 1024 * 1024) }),
  z.object({ action: z.literal("complete"), name: z.string().trim().min(1).max(140), objectKey: z.string().startsWith("audio/greetings/").max(2000), contentType: z.string().regex(/^audio\//), sizeBytes: z.number().int().positive().max(25 * 1024 * 1024), durationSeconds: z.number().min(0).max(3600).optional() }),
  z.object({ action: z.literal("activate"), greetingId: z.string().regex(/^\d+$/) }),
  z.object({ action: z.literal("delete"), greetingId: z.string().regex(/^\d+$/) }),
]);

async function authorize(manage = false) {
  const session = await getActiveStaffSession();
  if (!session) return { response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!(manage ? permissions.canManageInboxSettings : permissions.canRead)) return { response: NextResponse.json({ error: "Forbidden." }, { status: 403 }) };
  return { session };
}

async function aclOriginalGET(_request, { params }) {
  const auth = await authorize(); if (auth.response) return auth.response;
  const { inboxId } = await params;
  if (!await getInboxById(inboxId)) return NextResponse.json({ error: "Inbox not found." }, { status: 404 });
  return NextResponse.json({ ok: true, greetings: await listVoicemailGreetings(inboxId) });
}

async function aclOriginalPOST(request, { params }) {
  const auth = await authorize(true); if (auth.response) return auth.response;
  const { inboxId } = await params;
  if (!await getInboxById(inboxId)) return NextResponse.json({ error: "Inbox not found." }, { status: 404 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid greeting request." }, { status: 400 });
  const data = parsed.data;
  if (data.action === "presign") {
    const objectKey = buildVoicemailGreetingObjectKey({ inboxId, fileName: data.fileName });
    return NextResponse.json({ ok: true, objectKey, uploadUrl: await createCommunicationsRecordingUploadUrl(objectKey, { contentType: data.contentType }), headers: { "Content-Type": data.contentType } });
  }
  if (data.action === "complete") {
    if (!data.objectKey.startsWith(`audio/greetings/${inboxId}/`)) return NextResponse.json({ error: "Greeting does not belong to this inbox." }, { status: 400 });
    const object = await headCommunicationsRecordingObject(data.objectKey).catch(() => null);
    if (!object || Number(object.ContentLength || 0) !== data.sizeBytes) return NextResponse.json({ error: "Uploaded greeting could not be verified." }, { status: 409 });
    const greeting = await createVoicemailGreeting({ inboxId, name: data.name, objectKey: data.objectKey, contentType: data.contentType, durationSeconds: data.durationSeconds, actorUserId: auth.session.user.id });
    return NextResponse.json({ ok: true, greeting, greetings: await listVoicemailGreetings(inboxId) }, { status: 201 });
  }
  if (data.action === "activate") return NextResponse.json({ ok: true, greeting: await activateVoicemailGreeting({ inboxId, greetingId: data.greetingId }), greetings: await listVoicemailGreetings(inboxId) });
  const deleted = await deleteVoicemailGreetingRecord({ inboxId, greetingId: data.greetingId });
  if (!deleted) return NextResponse.json({ error: "Greeting not found." }, { status: 404 });
  await deleteCommunicationsRecordingObject(deleted.objectKey).catch(() => null);
  return NextResponse.json({ ok: true, greetings: await listVoicemailGreetings(inboxId) });
}

export const GET = withPageAcl("/api/dashboard/communications/inboxes/[inboxId]/greetings", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/inboxes/[inboxId]/greetings", "POST", aclOriginalPOST);
