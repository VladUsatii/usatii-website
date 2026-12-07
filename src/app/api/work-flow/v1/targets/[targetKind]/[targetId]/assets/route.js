import { handleWorkFlowDirectUpload } from "@/lib/workflow-direct-upload";
import { authorizeWorkFlowAssetUpload } from "@/lib/workflow-platform/asset-store";
import { createHash } from "node:crypto";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowAssetForTarget, listWorkFlowAssetsForTarget } from "@/lib/workflow-platform/asset-store";
import { workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import { sanitizeWorkflowFileName, validateWorkflowUploadFile } from "@/lib/workflow-files";
import { deleteWorkFlowObject, putWorkFlowObject } from "@/lib/workflow-object-storage";

export const runtime = "nodejs";
const BLOCKED_EXTENSIONS = /\.(?:exe|dll|bat|cmd|com|msi|scr|js|jse|vbs|vbe|ps1|sh|app|dmg)$/i;

async function contextForRequest() {
  const session = await getActiveStaffSession();
  if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
  return ensureWorkFlowTenant({ user: session.user });
}

async function getHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  try { const context = await contextForRequest(); const { targetKind, targetId } = await params; const columnId = new URL(request.url).searchParams.get("columnId"); return workFlowSuccess(await listWorkFlowAssetsForTarget({ context, targetKind, targetId, columnId }), { correlationId }); }
  catch (error) { return workFlowError(error, correlationId); }
}

async function postHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  let uploaded = null;
  try {
    const context = await contextForRequest();
    const { targetKind, targetId } = await params;
    if (request.headers?.get("content-type")?.includes("application/json")) {
      await authorizeWorkFlowAssetUpload({ context, targetKind, targetId });
      const direct = await handleWorkFlowDirectUpload({ request, context, scope: `${targetKind}/${targetId}`, onComplete: ({ upload, checksumSha256, columnId, idempotencyKey }) => createWorkFlowAssetForTarget({ context, targetKind, targetId, columnId, upload, checksumSha256, idempotencyKey }) });
      return workFlowSuccess(direct.data, { status: direct.status, correlationId });
    }
    const formData = await request.formData();
    const file = formData.get("file");
    const columnId = formData.get("columnId") || null;
    const validation = validateWorkflowUploadFile(file);
    if (!validation.ok) throw Object.assign(new Error(validation.message), { code: "VALIDATION_FAILED", status: validation.status });
    if (BLOCKED_EXTENSIONS.test(String(file.name || ""))) throw Object.assign(new Error("This file type is not allowed."), { code: "VALIDATION_FAILED", status: 400 });
    const bytes = await file.arrayBuffer();
    const checksumSha256 = createHash("sha256").update(Buffer.from(bytes)).digest("hex");
    const pathname = `work-flow/${context.organizationId}/${targetKind}/${targetId}/${crypto.randomUUID()}-${sanitizeWorkflowFileName(file.name)}`;
    uploaded = await putWorkFlowObject(pathname, bytes, { contentType: file.type || "application/octet-stream" });
    const result = await createWorkFlowAssetForTarget({ context, targetKind, targetId, columnId, upload: { url: uploaded.url, pathname: uploaded.pathname, name: file.name, contentType: uploaded.contentType || file.type || "application/octet-stream", size: file.size }, checksumSha256 });
    return workFlowSuccess(result, { status: 201, correlationId });
  } catch (error) {
    if (uploaded?.pathname) await deleteWorkFlowObject(uploaded.pathname).catch(() => {});
    return workFlowError(error, correlationId);
  }
}

export const GET = withPageAcl("/api/work-flow/v1/targets/:targetKind/:targetId/assets", "GET", getHandler);
export const POST = withPageAcl("/api/work-flow/v1/targets/:targetKind/:targetId/assets", "POST", postHandler);
