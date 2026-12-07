import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { mergeContacts } from "@/lib/communications/store";

const mergeContactsSchema = z.object({
  targetContactId: z.string().trim().min(1),
  sourceContactIds: z.array(z.string().trim().min(1)).min(1),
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

  const parsed = mergeContactsSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid merge payload." }, { status: 400 });
  }

  try {
    const contact = await mergeContacts({
      targetContactId: parsed.data.targetContactId,
      sourceContactIds: parsed.data.sourceContactIds,
      actorUserId: session.user.id,
    });
    return NextResponse.json({ ok: true, contact });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "CONTACT_MERGE_INVALID") {
      return NextResponse.json({ error: String(error?.message || "Invalid merge payload.") }, { status: 400 });
    }
    if (code === "CONTACT_NOT_FOUND") {
      return NextResponse.json({ error: "Contact not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to merge contacts." }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_communications_contacts_merge_post", postHandler);

export const POST = withPageAcl("/api/dashboard/communications/contacts/merge", "POST", aclOriginalPOST);
