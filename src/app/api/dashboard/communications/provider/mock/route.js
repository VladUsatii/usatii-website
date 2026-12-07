import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { ingestProviderEvents } from "@/lib/communications/store";

const mockEventSchema = z.object({
  status: z.enum(["ringing", "answered", "missed", "ended", "failed"]).optional().default("ringing"),
  direction: z.enum(["inbound", "outbound"]).optional().default("inbound"),
  fromNumber: z.string().trim().max(60).optional().default("+19165550011"),
  toNumber: z.string().trim().max(60).optional().default(""),
  fromExtension: z.string().trim().max(16).optional().default(""),
  toExtension: z.string().trim().max(16).optional().default(""),
  contactName: z.string().trim().max(180).optional().default("Mock Caller"),
  externalCallId: z.string().trim().max(300).optional(),
  durationSeconds: z.coerce.number().min(0).max(172800).optional().default(0),
});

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
    payload = {};
  }

  const parsed = mockEventSchema.safeParse(payload || {});
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid mock event." }, { status: 400 });
  }

  const event = {
    kind: "call",
    provider: "mock",
    eventType: `call.${parsed.data.status}`,
    status: parsed.data.status,
    direction: parsed.data.direction,
    fromNumber: parsed.data.fromNumber,
    toNumber: parsed.data.toNumber,
    fromExtension: parsed.data.fromExtension,
    toExtension: parsed.data.toExtension,
    contactName: parsed.data.contactName,
    occurredAt: new Date().toISOString(),
    externalCallId: parsed.data.externalCallId || `mock-${Date.now()}`,
    durationSeconds: parsed.data.durationSeconds,
  };

  const result = await ingestProviderEvents({
    payload: {
      provider: "mock",
      events: [event],
    },
    providerName: "mock",
    actorUserId: session.user.id,
  });

  return NextResponse.json({
    ok: true,
    result,
  });
}

const aclOriginalPOST = withApiMetrics("dashboard_communications_provider_mock_post", postHandler);

export const POST = withPageAcl("/api/dashboard/communications/provider/mock", "POST", aclOriginalPOST);
