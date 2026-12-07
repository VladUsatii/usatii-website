import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { listQboRawEntities } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const params = request.nextUrl.searchParams;
  const result = await listQboRawEntities({
    limit: params.get("limit") || 25,
    cursor: params.get("cursor") || null,
    entityType: params.get("entityType") || "Budget",
    search: params.get("search") || "",
    includeDeleted: params.get("includeDeleted") === "1",
  });

  return NextResponse.json({ ok: true, ...result });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_raw_entities_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/raw-entities", "GET", aclOriginalGET);
