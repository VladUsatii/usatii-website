import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { getCommunicationsBootstrap } from "@/lib/communications/store";
import { getWebPushPublicConfig } from "@/lib/communications/webPush";

async function getHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({
    user: session.user,
    capabilities,
  });

  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const snapshot = await getCommunicationsBootstrap({
    user: session.user,
    capabilities,
    lightweight: request.nextUrl.searchParams.get("mode") === "softphone",
  });

  return NextResponse.json({
    ok: true,
    webPush: getWebPushPublicConfig(),
    ...snapshot,
  });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_bootstrap_get", getHandler);

export const GET = withPageAcl("/api/dashboard/communications/bootstrap", "GET", aclOriginalGET);
