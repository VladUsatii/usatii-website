import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { listQboAccountInsights } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const params = request.nextUrl.searchParams;
  const result = await listQboAccountInsights({
    limit: params.get("limit") || 75,
    cursor: params.get("cursor") || null,
    search: params.get("search") || "",
    accountSubType: params.get("accountSubType") || "",
    accountType: params.get("accountType") || "",
    localCategory: params.get("localCategory") || "",
    usageFilter: params.get("usageFilter") || "",
    includeInactive: params.get("includeInactive") === "1",
  });

  return NextResponse.json({ ok: true, ...result });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_accounts_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/accounts", "GET", aclOriginalGET);
