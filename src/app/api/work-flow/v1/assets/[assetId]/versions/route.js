import { handleWorkFlowDirectUpload } from "@/lib/workflow-direct-upload";
import { authorizeWorkFlowAssetUpload } from "@/lib/workflow-platform/asset-store";
import { createHash } from "node:crypto";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { ensureWorkFlowTenant } from "@/lib/workflow-platform/store";
import { createWorkFlowAssetVersion } from "@/lib/workflow-platform/asset-store";
import { parseIfMatch, workFlowError, workFlowSuccess } from "@/lib/workflow-platform/http";
import { sanitizeWorkflowFileName, validateWorkflowUploadFile } from "@/lib/workflow-files";
import { deleteWorkFlowObject, putWorkFlowObject } from "@/lib/workflow-object-storage";

export const runtime = "nodejs";
const BLOCKED_EXTENSIONS = /\.(?:exe|dll|bat|cmd|com|msi|scr|js|jse|vbs|vbe|ps1|sh|app|dmg)$/i;

async function postHandler(request, { params }) {
  const correlationId = crypto.randomUUID();
  let uploaded = null;
  try {
    const session = await getActiveStaffSession();
    if (!session?.user) throw Object.assign(new Error("Authentication is required."), { code: "AUTHENTICATION_REQUIRED", status: 401 });
    const context = await ensureWorkFlowTenant({ user: session.user });
    const { assetId } = await params;
    if (request.headers?.get("content-type")?.includes("application/json")) {
      parseIfMatch(request, { required: true });
      await authorizeWorkFlowAssetUpload({ context, assetId });
      const direct = await handleWorkFlowDirectUpload({ request, context, scope: `assets/${assetId}`, onComplete: ({ upload, checksumSha256 }) => createWorkFlowAssetVersion({ context, assetId, upload, checksumSha256, expectedRevision: parseIfMatch(request, { required: true }) }) });
      return workFlowSuccess(direct.data, { status: direct.status, correlationId, revision: direct.data.revision });
    }
    const formData = await request.formData();
    const file = formData.get("file");
    const validation = validateWorkflowUploadFile(file);
    if (!validation.ok) throw Object.assign(new Error(validation.message), { code: "VALIDATION_FAILED", status: validation.status });
    if (BLOCKED_EXTENSIONS.test(String(file.name || ""))) throw Object.assign(new Error("This file type is not allowed."), { code: "VALIDATION_FAILED", status: 400 });
    const bytes = await file.arrayBuffer();
    const checksumSha256 = createHash("sha256").update(Buffer.from(bytes)).digest("hex");
    const pathname = `work-flow/${context.organizationId}/assets/${assetId}/${crypto.randomUUID()}-${sanitizeWorkflowFileName(file.name)}`;
    uploaded = await putWorkFlowObject(pathname, bytes, { contentType: file.type || "application/octet-stream" });
    const result = await createWorkFlowAssetVersion({ context, assetId, upload: { url: uploaded.url, pathname: uploaded.pathname, name: file.name, contentType: uploaded.contentType || file.type || "application/octet-stream", size: file.size }, checksumSha256, expectedRevision: parseIfMatch(request, { required: true }) });
    return workFlowSuccess(result, { status: 201, correlationId, revision: result.revision });
  } catch (error) {
    if (uploaded?.pathname) await deleteWorkFlowObject(uploaded.pathname).catch(() => {});
    return workFlowError(error, correlationId);
  }
}

export const POST = withPageAcl("/api/work-flow/v1/assets/:assetId/versions", "POST", postHandler);
