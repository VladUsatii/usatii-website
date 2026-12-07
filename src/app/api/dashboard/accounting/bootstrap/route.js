import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboOAuthConfig } from "@/lib/qbo/oauth";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { projectQboAssistantSnapshot } from "@/lib/qbo/assistant-projection";
import { signQboAssistantSnapshot } from "@/lib/qbo/assistant-snapshot-signature";
import { getQboDashboardSnapshot } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canView) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const snapshot = await getQboDashboardSnapshot({
    force: request.nextUrl.searchParams.get("refresh") === "1",
  });
  const assistantSnapshotSignature = signQboAssistantSnapshot(projectQboAssistantSnapshot(snapshot));
  return NextResponse.json({
    ok: true,
    permissions,
    ...snapshot,
    oauthClientSuffix: permissions.canManageConnection ? getQboOAuthConfig().clientId?.slice(-8) : undefined,
    assistantSnapshotSignature,
  });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_bootstrap_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/bootstrap", "GET", aclOriginalGET);
