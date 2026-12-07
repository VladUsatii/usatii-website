import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { getQboTransactionDetail } from "@/lib/qbo/store";

async function getHandler(_request, { params }) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const resolvedParams = await params;
  const id = String(resolvedParams?.id || "").trim();
  if (!id) return NextResponse.json({ error: "Transaction id is required." }, { status: 400 });

  const detail = await getQboTransactionDetail({ id });
  if (!detail) return NextResponse.json({ error: "QuickBooks transaction not found." }, { status: 404 });

  return NextResponse.json({ ok: true, ...detail });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_transaction_detail_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/transactions/[id]", "GET", aclOriginalGET);
