import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { getAnalyticsDrilldownEvidence, getAnalyticsSnapshot, getLatestProviderBalance, listCommunicationReportSchedules } from "@/lib/communications/store";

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

  const params = request.nextUrl.searchParams;
  const snapshot = await getAnalyticsSnapshot({ startAt: params.get("startAt"), endAt: params.get("endAt"), inboxId: params.get("inboxId"), userId: params.get("userId"), direction: params.get("direction"), tag: params.get("tag"), outcome: params.get("outcome"), team: params.get("team"), contactPropertyKey: params.get("contactPropertyKey"), contactPropertyValue: params.get("contactPropertyValue") });
  const evidence = new Map((await getAnalyticsDrilldownEvidence(snapshot.drilldown.map((call) => call.id))).map((item) => [item.id, item]));
  snapshot.drilldown = snapshot.drilldown.map((call) => ({ ...call, ...(evidence.get(call.id) || { hasTransfer: false, holdSeconds: 0, answerSpeedSeconds: null }) }));
  snapshot.handleTimeSeconds = Number(snapshot.talkTimeSeconds || 0) + Number(snapshot.holdTimeSeconds || 0);
  snapshot.providerFinance = await getLatestProviderBalance("voipms");
  snapshot.reportSchedules = await listCommunicationReportSchedules();

  return NextResponse.json({
    ok: true,
    snapshot,
  });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_analytics_get", getHandler);

export const GET = withPageAcl("/api/dashboard/communications/analytics", "GET", aclOriginalGET);
