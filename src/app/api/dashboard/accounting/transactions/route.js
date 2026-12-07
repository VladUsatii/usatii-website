import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { listQboTransactions } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const params = request.nextUrl.searchParams;
  const entityTypes = params.getAll("entityTypes")
    .flatMap((value) => value.split(","))
    .map((type) => type.trim())
    .filter(Boolean);
  const result = await listQboTransactions({
    limit: params.get("limit") || 50,
    cursor: params.get("cursor") || null,
    entityType: params.get("entityType") || "",
    entityTypes,
    attention: params.get("attention") || "",
    search: params.get("search") || "",
    dateFrom: params.get("dateFrom") || "",
    dateTo: params.get("dateTo") || "",
    amountMin: params.get("amountMin") || "",
    amountMax: params.get("amountMax") || "",
    paidStatus: params.get("paidStatus") || "",
    receiptStatus: params.get("receiptStatus") || "",
    approvalStatus: params.get("approvalStatus") || "",
    suspiciousStatus: params.get("suspiciousStatus") || "",
    missingDataStatus: params.get("missingDataStatus") || "",
    source: params.get("source") || "",
  });

  return NextResponse.json({ ok: true, ...result });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_transactions_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/transactions", "GET", aclOriginalGET);
