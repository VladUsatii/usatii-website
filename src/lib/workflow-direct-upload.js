import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@/lib/playground/storage";
import { getR2BucketName, getR2UploadSigningClient, getR2Config } from "@/lib/r2-storage";
import { getWorkFlowObject } from "@/lib/workflow-object-storage";
import { sanitizeWorkflowFileName } from "@/lib/workflow-files";

const MAX_BYTES = 25 * 1024 * 1024;
const BLOCKED = /\.(?:exe|dll|bat|cmd|com|msi|scr|js|jse|vbs|vbe|ps1|sh|app|dmg)$/i;
const invalid = (message) => Object.assign(new Error(message), { code: "VALIDATION_FAILED", status: 400 });
const signature = (value) => createHmac("sha256", getR2Config().secretAccessKey).update(`workflow-upload:${value}`).digest("hex");

function readToken(token, context, scope) {
  if (typeof token !== "string" || token.length > 10000) throw invalid("Invalid upload receipt.");
  const [encoded, signed, extra] = token.split(".");
  const expected = signature(encoded || "");
  if (extra || !signed || !/^[a-f0-9]{64}$/.test(signed) || !timingSafeEqual(Buffer.from(signed), Buffer.from(expected))) throw invalid("Invalid upload receipt.");
  let receipt;
  try { receipt = JSON.parse(Buffer.from(encoded, "base64url").toString()); } catch { throw invalid("Invalid upload receipt."); }
  if (receipt.organizationId !== context.organizationId || receipt.principalId !== context.principalId || receipt.scope !== scope || receipt.expiresAt < Date.now()) throw invalid("Upload receipt has expired or belongs to another target.");
  return receipt;
}

// Only small JSON requests pass through the application host; file bytes go directly to private R2.
// The caller authorizes the target before either phase, and again when creating the asset record.
export async function handleWorkFlowDirectUpload({ request, context, scope, onComplete }) {
  const input = await request.json();
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid("Invalid upload request.");
  if (input.action === "presign") {
    const size = Number(input.sizeBytes);
    const name = String(input.fileName || "").trim();
    const contentType = String(input.contentType || "application/octet-stream");
    if (!name || name.length > 300 || /[\x00-\x1f]/.test(name) || BLOCKED.test(name)) throw invalid("This file name or type is not allowed.");
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_BYTES) throw invalid("Choose a non-empty file up to 25MB.");
    if (contentType.length > 255 || /[\r\n]/.test(contentType)) throw invalid("Invalid file content type.");
    const pathname = `work-flow/${context.organizationId}/${scope}/${crypto.randomUUID()}-${sanitizeWorkflowFileName(name)}`;
    const receipt = { organizationId: context.organizationId, principalId: context.principalId, scope, pathname, name, contentType, size, columnId: input.columnId || null, expiresAt: Date.now() + 10 * 60 * 1000 };
    const encoded = Buffer.from(JSON.stringify(receipt)).toString("base64url");
    const uploadURL = await getSignedUrl(getR2UploadSigningClient(), new PutObjectCommand({ Bucket: getR2BucketName(), Key: pathname, ContentType: contentType, ContentLength: size, IfNoneMatch: "*" }), { expiresIn: 600 });
    return { status: 200, data: { uploadURL, headers: { "Content-Type": contentType, "If-None-Match": "*" }, token: `${encoded}.${signature(encoded)}` } };
  }
  if (input.action !== "complete") throw invalid("Unknown upload action.");
  const receipt = readToken(input.token, context, scope);
  const object = await getWorkFlowObject(receipt.pathname);
  if (Number(object.ContentLength) !== receipt.size || object.ContentType !== receipt.contentType) {
    object.Body?.destroy?.();
    throw invalid("Uploaded file does not match its receipt.");
  }
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of object.Body) {
    size += chunk.length;
    if (size > receipt.size) throw invalid("Uploaded file exceeds its declared size.");
    hash.update(chunk);
  }
  if (size !== receipt.size) throw invalid("Uploaded file is incomplete.");
  const result = await onComplete({ upload: { pathname: receipt.pathname, url: null, name: receipt.name, contentType: receipt.contentType, size }, columnId: receipt.columnId, checksumSha256: hash.digest("hex"), idempotencyKey: receipt.pathname });
  return { status: 201, data: result };
}
