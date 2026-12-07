import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";
import { importInventoryProjectFromMonday } from "@/lib/inventory-store";

const importSchema = z.object({
  itemIdOrUrl: z.string().trim().min(1).max(2000),
});

async function postHandler(request) {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canManage) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = importSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input." }, { status: 400 });
  }

  try {
    const result = await importInventoryProjectFromMonday({
      actorUserId: session.user.id,
      itemIdOrUrl: parsed.data.itemIdOrUrl,
    });

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "MONDAY_NOT_CONFIGURED") {
      return NextResponse.json({ error: String(error?.message || "Monday import is not configured.") }, { status: 400 });
    }
    if (code === "MONDAY_INVALID_REFERENCE" || code === "MONDAY_ITEM_NOT_FOUND") {
      return NextResponse.json({ error: String(error?.message || "Unable to find that Monday row.") }, { status: 404 });
    }
    if (code === "MONDAY_REQUEST_FAILED" || code === "INVENTORY_INVALID_PAYLOAD") {
      return NextResponse.json({ error: String(error?.message || "Unable to import from Monday.") }, { status: 400 });
    }
    return NextResponse.json({ error: "Unable to import inventory project from Monday." }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_inventory_monday_import_post", postHandler);

export const POST = withPageAcl("/api/dashboard/inventory/import/monday", "POST", aclOriginalPOST);
