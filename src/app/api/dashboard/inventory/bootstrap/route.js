import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";
import { getMondayInventoryIntegrationStatus } from "@/lib/monday-inventory";
import { getInventoryDashboardSnapshot, syncInventoryProjectsFromMonday } from "@/lib/inventory-store";

async function getHandler(request) {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const integrations = {
    monday: getMondayInventoryIntegrationStatus(),
  };

  let mondaySync = null;
  if (request?.nextUrl?.searchParams?.get("syncMonday") === "1" && integrations.monday.autoSyncConfigured) {
    try {
      mondaySync = {
        ok: true,
        ...(await syncInventoryProjectsFromMonday()),
      };
    } catch (error) {
      mondaySync = {
        ok: false,
        error: String(error?.message || "Unable to sync Monday inventory."),
      };
    }
  }

  const snapshot = await getInventoryDashboardSnapshot();

  return NextResponse.json({
    ok: true,
    permissions,
    integrations,
    mondaySync,
    ...snapshot,
  });
}

const aclOriginalGET = withApiMetrics("dashboard_inventory_bootstrap_get", getHandler);

export const GET = withPageAcl("/api/dashboard/inventory/bootstrap", "GET", aclOriginalGET);
