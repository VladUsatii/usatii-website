import { NextResponse } from "next/server";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";
import { listInventoryItems } from "@/lib/inventory-store";

async function getHandler(request) {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canRead) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  const status = request.nextUrl.searchParams.get("status") || null;
  const projectId = request.nextUrl.searchParams.get("projectId") || null;
  const query=request.nextUrl.searchParams.get("q")?.trim();
  return NextResponse.json({ ok: true, items: await listInventoryItems({ status, projectId, ...(query?{query,limit:8,distinctItems:true}:{}) }) });
}

export const GET = withPageAcl("/api/dashboard/inventory/items", "GET", withApiMetrics("dashboard_inventory_items_get", getHandler));
