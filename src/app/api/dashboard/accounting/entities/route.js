import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { listAccountingReferenceRows, listQboListEntities } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const params = request.nextUrl.searchParams;
  const view = params.get("register");
  if (["contractors","forms1099","taxCategories"].includes(view)) {
    return NextResponse.json(await listAccountingReferenceRows({ view, category:view === "taxCategories" ? params.get("category") || "" : "", itemType:view === "taxCategories" ? params.get("itemType") || "" : "", search:params.get("search") || "", cursor:params.get("cursor") }));
  }
  const result = await listQboListEntities({
    entityType: params.get("entityType") || "Vendor",
    limit: params.get("limit") || 50,
    cursor: params.get("cursor") || null,
    search: params.get("search") || "",
    includeInactive: params.get("includeInactive") === "1",
  });

  return NextResponse.json({ ok: true, ...result });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_entities_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/entities", "GET", aclOriginalGET);
