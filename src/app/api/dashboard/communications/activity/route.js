import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { listActivity } from "@/lib/communications/store";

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
  const scope = String(searchParams.get("scope") || "all").trim().toLowerCase();
  const actorUserId = scope === "my" ? String(session.user.id || "") : searchParams.get("actorUserId") || "";

  const snapshot = await listActivity({
    range: searchParams.get("range") || "7d",
    filter: searchParams.get("filter") || "all",
    actorUserId,
    limit: Number(searchParams.get("limit") || 120),
    cursor: searchParams.get("cursor") || "0",
  });

  return NextResponse.json({
    ok: true,
    items: snapshot.items,
    nextCursor: snapshot.nextCursor,
  });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_activity_get", getHandler);

export const GET = withPageAcl("/api/dashboard/communications/activity", "GET", aclOriginalGET);
