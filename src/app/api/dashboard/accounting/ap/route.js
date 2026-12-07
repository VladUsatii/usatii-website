import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { listQboApOperationsInsights } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const params = request.nextUrl.searchParams;
  const result = await listQboApOperationsInsights({
    limit: params.get("limit") || 75,
    entityType: params.get("entityType") || "",
    dateFrom: params.get("dateFrom") || null,
    dateTo: params.get("dateTo") || null,
    cursor: params.get("cursor") || null,
    search: params.get("search") || "",
    view: params.get("view") || "bills",
    apFilter: params.get("apFilter") || "",
  });

  return NextResponse.json({ ok: true, ...result });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_ap_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/ap", "GET", aclOriginalGET);
