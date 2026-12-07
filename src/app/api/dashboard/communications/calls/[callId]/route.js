import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { canAccessCommunicationsInbox, getCommunicationsPermissions } from "@/lib/communications/permissions";
import { getCallById, getInboxById, canUserAccessCommunicationThread, updateCallById } from "@/lib/communications/store";

export const maxDuration = 120;
const updateCallSchema = z
  .object({
    transcriptText: z.string().trim().max(40000).optional(),
    summaryText: z.string().trim().max(14000).optional(),
    notes: z.string().trim().max(20000).optional(),
    nextSteps: z.array(z.string().trim().max(300)).optional(),
    regenerateSummary: z.boolean().optional(),
    transcriptSegments: z.array(z.object({
      id: z.string().trim().max(80).optional(),
      speakerId: z.string().trim().max(80),
      speakerName: z.string().trim().max(120),
      startSeconds: z.number().min(0),
      endSeconds: z.number().min(0),
      text: z.string().trim().max(4000),
    })).max(4000).optional(),
    intelligence: z.object({
      sentiment: z.string().trim().max(40).optional(),
      outcome: z.string().trim().max(120).optional(),
      objections: z.array(z.string().trim().max(240)).max(20).optional(),
      topics: z.array(z.string().trim().max(120)).max(30).optional(),
      coachingMarkers: z.array(z.object({ label: z.string().trim().max(120), startSeconds: z.number().min(0).optional(), note: z.string().trim().max(500).optional() })).max(30).optional(),
    }).partial().optional(),
    tags: z.array(z.string().trim().max(80)).max(30).optional(),
    assignedToUserId: z.string().regex(/^\d+$/).nullable().optional(),
    assignedTeamKey: z.string().trim().max(80).optional(),
    callbackStatus: z.enum(["none", "needed", "scheduled", "resolved"]).optional(),
    callbackDueAt: z.string().datetime().nullable().optional(),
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
  const callId = String(resolvedParams?.callId || "").trim();
  if (!callId) {
    return NextResponse.json({ error: "Call id is required." }, { status: 400 });
  }

  const call = await getCallById(callId);
  if (!call) {
    return NextResponse.json({ error: "Call not found." }, { status: 404 });
  }

  const inbox=await getInboxById(call.inboxId);
  if(!canAccessCommunicationsInbox({user:session.user,inbox}) || (!permissions.canManageInboxSettings && !await canUserAccessCommunicationThread({threadId:call.threadId,userId:session.user.id})))return NextResponse.json({error:"Call access required."},{status:403});
  return NextResponse.json({
    ok: true,
    call,
  });
}

async function patchHandler(request, { params }) {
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

  const parsed = updateCallSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid call payload." }, { status: 400 });
  }

  const resolvedParams = await params;
  const callId = String(resolvedParams?.callId || "").trim();
  if (!callId) {
    return NextResponse.json({ error: "Call id is required." }, { status: 400 });
  }

  try {
    const source=await getCallById(callId);
    if(!source)return NextResponse.json({error:"Call not found."},{status:404});
    const inbox=await getInboxById(source.inboxId);
    if(!canAccessCommunicationsInbox({user:session.user,inbox}) || (!permissions.canManageInboxSettings && !await canUserAccessCommunicationThread({threadId:source.threadId,userId:session.user.id,write:true})))return NextResponse.json({error:"Call access required."},{status:403});
    if(parsed.data.regenerateSummary && source.externalCallId?.startsWith('quo:')) {
      const {summarizeQuoCallOnDemand}=await import('@/lib/communications/quo-sync');
      return NextResponse.json({ok:true,call:await summarizeQuoCallOnDemand(source)});
    }
    const call = await updateCallById({
      callId,
      patch: parsed.data,
      actorUserId: session.user.id,
    });

    return NextResponse.json({
      ok: true,
      call,
    });
  } catch (error) {
    if (String(error?.code || "") === "CALL_NOT_FOUND") {
      return NextResponse.json({ error: "Call not found." }, { status: 404 });
    }
    return NextResponse.json({ error: error.status===409?error.message:"Unable to update call." }, { status: error.status===409?409:500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_communications_call_get", getHandler);
const aclOriginalPATCH = withApiMetrics("dashboard_communications_call_patch", patchHandler);

export const GET = withPageAcl("/api/dashboard/communications/calls/[callId]", "GET", aclOriginalGET);

export const PATCH = withPageAcl("/api/dashboard/communications/calls/[callId]", "PATCH", aclOriginalPATCH);
