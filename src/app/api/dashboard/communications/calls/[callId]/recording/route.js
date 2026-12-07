import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { canAccessCommunicationsInbox, getCommunicationsPermissions } from "@/lib/communications/permissions";
import { inferRecordingStatus } from "@/lib/communications/call-state";
import { getCallById, getInboxById, canUserAccessCommunicationThread, markCallRecordingDeleted, updateCallById } from "@/lib/communications/store";
import {
  CommunicationsRecordingConfigError,
  createCommunicationsRecordingPlaybackUrl,
  deleteCommunicationsRecordingObject,
  isAbsoluteRecordingUrl,
  normalizeRecordingObjectKey,
} from "@/lib/communications/recordings";

export const runtime = "nodejs";

async function getHandler(request, { params }) {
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
  const callId = String(resolvedParams?.callId || "").trim();
  if (!callId) {
    return NextResponse.json({ error: "Call id is required." }, { status: 400 });
  }

  let call = await getCallById(callId);
  if (!call) {
    return NextResponse.json({ error: "Call not found." }, { status: 404 });
  }

  const inbox=await getInboxById(call.inboxId);
  if(!canAccessCommunicationsInbox({user:session.user,inbox}) || (!permissions.canManageInboxSettings && !await canUserAccessCommunicationThread({threadId:call.threadId,userId:session.user.id})))return NextResponse.json({error:"Call access required."},{status:403});
  if(call.externalCallId?.startsWith('quo:')) {
    try { const {syncQuoRecording}=await import('@/lib/communications/quo-sync'); await syncQuoRecording(call.externalCallId.slice(4)); call=await getCallById(callId); }
    catch { return NextResponse.json({error:"Could not load this recording."},{status:502}); }
  }
  const recordingStatus = inferRecordingStatus(call);
  if (!call.recordingUrl) {
    if (recordingStatus === "processing") {
      return NextResponse.json({ error: "Recording is still processing." }, { status: 409 });
    }
    if (recordingStatus === "failed") {
      return NextResponse.json({ error: "Recording upload failed." }, { status: 410 });
    }
    return NextResponse.json({ error: "No recording is available for this call." }, { status: 404 });
  }

  if (isAbsoluteRecordingUrl(call.recordingUrl)) {
    return NextResponse.redirect(call.recordingUrl, 307);
  }

  const objectKey = normalizeRecordingObjectKey(call.recordingUrl);
  if (!objectKey) {
    return NextResponse.json({ error: "Invalid recording reference." }, { status: 400 });
  }

  try {
    const playbackUrl = await createCommunicationsRecordingPlaybackUrl(objectKey);
    return NextResponse.redirect(playbackUrl, 307);
  } catch (error) {
    if (error instanceof CommunicationsRecordingConfigError) {
      return NextResponse.json({ error: "Recording storage is not configured." }, { status: 500 });
    }
    return NextResponse.json({ error: "Unable to load recording." }, { status: 500 });
  }
}

async function deleteHandler(_request, { params }) {
  const session = await getActiveStaffSession();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) });
  if (!permissions.canManageInboxSettings) return NextResponse.json({ error: "Only admins can delete recordings." }, { status: 403 });
  const { callId } = await params;
  const call = await getCallById(callId);
  if (!call) return NextResponse.json({ error: "Call not found." }, { status: 404 });
  const objectKey = normalizeRecordingObjectKey(call.recordingUrl);
  if (objectKey) await deleteCommunicationsRecordingObject(objectKey).catch(() => null);
  let updated = await markCallRecordingDeleted(call.id);
  const inbox = await getInboxById(call.inboxId);
  if (inbox?.callSettings?.deleteTranscriptsWithRecording) updated = await updateCallById({ callId: call.id, patch: { transcriptText: "", transcriptSegments: [] }, actorUserId: session.user.id });
  return NextResponse.json({ ok: true, call: updated });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_call_recording_get", getHandler);
const aclOriginalDELETE = withApiMetrics("dashboard_communications_call_recording_delete", deleteHandler);

export const GET = withPageAcl("/api/dashboard/communications/calls/[callId]/recording", "GET", aclOriginalGET);

export const DELETE = withPageAcl("/api/dashboard/communications/calls/[callId]/recording", "DELETE", aclOriginalDELETE);
