import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { createCall, getThreadDetail, listCalls } from "@/lib/communications/store";

const createCallSchema = z.object({
  contactId: z.string().trim().min(1),
  threadId: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
  inboxId: z.preprocess((value) => value === "" ? undefined : value, z.string().trim().min(1).optional()),
  direction: z.enum(["inbound", "outbound"]).optional().default("outbound"),
  status: z.enum(["ringing", "answered", "missed", "ended", "failed", "logged"]).optional().default("logged"),
  startedAt: z.string().trim().optional(),
  endedAt: z.string().trim().optional(),
  durationSeconds: z.coerce.number().min(0).max(172800).optional().default(0),
  notes: z.string().trim().max(20000).optional().default(""),
  transcriptText: z.string().trim().max(40000).optional().default(""),
  summaryText: z.string().trim().max(14000).optional().default(""),
  nextSteps: z.array(z.string().trim().max(300)).optional().default([]),
  recordingUrl: z.string().trim().max(2000).optional().default(""),
  externalCallId: z.string().trim().max(300).optional().default(""),
  fromNumber: z.string().trim().max(60).optional().default(""),
  toNumber: z.string().trim().max(60).optional().default(""),
});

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
  const limit = Number(searchParams.get("limit") || 120);
  const cursor = Number(searchParams.get("cursor") || 0);

  const snapshot = await listCalls({ limit, cursor });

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

  const parsed = createCallSchema.safeParse(payload);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path?.[0] || "");
    const messages = {
      contactId: "Select a contact before logging a call.",
      durationSeconds: "Enter a call duration between 0 and 172800 seconds.",
      startedAt: "Enter a valid call start time.",
      endedAt: "Enter a valid call end time.",
    };
    return NextResponse.json({ error: messages[field] || "Check the call details and try again." }, { status: 400 });
  }

  try {
    const result = await createCall({
      ...parsed.data,
      initiatedByUserId: session.user.id,
      generateSummary: true,
    });

    const detail = await getThreadDetail(result.thread.id, {
      markReadForStaff: false,
    });

    return NextResponse.json({
      ok: true,
      call: result.call,
      thread: result.thread,
      detail,
    });
  } catch (error) {
    if (String(error?.code || "") === "CALL_INVALID_PAYLOAD") {
      return NextResponse.json({ error: "Invalid call payload." }, { status: 400 });
    }
    return NextResponse.json({ error: "Unable to create call log." }, { status: 500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_communications_calls_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_communications_calls_post", postHandler);

export const GET = withPageAcl("/api/dashboard/communications/calls", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/calls", "POST", aclOriginalPOST);
