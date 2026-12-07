import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { inventoryItemPatchSchema } from "@/lib/inventory-item-schema";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";
import { updateInventoryItem } from "@/lib/inventory-store";

async function patchHandler(request, { params }) {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canManage) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const resolvedParams = await params;
  const itemId = String(resolvedParams?.itemId || "").trim();

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = inventoryItemPatchSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input." }, { status: 400 });
  }

  try {
    const item = await updateInventoryItem({
      itemId,
      actorUserId: session.user.id,
      patch: parsed.data,
    });

    return NextResponse.json({
      ok: true,
      item,
    });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "INVENTORY_INVALID_PAYLOAD") {
      return NextResponse.json({ error: String(error?.message || "Invalid inventory item payload.") }, { status: 400 });
    }
    if (code === "INVENTORY_ITEM_NOT_FOUND") {
      return NextResponse.json({ error: "Item not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to update inventory item." }, { status: 500 });
  }
}

const aclOriginalPATCH = withApiMetrics("dashboard_inventory_item_patch", patchHandler);

export const PATCH = withPageAcl("/api/dashboard/inventory/items/[itemId]", "PATCH", aclOriginalPATCH);
