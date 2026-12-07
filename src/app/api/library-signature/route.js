import { isPortalOwner } from '@/lib/portal/owner';
import { createHash, randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { deleteCustomerObject, libraryObjectKey, readCustomerObject, writeCustomerObject } from "@/lib/customer-r2";
import { completeLibrarySignatureRequest, getLibraryFile, readLibrarySignatureRequest } from "@/lib/library-store";
import { librarySigningFormat, normalizeSignature, stampLibraryPdf } from "@/lib/library-signing";
import { librarySignaturePlacement } from "@/lib/library-signature-placement";
import { assertPageAccess } from "@/lib/dashboard-acl-guard";
import { notifyActiveStaff } from "@/lib/staff-notifications";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" };
const json = (body, status = 200) => Response.json(body, { headers, status });

export async function POST(request) {
  try {
    const { token, code, action, version, name, confirmed, signature, placement } = JSON.parse(await readBody(request)) || {};
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) ||
        typeof code !== "string" || !/^[a-f0-9]{24}$/.test(code)) {
      return json({ error: "Enter the access code from your email." }, 403);
    }
    const invitation = await readLibrarySignatureRequest(hash(token), hash(code));
    if (!invitation) return json({ error: "This invitation or access code is invalid or expired." }, 403);
    const acl = await assertPageAccess({ id: invitation.requester_id }, "library", "write").catch(() => null);
    const file = isPortalOwner(acl?.user) && await getLibraryFile(invitation.file_id, { actor: acl.user });
    if (!file || String(file.folderId ?? "") !== String(invitation.folder_id ?? "") ||
        Boolean(file.private) !== invitation.private || librarySigningFormat(file) !== "pdf" || file.sizeBytes > 25 * 1024 * 1024) {
      return json({ error: "This invitation is no longer available." }, 403);
    }
    if (invitation.completed_at) {
      if (action === "sign") await notifyRequester(invitation, file);
      return json({ completed: true });
    }
    if (file.storageKey !== invitation.source_key || (action === "sign" && version !== hash(file.storageKey))) {
      return json({ error: "The document changed. Reload the document or ask for a new invitation." }, 409);
    }
    if (action === "preview") {
      return new Response(await readCustomerObject(file.storageKey), {
        headers: { ...headers, "Content-Type": "application/pdf", "X-Document-Version": hash(file.storageKey),
          "X-Document-Name": encodeURIComponent(file.name) },
      });
    }
    if (action !== "sign" || confirmed !== true || typeof name !== "string" ||
        !name.trim() || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name) ||
        !placement || !Number.isInteger(placement.pageIndex) || placement.pageIndex < 0 ||
        !["x", "y"].every((key) => Number.isFinite(placement[key]) && placement[key] >= 0 && placement[key] <= 1)) {
      return json({ error: "Enter your name, place your signature and confirm that you intend to sign." }, 400);
    }
    const source = await readCustomerObject(file.storageKey);
    const pdf = await PDFDocument.load(source);
    if (placement.pageIndex >= pdf.getPageCount()) return json({ error: "Choose a valid page." }, 400);
    const page = pdf.getPage(placement.pageIndex);
    const { width, height } = page.getCropBox();
    const rotated = Math.abs(page.getRotation().angle % 180) === 90;
    const attestation = { signerName: `${name.trim()} (${invitation.recipient})`, signedAt: new Date().toISOString(), verificationId: randomUUID() };
    const bytes = await stampLibraryPdf(source, [{
      type: "drawn-signature", value: await normalizeSignature(signature),
      ...librarySignaturePlacement({ pageIndex: placement.pageIndex, x: placement.x, y: placement.y,
        pageWidth: rotated ? height : width, pageHeight: rotated ? width : height }),
      attestation,
    }]);
    if (bytes.length > 25 * 1024 * 1024) return json({ error: "The signed PDF exceeds 25 MB." }, 400);
    const storageKey = libraryObjectKey({ fileName: file.name });
    await writeCustomerObject(storageKey, bytes, { contentType: "application/pdf" });
    if (!await completeLibrarySignatureRequest({ request: invitation, file, storageKey, sizeBytes: bytes.length, attestation })) {
      await deleteCustomerObject(storageKey).catch(() => {});
      return json({ error: "The document changed. Reload it before signing again." }, 409);
    }
    await notifyRequester(invitation, file);
    return json({ completed: true });
  } catch (error) {
    if (error instanceof SyntaxError || error.code === "VALIDATION") {
      return json({ error: "Check your signature and try again." }, 400);
    }
    console.error("Library signature request failed", error.name);
    return json({ error: "Unable to complete the signature request right now." }, 500);
  }
}

async function readBody(request) {
  if (!request.body) throw new SyntaxError();
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return body + decoder.decode();
    length += value.byteLength;
    if (length > 620_000) {
      await reader.cancel();
      throw new SyntaxError();
    }
    body += decoder.decode(value, { stream: true });
  }
}

async function notifyRequester(invitation, file) {
  await notifyActiveStaff({
    eventType: "library_file_signed",
    summary: `${invitation.recipient} signed ${file.name}.`,
    fieldDiff: { fileId: String(file.id) },
    dedupeKey: `library-signature:${invitation.token_hash}`,
    userIds: [invitation.requester_id],
  });
}
