import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { getSalesFunnel, listQboSalesReceivablesInsights } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const params = request.nextUrl.searchParams;
  if (params.has("funnel")) {
    const from=params.get("from")||null,through=params.get("through")||null;
    if ([from,through].some(value=>value && !z.string().date().safeParse(value).success) || (from && through && from>through)) return NextResponse.json({error:"Invalid date range."},{status:400});
    return NextResponse.json({items:await getSalesFunnel(null,from,through)});
  }
  if (params.has("funnelDays")) {
    const days = Number(params.get("funnelDays"));
    if (![30,90,365].includes(days)) return NextResponse.json({error:"Invalid date range."},{status:400});
    return NextResponse.json({items:await getSalesFunnel(days)});
  }
  const result = await listQboSalesReceivablesInsights({
    limit: params.get("limit") || 75,
    entityType: params.get("entityType") || "",
    dateFrom: params.get("dateFrom") || null,
    dateTo: params.get("dateTo") || null,
    cursor: params.get("cursor") || null,
    search: params.get("search") || "",
    view: params.get("view") || "invoices",
    salesFilter: params.get("salesFilter") || "",
  });

  return NextResponse.json({ ok: true, ...result });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_sales_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/sales", "GET", aclOriginalGET);
