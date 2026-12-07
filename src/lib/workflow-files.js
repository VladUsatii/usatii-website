import "server-only";
import { putWorkFlowObject } from "@/lib/workflow-object-storage";

const MAX_WORKFLOW_UPLOAD_BYTES = 25 * 1024 * 1024;

export function sanitizeWorkflowFileName(fileName) {
  const normalized = String(fileName || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || "file.bin";
}

export function validateWorkflowUploadFile(file) {
  if (!file || typeof file !== "object" || typeof file.arrayBuffer !== "function") {
    return { ok: false, status: 400, message: "A file is required." };
  }

  const size = Number(file.size || 0);
  if (!size || size <= 0) {
    return { ok: false, status: 400, message: "File is empty." };
  }

  if (size > MAX_WORKFLOW_UPLOAD_BYTES) {
    return { ok: false, status: 400, message: "File exceeds the 25MB limit." };
  }

  return { ok: true };
}

export async function uploadWorkflowFileToObjectStorage(file) {
  const safeName = sanitizeWorkflowFileName(file.name);
  const pathname = `work-flow/uploads/${Date.now()}-${crypto.randomUUID()}-${safeName}`;
  const contentType = file.type || "application/octet-stream";
  const stored = await putWorkFlowObject(pathname, Buffer.from(await file.arrayBuffer()), { contentType });
  return {
    url: null,
    pathname: stored.pathname,
    contentType,
    name: String(file.name || safeName),
    size: Number(file.size || 0),
    uploadedAt: new Date().toISOString(),
  };
}
