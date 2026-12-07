import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";
import { createInventoryItems } from "@/lib/inventory-store";

const inventoryItemSchema = z.object({
  itemName: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(1).max(999).optional().default(1),
  sku: z.string().trim().max(120).nullable().optional(),
  category: z.string().trim().max(120).nullable().optional(),
  supplierName: z.string().trim().max(160).nullable().optional(),
  manufacturerName: z.string().trim().max(160).nullable().optional(),
  notes: z.string().trim().max(3000).nullable().optional(),
});

const createItemsSchema = z.object({
  items: z.array(inventoryItemSchema).min(1).max(100),
});

async function postHandler(request, { params }) {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canManage) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const resolvedParams = await params;
  const projectId = String(resolvedParams?.projectId || "").trim();

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = createItemsSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input." }, { status: 400 });
  }

  try {
    const items = await createInventoryItems({
      projectId,
      actorUserId: session.user.id,
      items: parsed.data.items,
    });

    return NextResponse.json({
      ok: true,
      items,
    });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "INVENTORY_INVALID_PAYLOAD") {
      return NextResponse.json({ error: String(error?.message || "Invalid inventory item payload.") }, { status: 400 });
    }
    if (code === "INVENTORY_PROJECT_NOT_FOUND") {
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to create inventory items." }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_inventory_project_items_post", postHandler);

export const POST = withPageAcl("/api/dashboard/inventory/projects/[projectId]/items", "POST", aclOriginalPOST);
