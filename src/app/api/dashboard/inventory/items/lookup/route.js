import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getInventoryRouteContext } from "@/lib/inventory-route";
import { getInventoryItemByBarcode } from "@/lib/inventory-store";

async function getHandler(request) {
  const { session, permissions } = await getInventoryRouteContext();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const barcodeValue = String(
    request.nextUrl?.searchParams?.get("code") ||
      request.nextUrl?.searchParams?.get("qr") ||
      request.nextUrl?.searchParams?.get("barcode") ||
      "",
  ).trim();
  if (!barcodeValue) {
    return NextResponse.json({ error: "QR code is required." }, { status: 400 });
  }

  try {
    const item = await getInventoryItemByBarcode({ barcodeValue });
    return NextResponse.json({
      ok: true,
      item,
    });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "INVENTORY_INVALID_PAYLOAD") {
      return NextResponse.json({ error: String(error?.message || "Invalid QR code lookup.") }, { status: 400 });
    }
    if (code === "INVENTORY_ITEM_NOT_FOUND") {
      return NextResponse.json({ error: "QR code not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to look up inventory QR code." }, { status: 500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_inventory_item_lookup_get", getHandler);

export const GET = withPageAcl("/api/dashboard/inventory/items/lookup", "GET", aclOriginalGET);
