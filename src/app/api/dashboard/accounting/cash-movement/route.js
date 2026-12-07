import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { listQboCashMovementInsights } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const params = request.nextUrl.searchParams;
  const result = await listQboCashMovementInsights({
    limit: params.get("limit") || 75,
    cursor: params.get("cursor") || null,
    search: params.get("search") || "",
    bankAccount: params.get("bankAccount") || "",
    cashFilter: params.get("cashFilter") || "",
  });

  return NextResponse.json({ ok: true, ...result });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_cash_movement_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/cash-movement", "GET", aclOriginalGET);
