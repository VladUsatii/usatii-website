import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";
import { recordInventoryItemEvent } from "@/lib/inventory-store";

const attachmentSchema = z.object({
  url: z.string().trim().url().max(2000),
  pathname: z.string().trim().max(400).nullable().optional(),
  contentType: z.string().trim().max(160).optional(),
  name: z.string().trim().max(200).optional(),
  size: z.number().int().nonnegative().optional(),
  uploadedAt: z.string().trim().max(80).optional(),
});

const scanSchema = z.object({
  barcodeValue: z.string().trim().min(1).max(200),
  eventType: z.enum([
    "check_in",
    "check_out",
    "jobsite_check_in",
    "excess_reported",
    "overstock",
    "return",
    "damaged",
    "wrong_item",
    "missing_reported",
  ]),
  activityLabel: z.string().trim().max(200).nullable().optional(),
  notes: z.string().trim().max(5000).nullable().optional(),
  attachments: z.array(attachmentSchema).max(10).optional().default([]),
});

async function postHandler(request) {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canProcess) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = scanSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input." }, { status: 400 });
  }

  try {
    const result = await recordInventoryItemEvent({
      barcodeValue: parsed.data.barcodeValue,
      actorUserId: session.user.id,
      eventType: parsed.data.eventType,
      activityLabel: parsed.data.activityLabel,
      notes: parsed.data.notes,
      attachments: parsed.data.attachments,
    });

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "INVENTORY_INVALID_PAYLOAD") {
      return NextResponse.json({ error: String(error?.message || "Invalid scan payload.") }, { status: 400 });
    }
    if (code === "INVENTORY_ITEM_NOT_FOUND") {
      return NextResponse.json({ error: "Barcode not found." }, { status: 404 });
    }
    if (code === "INVENTORY_AMBIGUOUS_BARCODE") {
      return NextResponse.json({ error: String(error.message) }, { status: 409 });
    }
    return NextResponse.json({ error: "Unable to process inventory scan." }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_inventory_scan_post", postHandler);

export const POST = withPageAcl("/api/dashboard/inventory/scan", "POST", aclOriginalPOST);
