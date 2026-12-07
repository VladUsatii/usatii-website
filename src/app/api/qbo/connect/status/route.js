import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { getQboConnectionStatus } from "@/lib/qbo/store";

async function getHandler() {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const status = await getQboConnectionStatus();
  return NextResponse.json({ ok: true, permissions, ...status });
}

const aclOriginalGET = withApiMetrics("qbo_connect_status_get", getHandler);

export const GET = withPageAcl("/api/qbo/connect/status", "GET", aclOriginalGET);
