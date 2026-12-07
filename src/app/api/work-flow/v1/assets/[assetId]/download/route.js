import { assertLegacyWordPreview, legacyWordPreview } from "@/lib/files/legacy-word-preview";
import { NextResponse } from "next/server";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { getWorkFlowAssetDownload } from "@/lib/workflow-platform/asset-store";
import { workFlowError } from "@/lib/workflow-platform/http";
import { getWorkFlowObject, toWorkFlowWebReadableStream } from "@/lib/workflow-object-storage";

export const runtime = "nodejs";

async function postHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { assetId } = await params;
    const record = await getWorkFlowAssetDownload({ context, assetId });
    if (record.storageProvider !== "r2_private") throw Object.assign(new Error("This attachment uses a legacy storage provider and must be migrated before download."), { code: "VALIDATION_FAILED", status: 409 });
    const wordPreview = new URL(request.url).searchParams.get("preview") === "word";
    const { originalFilename, contentType, sizeBytes } = record.asset.version;
    if (wordPreview) assertLegacyWordPreview(originalFilename, contentType, sizeBytes);
    const object = await getWorkFlowObject(record.storageKey);
    if (wordPreview) assertLegacyWordPreview(originalFilename, contentType, object.ContentLength || sizeBytes);
    const stream = toWorkFlowWebReadableStream(object?.Body);
    if (!stream) throw Object.assign(new Error("Attachment content is unavailable."), { code: "NOT_FOUND", status: 404 });
    if (wordPreview) {
      const bytes = Buffer.from(await new Response(stream).arrayBuffer());
      assertLegacyWordPreview(originalFilename, contentType, bytes.length);
      return await legacyWordPreview(bytes);
    }
    return new NextResponse(stream, { headers: { "Content-Type": record.asset.version.contentType, "Content-Length": String(object.ContentLength || record.asset.version.sizeBytes), "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(record.asset.version.originalFilename)}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) { return workFlowError(error, correlationId); }
}

export const POST = withPageAcl("/api/work-flow/v1/assets/:assetId/download", "POST", postHandler);
