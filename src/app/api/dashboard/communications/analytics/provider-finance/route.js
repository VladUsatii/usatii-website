import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { refreshVoipMsFinance } from "@/lib/communications/provider-finance";

async function aclOriginalPOST() {
  const session = await getActiveStaffSession();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities: await getStaffDashboardCapabilities(session.user) });
  if (!permissions.canRead) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  try { return NextResponse.json({ ok: true, finance: await refreshVoipMsFinance({ notify: true }) }); }
  catch (error) { return NextResponse.json({ error: String(error?.message || "Unable to refresh VoIP.ms finance data.") }, { status: 502 }); }
}

export const POST = withPageAcl("/api/dashboard/communications/analytics/provider-finance", "POST", aclOriginalPOST);
