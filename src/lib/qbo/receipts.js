import { playgroundContext } from "@/lib/playground/context";
import { put as putBlob } from "@/lib/blob-storage";
import "server-only";

const MAX_QBO_RECEIPT_BYTES = 15 * 1024 * 1024;
const QBO_RECEIPT_CONTENT_TYPES = new Set([
  "application/msword",
  "application/pdf",
  "application/postscript",
  "application/rtf",
  "application/vnd.ms-excel",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/gif",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/tiff",
  "text/csv",
  "text/plain",
  "text/rtf",
  "text/xml",
]);

export function isSupportedQboReceiptContentType(value) {
  return QBO_RECEIPT_CONTENT_TYPES.has(String(value || "").split(";")[0].trim().toLowerCase());
}

export function sanitizeQboReceiptFileName(fileName) {
  const normalized = String(fileName || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || "receipt.bin";
}

export function validateQboReceiptFile(file) {
  if (!file || typeof file !== "object" || typeof file.arrayBuffer !== "function") {
    return { ok: false, status: 400, message: "A receipt file is required." };
  }

  const size = Number(file.size || 0);
  if (!size || size <= 0) {
    return { ok: false, status: 400, message: "Receipt file is empty." };
  }

  if (size > MAX_QBO_RECEIPT_BYTES) {
    return { ok: false, status: 400, message: "Receipt file exceeds the 15MB limit." };
  }
  if (!isSupportedQboReceiptContentType(file.type)) {
    return { ok: false, status: 400, message: "Receipt file type is not supported by QuickBooks." };
  }

  return { ok: true };
}

export async function uploadQboReceiptToVercelBlob(file) {
  if (playgroundContext()?.mode === "playground") {
    const pathname = `accounting-receipts/${crypto.randomUUID()}-${file.name}`;
    const blob = await putBlob(pathname,file,{contentType:file.type});
    return {...blob,name:file.name,fileName:file.name,sizeBytes:file.size,uploadedAt:new Date().toISOString()};
  }
  const token = String(process.env.BLOB_READ_WRITE_TOKEN || "").trim();
  if (!token) {
    const error = new Error("Blob storage is not configured.");
    error.code = "BLOB_NOT_CONFIGURED";
    throw error;
  }

  const safeName = sanitizeQboReceiptFileName(file.name);
  const pathname = `accounting-receipts/${Date.now()}-${Math.random().toString(36).slice(2, 10)}-${safeName}`;
  const response = await fetch(`https://blob.vercel-storage.com/${pathname}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "x-content-type": file.type || "application/octet-stream",
      "x-add-random-suffix": "1",
    },
    body: file,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(String(payload?.error || "Unable to upload receipt."));
    error.code = "BLOB_UPLOAD_FAILED";
    throw error;
  }

  const url = String(payload?.url || payload?.downloadUrl || "").trim();
  if (!url) {
    const error = new Error("Blob upload did not return a URL.");
    error.code = "BLOB_UPLOAD_FAILED";
    throw error;
  }

  return {
    url,
    pathname: String(payload?.pathname || pathname),
    contentType: String(payload?.contentType || file.type || "application/octet-stream"),
    fileName: String(file.name || safeName),
    sizeBytes: Number(file.size || 0),
    uploadedAt: new Date().toISOString(),
  };
}
