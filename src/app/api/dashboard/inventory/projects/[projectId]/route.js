import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";
import { getInventoryProjectDetail } from "@/lib/inventory-store";

async function getHandler(request, { params }) {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const resolvedParams = await params;
  const projectId = String(resolvedParams?.projectId || "").trim();
  const activityLimit = Math.max(10, Math.min(250, Number(request.nextUrl?.searchParams?.get("activityLimit") || 120) || 120));

  try {
    const detail = await getInventoryProjectDetail({
      projectId,
      activityLimit,
    });

    return NextResponse.json({
      ok: true,
      detail,
    });
  } catch (error) {
    if (String(error?.code || "") === "INVENTORY_PROJECT_NOT_FOUND") {
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to load inventory project." }, { status: 500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_inventory_project_get", getHandler);

export const GET = withPageAcl("/api/dashboard/inventory/projects/[projectId]", "GET", aclOriginalGET);
