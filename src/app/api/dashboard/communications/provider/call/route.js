import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { originateProviderCall } from "@/lib/communications/store";

const originateSchema = z.object({
  contactId: z.string().trim().min(1),
  threadId: z.string().trim().min(1).optional(),
  inboxId: z.string().trim().min(1).optional(),
  fromExtension: z.string().trim().max(16).optional().default(""),
  toExtension: z.string().trim().max(16).optional().default(""),
  toNumber: z.string().trim().max(60).optional().default(""),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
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
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = originateSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid originate payload." }, { status: 400 });
  }

  try {
    const result = await originateProviderCall({
      ...parsed.data,
      actorUser: session.user,
      actorUserId: session.user.id,
    });

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "CONTACT_NOT_FOUND") {
      return NextResponse.json({ error: "Contact not found." }, { status: 404 });
    }
    if (code === "COMMUNICATION_NUMBER_BLOCKED") {
      return NextResponse.json({ error: "This number is blocked and cannot be called." }, { status: 409 });
    }
    if (code === "INBOX_NOT_FOUND") {
      return NextResponse.json({ error: "Inbox not found." }, { status: 404 });
    }
    if (code === "PROVIDER_ORIGINATE_UNSUPPORTED") {
      return NextResponse.json({ error: "Current provider does not support server-originated calls." }, { status: 400 });
    }
    if (code === "ASTERISK_NOT_CONFIGURED") {
      return NextResponse.json({ error: "PBX bridge is not configured for server-originated calls." }, { status: 400 });
    }
    if (code === "ASTERISK_EXTENSION_REQUIRED") {
      return NextResponse.json({ error: "No staff extension is assigned to your account." }, { status: 400 });
    }
    if (code === "ASTERISK_TARGET_REQUIRED") {
      return NextResponse.json({ error: "A valid extension or phone number is required." }, { status: 400 });
    }
    if (code === "ASTERISK_BRIDGE_UNREACHABLE") {
      return NextResponse.json({ error: "PBX bridge is unreachable." }, { status: 502 });
    }
    if (code === "ASTERISK_PBX_UNREACHABLE") {
      return NextResponse.json({ error: "Asterisk is unreachable." }, { status: 502 });
    }
    if (code === "ASTERISK_BRIDGE_FAILED") {
      return NextResponse.json({ error: String(error?.message || "PBX bridge rejected the call originate request.") }, { status: 502 });
    }
    if (code === "ASTERISK_ORIGINATE_FAILED") {
      return NextResponse.json({ error: String(error?.message || "Asterisk rejected the call originate request.") }, { status: 502 });
    }

    return NextResponse.json({ error: String(error?.message || "Unable to originate provider call.") }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_communications_provider_call_post", postHandler);

export const POST = withPageAcl("/api/dashboard/communications/provider/call", "POST", aclOriginalPOST);
