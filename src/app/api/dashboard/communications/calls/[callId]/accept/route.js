import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { acceptCall } from "@/lib/communications/callOrchestrator";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";

const controlSchema = z.object({
  ringAttemptId: z.string().trim().min(1).optional(),
  surface: z.enum(["web_active", "browser_softphone", "web"]).optional().default("web_active"),
  callVersion: z.coerce.number().int().min(0).optional(),
});

async function postHandler(request, { params }) {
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

  const parsed = controlSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid accept payload." }, { status: 400 });
  }

  const resolvedParams = await params;
  const callId = String(resolvedParams?.callId || "").trim();
  try {
    const snapshot = await acceptCall({
      user: session.user,
      callSessionId: callId,
      ringAttemptId: parsed.data.ringAttemptId || null,
      surface: parsed.data.surface,
    });
    return NextResponse.json({ ok: true, snapshot });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "CALL_ALREADY_ACCEPTED") {
      return NextResponse.json({ error: error.message, code, details: error.details || {} }, { status: 409 });
    }
    if (code === "RING_ATTEMPT_NOT_ELIGIBLE" || code === "WEB_AUDIO_ROUTE_REQUIRED") {
      return NextResponse.json({ error: error.message, code, details: error.details || {} }, { status: 409 });
    }
    if (code.startsWith("ASTERISK_BRIDGE") || code === "ASTERISK_BRIDGE_REQUIRED") {
      return NextResponse.json({ error: error.message || "Unable to bridge inbound call.", code, details: error.details || {} }, {
        status: code === "ASTERISK_BRIDGE_REQUIRED" ? 503 : 502,
      });
    }
    return NextResponse.json({ error: error.message || "Unable to accept call.", code: code || "CALL_CONTROL_FAILED" }, { status: 400 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_communications_call_accept_post", postHandler);

export const POST = withPageAcl("/api/dashboard/communications/calls/[callId]/accept", "POST", aclOriginalPOST);
