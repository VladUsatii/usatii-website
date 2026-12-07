import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";
import { getMondayInventoryIntegrationStatus } from "@/lib/monday-inventory";
import { syncInventoryProjectsFromMonday } from "@/lib/inventory-store";

async function postHandler() {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const monday = getMondayInventoryIntegrationStatus();
  if (!monday.autoSyncConfigured) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: "Monday auto-sync is not configured.",
    });
  }

  try {
    const result = await syncInventoryProjectsFromMonday();
    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (error) {
    const limited = error?.providerStatus === 429 || error?.retryAfterSeconds || /complexity|budget/i.test(error?.message || "");
    const retryAfterSeconds = Math.max(1, Math.ceil(Number(error?.retryAfterSeconds) || 60));
    return NextResponse.json(
      { error: limited ? `Monday sync is temporarily limited. Try again in ${retryAfterSeconds} seconds. Your inventory has been preserved.` : String(error?.message || "Unable to sync Monday inventory."), ...(limited ? { retryAfterSeconds } : {}) },
      { status: limited ? 429 : 500, ...(limited ? { headers: { "Retry-After": String(retryAfterSeconds) } } : {}) },
    );
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_inventory_monday_sync_post", postHandler);

export const POST = withPageAcl("/api/dashboard/inventory/sync/monday", "POST", aclOriginalPOST);
