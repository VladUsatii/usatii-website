import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";
import { safeRecordDashboardEvent } from "@/lib/analytics-store";
import {
  copyAdminMediaObject,
  createAdminMediaUpload,
  deleteAdminMediaObject,
  getAdminMediaObject,
  listAdminMediaObjects,
  verifyAdminMediaUpload,
} from "@/lib/admin-r2-media";
import { withApiMetrics } from "@/lib/api-metrics";

function isActiveAdmin(session, ownerOnly) {
  return (!ownerOnly || session?.user?.isOwner) && session?.user?.role === "admin" && session?.user?.status === "active";
}

async function requireAdmin(ownerOnly = true) {
  const session = await getActiveStaffSession();
  return isActiveAdmin(session, ownerOnly) ? session : null;
}

function errorResponse(error) {
  const message = error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404
    ? "R2 object not found."
    : String(error?.message || "Unable to complete the R2 operation.");
  const status = message === "R2 object not found." ? 404 : 400;
  return NextResponse.json({ ok: false, error: message }, { status });
}

async function getHandler(request) {
  if (!(await requireAdmin(false))) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { searchParams } = new URL(request.url);
  try {

    if (searchParams.get("key")) {
      return NextResponse.json({ ok: true, object: await getAdminMediaObject(searchParams.get("key")) });
    }
    const result = await listAdminMediaObjects({
      prefix: searchParams.get("prefix") || "",
      cursor: searchParams.get("cursor") || "",
      query: searchParams.get("query") || "",
      limit: searchParams.get("limit") || 100,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}

async function postHandler(request) {
  const session = await requireAdmin();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const body = await request.json();
    const action = String(body?.action || "");
    let result;
    if (action === "presign-upload") {
      result = await createAdminMediaUpload(body);
    } else if (action === "complete-upload") {
      result = await verifyAdminMediaUpload(body);
    } else if (action === "copy" || action === "move") {
      result = await copyAdminMediaObject({ ...body, move: action === "move" });
    } else {
      return NextResponse.json({ ok: false, error: "Unknown media action." }, { status: 400 });
    }
    if (action !== "presign-upload") {
      await safeRecordDashboardEvent({
        eventType: "admin_action",
        eventName: `r2_media_${action.replaceAll("-", "_")}`,
        actorUserId: session.user.id,
        path: "/admin/media",
        metadata: { key: body.key || null, sourceKey: body.sourceKey || null, destinationKey: body.destinationKey || null },
      });
    }
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    return errorResponse(error);
  }
}

async function deleteHandler(request) {
  const session = await requireAdmin();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    const body = await request.json();
    const result = await deleteAdminMediaObject(body?.key);
    await safeRecordDashboardEvent({
      eventType: "admin_action",
      eventName: "r2_media_deleted",
      actorUserId: session.user.id,
      path: "/admin/media",
      metadata: { key: result.key },
    });
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    return errorResponse(error);
  }
}

const aclOriginalGET = withApiMetrics("admin_media_get", getHandler);
const aclOriginalPOST = withApiMetrics("admin_media_post", postHandler);
const aclOriginalDELETE = withApiMetrics("admin_media_delete", deleteHandler);

export const GET = withPageAcl("/api/admin/media", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/admin/media", "POST", aclOriginalPOST);

export const DELETE = withPageAcl("/api/admin/media", "DELETE", aclOriginalDELETE);
