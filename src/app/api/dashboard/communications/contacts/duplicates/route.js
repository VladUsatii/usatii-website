import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { listDuplicateContactSuggestions } from "@/lib/communications/store";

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

  const items = await listDuplicateContactSuggestions({
    search: request.nextUrl.searchParams.get("search") || "",
    limit: Number(request.nextUrl.searchParams.get("limit") || 40),
  });

  return NextResponse.json({ ok: true, items });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_contacts_duplicates_get", getHandler);

export const GET = withPageAcl("/api/dashboard/communications/contacts/duplicates", "GET", aclOriginalGET);
