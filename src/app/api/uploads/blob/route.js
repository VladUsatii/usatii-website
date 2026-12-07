import { assertPageAccess } from "@/lib/dashboard-acl-guard";
import { del } from "@/lib/blob-storage";
import { handleUpload } from "@vercel/blob/client";
import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { canAuthorLmsCourses } from "@/app/api/admin/lms/_auth";

const SCOPES = {
  inventory: {prefix:"inventory/",maximumSizeInBytes:15*1024*1024},
  workflow: { prefix: "workflow/", maximumSizeInBytes: 25 * 1024 * 1024 },
  "catalog-image": { prefix: "catalog-image/", maximumSizeInBytes: 10 * 1024 * 1024, allowedContentTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"] },
  "academy-image": {
    prefix: "academy-image/",
    maximumSizeInBytes: 10 * 1024 * 1024,
    allowedContentTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  },
  "employee-avatar": {
    prefix: "employee-avatar/",
    maximumSizeInBytes: 5 * 1024 * 1024,
    allowedContentTypes: ["image/jpeg", "image/png", "image/webp"],
  },
  "accounting-receipts": { prefix: "accounting-receipts/", maximumSizeInBytes: 15 * 1024 * 1024 },
};

async function authorize(scope) {
  const staff = await getActiveStaffSession();
  if (!staff) return false;
  const page = { "catalog-image": "catalog", inventory: "inventory", workflow: "workflow", "academy-image": "course-builder", "employee-avatar": "@staff", "accounting-receipts": "accounting" }[scope];
  try { await assertPageAccess(staff.user, page, "write"); } catch { return false; }
  if (scope === "accounting-receipts") {
    const { session, permissions } = await getQboRouteContext();
    return Boolean(session && permissions.canReviewApprovals);
  }
  if (scope === "catalog-image") return import("@/lib/estimator-store").then(({ canManageEstimatorCatalog }) => canManageEstimatorCatalog(staff.user));
  if (scope === "academy-image") return canAuthorLmsCourses(await getActiveStaffSession());
  return Boolean(await getActiveStaffSession());
}

export async function POST(request) {
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid upload request." }, { status: 400 });

  try {
    const result = await handleUpload({
      request,
      body,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const payload = JSON.parse(clientPayload || "{}");
        const scope = String(payload.scope || "");
        const config = SCOPES[scope];
        if (!config || !(await authorize(scope))) throw new Error("UPLOAD_FORBIDDEN");
        if (!String(pathname || "").startsWith(config.prefix)) throw new Error("UPLOAD_PATH_FORBIDDEN");
        return {
          maximumSizeInBytes: config.maximumSizeInBytes,
          allowedContentTypes: config.allowedContentTypes,
          addRandomSuffix: true,
          allowOverwrite: false,
          cacheControlMaxAge: 60 * 60 * 24 * 30,
        };
      },
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = String(error?.message || "");
    if (message.includes("FORBIDDEN")) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    return NextResponse.json({ error: "Unable to authorize upload." }, { status: 400 });
  }
}

export async function DELETE(request) {
  const body = await request.json().catch(() => null);
  const scope = String(body?.scope || "");
  const pathname = String(body?.pathname || "");
  const config = SCOPES[scope];
  if (!config || !pathname.startsWith(config.prefix)) {
    return NextResponse.json({ error: "Invalid upload path." }, { status: 400 });
  }
  if (!(await authorize(scope))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  try {
    await del(pathname);
    return NextResponse.json({ deleted: true });
  } catch {
    return NextResponse.json({ error: "Unable to remove upload." }, { status: 500 });
  }
}
