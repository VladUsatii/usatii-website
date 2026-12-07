import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { listContacts, listCustomFieldDefinitions, listTeamMembers } from "@/lib/communications/store";
import { serializeContactsToCsv } from "@/lib/communications/contact-csv";

async function getHandler() {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const [contacts, customFieldDefinitions, teamMembers] = await Promise.all([
    listContacts({ limit: 4000, offset: 0 }),
    listCustomFieldDefinitions({ includeInactive: true }),
    listTeamMembers(),
  ]);
  const csv = serializeContactsToCsv({ contacts, customFieldDefinitions, teamMembers });
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="communications-contacts-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_contacts_export_get", getHandler);

export const GET = withPageAcl("/api/dashboard/communications/contacts/export", "GET", aclOriginalGET);
