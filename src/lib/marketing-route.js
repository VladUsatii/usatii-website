import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";

export async function getMarketingRouteContext({ write = false } = {}) {
  const session = await getActiveStaffSession();
  if (!session) return { response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  const capabilities = await getStaffDashboardCapabilities(session.user);
  if (write ? !capabilities.canWriteLeads : !capabilities.canReadMarketing) {
    return { response: NextResponse.json({ error: `Marketing ${write ? "write" : "read"} access is required.` }, { status: 403 }) };
  }
  return { actor: session.user, capabilities };
}
