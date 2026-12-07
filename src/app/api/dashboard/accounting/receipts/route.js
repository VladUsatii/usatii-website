import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { listQboReceiptEvidence } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const params = request.nextUrl.searchParams;
  const result = await listQboReceiptEvidence({
    limit: params.get("limit") || 50,
    cursor: params.get("cursor") || null,
    status: params.get("status") || "",
    search: params.get("search") || "",
  });

  return NextResponse.json({ ok: true, ...result });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_receipts_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/receipts", "GET", aclOriginalGET);
