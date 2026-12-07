import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { customerError } from "@/lib/customers-route";
import { deleteCustomerObject, libraryObjectKey, readCustomerObject, writeCustomerObject } from "@/lib/customer-r2";
import { getLibraryFile, listLibrarySignatures, replaceEditedLibraryPdf, replaceSignedLibraryFile } from "@/lib/library-store";
import { fillLibraryPdfFields, libraryDocxCanSign, libraryPdfSignatureFields, librarySigner, librarySigningFormat, normalizeSignature, previewLibraryDocx, scanLibraryPdfSignatures, signingError, stampLibraryDocx, stampLibraryPdf } from "@/lib/library-signing";
import { applyPdfAnnotations } from "@/lib/customer-pdf-editor";
import { createHash, randomUUID } from "node:crypto";

import { librarySignaturePlacement } from "@/lib/library-signature-placement";

const path = "/api/dashboard/library/files/[id]/sign";
const version = (file) => createHash("sha256").update(file.storageKey).digest("hex");

// Cache both positive and negative scans by immutable object version. Concurrent
// previews of the same version share a scan within this server instance.
const pdfScans = new Map();
function pdfSignatureFields(key, readSource) {
  if (!pdfScans.has(key)) {
    if (pdfScans.size >= 128) pdfScans.delete(pdfScans.keys().next().value);
    const scan = readSource().then((source) => scanLibraryPdfSignatures(source)
      .catch(() => libraryPdfSignatureFields(source))).catch((error) => {
      if (pdfScans.get(key) === scan) pdfScans.delete(key);
      throw error;
    });
    pdfScans.set(key, scan);
  }
  return pdfScans.get(key);
}

async function documentContext(params) {
  const signer = await librarySigner();
  const file = await getLibraryFile((await params).id, { actor: signer.actor });
  if (!file) throw signingError("Library file not found.", "NOT_FOUND");
  const format = librarySigningFormat(file);
  if (!format) throw signingError("Choose a PDF or DOCX file.");
  if (file.sizeBytes > 25 * 1024 * 1024) throw signingError("Signing supports files up to 25 MB.");
  return { signer, file, format };
}

export const GET = withPageAcl(path, "GET", async (request, { params }) => {
  try {
    const { file, format } = await documentContext(params);
    const rawVersion = new URL(request.url).searchParams.get("version");
    if (rawVersion !== null) {
      if (format !== "pdf" || rawVersion !== version(file)) throw signingError("The file changed. Reopen it to continue.", "CONFLICT");
      return new Response(await readCustomerObject(file.storageKey), { headers: { "Content-Type": "application/pdf" } });
    }
    const key = version(file);
    const readSource = () => readCustomerObject(file.storageKey);
    const fields = format === "pdf" ? await pdfSignatureFields(key, readSource) : [];
    const html = format === "docx" ? await previewLibraryDocx(await readSource()) : undefined;
    return Response.json({
      fields, format, version: key, html,
      canSign: format === "pdf" ? fields.length > 0 : libraryDocxCanSign(html),
    });
  } catch (error) {
    return customerError(error);
  }
});

async function applyPdfEdits(source, body) {
  const boxes = body.textBoxes ?? [];
  const fields = body.formFields ?? body.textFields ?? [];
  if (!Array.isArray(boxes) || !Array.isArray(fields) ||
    boxes.length > 100 || fields.length > 300 ||
    fields.some((field) => !field || typeof field.name !== "string" || !field.name || field.name.length > 1000 ||
      !(typeof field.value === "boolean" || (typeof field.value === "string" && field.value.length <= 1000) ||
        (Array.isArray(field.value) && field.value.length <= 100 && field.value.every((value) => typeof value === "string" && value.length <= 1000)))) ||
    boxes.some((box) => !box || !Number.isInteger(box.pageIndex) ||
      !["x", "y", "width", "height"].every((key) => Number.isFinite(box[key]) && box[key] >= 0 && box[key] <= 1) ||
      box.width <= 0 || box.height <= 0 ||
      (box.type === "rectangle" ? typeof box.color !== "string" || !/^#[0-9a-f]{6}$/i.test(box.color)
        : box.type === "checkmark" ? false : typeof box.value !== "string" || !box.value.trim() || box.value.length > 1000 ||
          !Number.isFinite(box.fontSize) || box.fontSize < 5 || box.fontSize > 144))) {
    throw signingError("Add valid form values, text boxes, or rectangles before saving.");
  }
  const rectangles = boxes.filter((box) => box.type === "rectangle");
  const textBoxes = boxes.filter((box) => box.type !== "rectangle").map((box) => ({ ...box, type: box.type === "checkmark" ? "checkmark" : "text" }));
  const annotations = [...rectangles, ...textBoxes];
  const filled = fields.length ? await fillLibraryPdfFields(source, fields) : source;
  return boxes.length ? await applyPdfAnnotations(filled, annotations, { flushText: true, useCropBox: true, allowRectangles: true }) : filled;
}

export const POST = withPageAcl(path, "POST", async (request, { params }) => {
  try {
    const { file, format, signer } = await documentContext(params);
    const body = await request.json();
    if (body.version !== version(file)) throw signingError("The file changed. Reopen it before signing.", "CONFLICT");
    if (body.action === "save_text") {
      if (format !== "pdf" || !(body.textBoxes?.length || body.formFields?.length || body.textFields?.length)) {
        throw signingError("Add valid form values, text boxes, or rectangles before saving.");
      }
      const bytes = await applyPdfEdits(await readCustomerObject(file.storageKey), body);
      if (bytes.length > 25 * 1024 * 1024) throw signingError("The edited PDF exceeds 25 MB.");
      const storageKey = libraryObjectKey({ fileName: file.name });
      await writeCustomerObject(storageKey, bytes, { contentType: "application/pdf" });
      if (!await replaceEditedLibraryPdf({ file, storageKey, sizeBytes: bytes.length })) {
        await deleteCustomerObject(storageKey).catch(console.error);
        throw signingError("The file changed. Reopen it before saving changes.", "CONFLICT");
      }
      return Response.json({ ok: true, version: version({ storageKey }) });
    }
    if (body.confirmed !== true) throw signingError("Confirm that you intend to sign this document.");
    const placements = body.placements;
    if (!Array.isArray(placements) || !placements.length || placements.length > (format === "pdf" ? 20 : 1)) {
      throw signingError("Place a signature before saving.");
    }
    const saved = await listLibrarySignatures(signer.ownerKey, signer.canDelegate);
    const verificationId = randomUUID();
    const signedAt = new Date().toISOString();
    const owners = new Set();
    const normalized = new Map();
    const annotations = [];
    const source = await readCustomerObject(file.storageKey);
    const fields = format === "pdf" ? await pdfSignatureFields(body.version, async () => source) : [];
    if (format === "docx" && !libraryDocxCanSign(await previewLibraryDocx(source))) {
      throw signingError("No unsigned signature line was found.");
    }
    const filled = new Set();
    for (const placement of placements) {
      if (!placement || typeof placement !== "object") throw signingError("Invalid signature placement.");
      const selected = saved.find((item) => item.id === placement.signatureId);
      if (placement.signatureId && !selected) throw signingError("This saved signature is unavailable.", "FORBIDDEN");
      if (selected && !selected.image) throw signingError("Add this person's signature before using it.");
      if (selected && selected.version !== placement.signatureVersion) throw signingError("The saved signature changed. Reopen the document and select it again.", "CONFLICT");
      const owner = selected?.ownerKey || signer.ownerKey;
      owners.add(owner);
      const input = selected?.image || placement.value;
      if (!normalized.has(input)) normalized.set(input, await normalizeSignature(input));
      const field = fields.find(({ id }) => id === placement.signatureFieldId);
      if (format === "pdf" && placement.signatureFieldId != null && (!field || filled.has(field.id))) {
        throw signingError("This signature field is unavailable. Reopen the document before signing.", "CONFLICT");
      }
      if (format === "pdf") {
        if (!field && (!Number.isInteger(placement.pageIndex) || placement.pageIndex < 0)) throw signingError("Choose a valid PDF page.");
        const sizes = [placement.width, placement.height];
        if (sizes.some((size) => size !== undefined) &&
            !sizes.every((size) => Number.isFinite(size) && size > 0 && size <= 1)) {
          throw signingError("Invalid signature size.");
        }
        const coordinates = [placement.x, placement.y];
        if ((!field || coordinates.some((value) => value !== undefined)) &&
            !coordinates.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)) {
          throw signingError("Invalid signature position.");
        }
        if (field) filled.add(field.id);
      }
      annotations.push({
        type: "drawn-signature", value: normalized.get(input),
        ...librarySignaturePlacement({
          pageIndex: placement.pageIndex, x: placement.x, y: placement.y,
          width: placement.width, height: placement.height,
        }, field),
        attestation: {
          ...(field && { fieldId: field.id }),
          signerName: owner === signer.ownerKey ? signer.label : selected.label,
          appliedBy: owner === signer.ownerKey ? null : signer.label,
          signedAt, verificationId,
        },
      });
    }
    const bytes = format === "pdf" ? await stampLibraryPdf(await applyPdfEdits(source, body), annotations)
      : await stampLibraryDocx(source, annotations[0].value, annotations[0].attestation);
    if (format === "pdf" && bytes.length > 25 * 1024 * 1024) throw signingError("The edited PDF exceeds 25 MB.");
    const storageKey = libraryObjectKey({ fileName: file.name });
    const contentType = format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    await writeCustomerObject(storageKey, bytes, { contentType });
    const replaced = await replaceSignedLibraryFile({
      file, storageKey, sizeBytes: bytes.length, actorEmail: signer.actor.email, signatureOwners: [...owners],
      verificationId, signedAt, attestations: annotations.map(({ attestation }) => attestation),
    });
    if (!replaced) {
      await deleteCustomerObject(storageKey).catch(console.error);
      throw signingError("The file changed. Reopen it before signing.", "CONFLICT");
    }
    const nextVersion = version({ storageKey });
    const remainingFields = fields.filter((field) => !filled.has(field.id));
    return Response.json({ ok: true, version: nextVersion, verificationId, filledFields: [...filled], canSign: remainingFields.length > 0 });
  } catch (error) {
    return customerError(error);
  }
});
