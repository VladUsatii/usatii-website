import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { listVoicemailGreetings } from "@/lib/communications/store";
import { createCommunicationsRecordingPlaybackUrl } from "@/lib/communications/recordings";

async function aclOriginalGET(_request, { params }) {
  const session = await getActiveStaffSession();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) });
  if (!permissions.canRead) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  const { inboxId, greetingId } = await params;
  const greeting = (await listVoicemailGreetings(inboxId)).find((item) => item.id === String(greetingId));
  if (!greeting) return NextResponse.json({ error: "Greeting not found." }, { status: 404 });
  return NextResponse.redirect(await createCommunicationsRecordingPlaybackUrl(greeting.objectKey), 307);
}

export const GET = withPageAcl("/api/dashboard/communications/inboxes/[inboxId]/greetings/[greetingId]/audio", "GET", aclOriginalGET);
