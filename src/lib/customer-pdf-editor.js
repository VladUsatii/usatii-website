import { pdfStorage } from "@/lib/customer-pdf-storage";
import { layoutAgreementText, fitLibraryPdfText, LIBRARY_TEXT_LINE_HEIGHT } from "@/lib/library-pdf-text";
import "server-only";
import { PDFDocument, PDFDict, PDFName, PDFNumber, PDFString, StandardFonts, degrees, rgb } from "pdf-lib";
import {
  customerPdfKey,
  deleteCustomerObject,
  readCustomerObject,
  writeCustomerObject,
} from "@/lib/customer-r2";
import { createEntry, replaceCustomerFileVersion } from "@/lib/customers-store";

import { AGREEMENT_TEMPLATE_VERSION, isRepresentativeField, isAgreement } from "@/lib/agreement-signing-policy";

const MAX_ANNOTATIONS = 300;
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
const MAX_SIGNATURE_DIMENSION = 4096;
const MAX_SIGNATURE_PIXELS = 4_000_000;
function pdfEntry(customer, entryId) {
  const entry = customer?.entries?.find((item) => item.id === String(entryId));
  if (!entry || entry.type !== "file")
    throw Object.assign(new Error("PDF not found."), { code: "NOT_FOUND" });
  if (!(
    entry.mimeType === "application/pdf" ||
    /\.pdf$/i.test(entry.name || entry.title || "")
  ))
    throw Object.assign(new Error("Only PDF files can be edited."), {
      code: "VALIDATION",
    });
  return entry;
}
function unit(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : fallback;
}
function annotationPlacement(page, annotation, useCropBox = false) {
  const { x: originX = 0, y: originY = 0, width, height } = useCropBox ? page.getCropBox() : page.getSize(),
    angle = ((Number(page.getRotation()?.angle) || 0) % 360 + 360) % 360,
    rotation = [0, 90, 180, 270].includes(angle) ? angle : 0,
    displayWidth = rotation % 180 ? height : width,
    displayHeight = rotation % 180 ? width : height,
    boxWidth = Math.min(
      displayWidth,
      Math.max(1, unit(annotation.width, 0.25) * displayWidth),
    ),
    boxHeight = Math.min(
      displayHeight,
      Math.max(1, unit(annotation.height, 0.06) * displayHeight),
    ),
    displayX = Math.min(
      unit(annotation.x) * displayWidth,
      Math.max(0, displayWidth - boxWidth),
    ),
    top = Math.min(
      unit(annotation.y) * displayHeight,
      Math.max(0, displayHeight - boxHeight),
    ),
    displayY = displayHeight - top - boxHeight;
  if (rotation === 90)
    return { x: originX + width - displayY, y: originY + displayX, boxWidth, boxHeight, rotation };
  if (rotation === 180)
    return {
      x: originX + width - displayX,
      y: originY + height - displayY,
      boxWidth,
      boxHeight,
      rotation,
    };
  if (rotation === 270)
    return { x: originX + displayY, y: originY + height - displayX, boxWidth, boxHeight, rotation };
  return { x: originX + displayX, y: originY + displayY, boxWidth, boxHeight, rotation };
}
function rotatedOffset(x, y, dx, dy, rotation) {
  if (rotation === 90) return { x: x - dy, y: y + dx };
  if (rotation === 180) return { x: x - dx, y: y - dy };
  if (rotation === 270) return { x: x + dy, y: y - dx };
  return { x: x + dx, y: y + dy };
}
function versions(entry) {
  const stored = Array.isArray(entry.metadata?.pdfVersions)
    ? entry.metadata.pdfVersions
    : [];
  if (stored.length) return stored;
  return [
    {
      id: "original",
      storageKey: entry.storageKey,
      sizeBytes: entry.sizeBytes,
      createdAt: entry.createdAt,
      label: "Original upload",
      actorEmail: "",
    },
  ];
}
export function pdfEditorState(customer, entryId) {
  const entry = pdfEntry(customer, entryId);
  const history = versions(entry);
  return {
    customer: {
      id: customer.id,
      name: customer.name,
      jobName: customer.jobName,
      email: customer.email?.endsWith(".invalid") ? "" : customer.email || "",
    },
    entry: {
      id: entry.id,
      name: entry.name || entry.title,
      kind: entry.kind || "",
      customerSection: entry.metadata?.customerSection || "",
      sourceDocumentKind: entry.metadata?.sourceDocumentKind || "",
      formFields: Array.isArray(entry.metadata?.formFields) ? entry.metadata.formFields : [],
      submitted: entry.metadata?.agreementSubmission?.status === "submitted" || (isAgreement(entry) && Number(entry.metadata?.signatureCount)>0),
      templateVersion: entry.metadata?.templateVersion || "",
      generatedAt: entry.metadata?.generatedAt || entry.createdAt || "",
      sizeBytes: entry.sizeBytes,
      updatedAt: entry.updatedAt,
      draftAnnotations: entry.metadata?.pdfDraft?.annotations || [],
      currentVersionId:
        entry.metadata?.pdfCurrentVersionId || history.at(-1)?.id || "original",
    },
    originalVersionId: history[0]?.id || "original",
    supportedOperations: entry.kind === "proposal" || (isAgreement(entry) && (entry.metadata?.agreementSubmission?.status === "submitted" || Number(entry.metadata?.signatureCount)>0)) ? ["view","download","share"] : isAgreement(entry) ? ["view","download","guided_complete","save_draft","submit_signed_document"] : entry.kind === "coc" ? (entry.metadata?.sourceDocumentEntryId ? ["view","download","share"] : ["view","download","share","guided_complete","submit_signed_document"]) : ["view", "download", "share", "annotate_text", "annotate_typed_signature", "annotate_drawn_signature", "annotate_initials", "guided_complete", "submit_signed_document", "save_version", "restore_version"],
    versions: history.map(({ storageKey, ...version }) => version),
  };
}
export async function applyPdfAnnotations(source, annotations = [], { drawSignature, useCropBox = Boolean(drawSignature), flushText = false, allowRectangles = false } = {}) {
  if (
    !Array.isArray(annotations) ||
    annotations.length < 1 ||
    annotations.length > MAX_ANNOTATIONS
  )
    throw Object.assign(
      new Error(
        `Add between 1 and ${MAX_ANNOTATIONS} text or signature fields.`,
      ),
      { code: "VALIDATION" },
    );
  let document;
  try {
    document = await PDFDocument.load(new Uint8Array(source));
  } catch {
    throw Object.assign(
      new Error("The uploaded file is not a valid editable PDF."),
      { code: "VALIDATION" },
    );
  }
  const regular = await document.embedFont(StandardFonts.Helvetica),
    signatureFont = await document.embedFont(StandardFonts.TimesRomanItalic);
  const pages = document.getPages();
  let renderedCount = 0;
  for (const annotation of annotations) {
    if (!annotation || typeof annotation !== "object" || Array.isArray(annotation))
      throw Object.assign(new Error("A PDF field is invalid."), {
        code: "VALIDATION",
      });
    const page = pages[Number(annotation.pageIndex)];
    if (!page)
      throw Object.assign(
        new Error("An annotation points to an invalid page."),
        { code: "VALIDATION" },
      );
    const { x, y, boxWidth, boxHeight, rotation } = annotationPlacement(
      page,
      annotation,
      useCropBox,
    );
    if (annotation.type === "checkmark" && allowRectangles) {
      const radians = rotation * Math.PI / 180;
      const point = (u, v) => ({ x: x + u * boxWidth * Math.cos(radians) - v * boxHeight * Math.sin(radians),
        y: y + u * boxWidth * Math.sin(radians) + v * boxHeight * Math.cos(radians) });
      const points = [point(0.1, 0.5), point(0.38, 0.2), point(0.9, 0.85)];
      const corners = [point(0, 0), point(1, 0), point(1, 1), point(0, 1)];
      const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
      const rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      // Some viewers paint interactive widgets above every other annotation.
      // Preserve the covered widget's current appearance as a printable stamp.
      for (const ref of [...(page.node.Annots()?.asArray() || [])]) {
        const widget = document.context.lookup(ref);
        if (!(widget instanceof PDFDict) || widget.get(PDFName.of("Subtype")) !== PDFName.of("Widget")) continue;
        const flags = widget.lookupMaybe(PDFName.of("F"), PDFNumber)?.asNumber() || 0;
        if (flags & 2) continue;
        const bounds = widget.lookup(PDFName.of("Rect")).asRectangle();
        if (bounds.x >= rect[2] || bounds.y >= rect[3] ||
          bounds.x + bounds.width <= rect[0] || bounds.y + bounds.height <= rect[1]) continue;
        const normal = widget.lookupMaybe(PDFName.of("AP"), PDFDict)?.lookup(PDFName.of("N"));
        const visible = normal instanceof PDFDict ? normal.get(widget.get(PDFName.of("AS")) || PDFName.of("Off")) : normal;
        if (visible) page.node.addAnnot(document.context.register(document.context.obj({
          Type: "Annot", Subtype: "Stamp", Rect: widget.get(PDFName.of("Rect")), F: 4,
          AP: { N: document.context.getObjectRef(visible) || visible },
        })));
        widget.set(PDFName.of("F"), PDFNumber.of(flags | 2));
      }
      const path = points.map((p, i) => `${p.x - rect[0]} ${p.y - rect[1]} ${i ? "l" : "m"}`).join(" ");
      const appearance = document.context.flateStream(
        `q 0 G ${Math.min(boxWidth, boxHeight) * 0.1} w ${path} S Q`,
        { Type: "XObject", Subtype: "Form", BBox: [0, 0, rect[2] - rect[0], rect[3] - rect[1]], Resources: {} },
      );
      page.node.addAnnot(document.context.register(document.context.obj({
        Type: "Annot", Subtype: "Stamp", Name: "USATIICheckmark", Contents: PDFString.of("USATII checkmark"), Rect: rect, F: 4,
        AP: { N: document.context.register(appearance) },
      })));
      renderedCount += 1;
      continue;
    }
    if (annotation.type === "rectangle" && allowRectangles) {
      if (typeof annotation.color !== "string" || !/^#[0-9a-f]{6}$/i.test(annotation.color)) {
        throw Object.assign(new Error("Choose a valid rectangle color."), { code: "VALIDATION" });
      }
      const [red, green, blue] = annotation.color.slice(1).match(/../g).map((channel) => parseInt(channel, 16) / 255);
      page.drawRectangle({ x, y, width: boxWidth, height: boxHeight, rotate: degrees(rotation), color: rgb(red, green, blue) });
      renderedCount += 1;
      continue;
    }
    if (annotation.type === "text" || annotation.type === "typed-signature") {
      const rawValue = String(annotation.value || "");
      const value = flushText ? rawValue : rawValue.trim();
      if (!flushText && annotation.fieldType === "textarea" && annotation.type === "text" && value) {
        const layout = layoutAgreementText(value,boxWidth,boxHeight,annotation.fontSize);
        if (layout.error) throw Object.assign(new Error(layout.error),{code:"VALIDATION"});
        const {lines,size,leading,padding} = layout;
        if (annotation.fieldId === "agreement.project_details") {
          page.drawRectangle({x,y,width:boxWidth,height:boxHeight,rotate:degrees(rotation),color:rgb(1,1,1)});
        }
        lines.forEach((line,index) => {
          if (!line) return;
          const origin = rotatedOffset(x,y,padding,boxHeight-padding-size-index*leading,rotation);
          page.drawText(line,{...origin,font:regular,size,color:rgb(0.08,0.1,0.16),rotate:degrees(rotation)});
        });
        renderedCount += 1;
        continue;
      }
      if (value.length > 1000) throw Object.assign(new Error("This field accepts up to 1,000 characters."),{code:"VALIDATION"});
      if (!value.trim())
        throw Object.assign(
          new Error("Add at least one non-empty text or signature field."),
          { code: "VALIDATION" },
        );
      let fontSize = Math.max(
        7,
        Math.min(
          flushText && annotation.type === "text" ? 144 : 42,
          Number(annotation.fontSize) || Math.min(boxHeight * 0.62, 14),
        ),
      );
      const font=annotation.type === "typed-signature" ? signatureFont : regular;
      const multiline=annotation.fieldType==='textarea' || !annotation.fieldId;
      let lines=[];
      const availableWidth=Math.max(1,boxWidth-(flushText ? 0 : 6));
      if (flushText) {
        lines = value.split(/\r?\n/);
        try {
          fontSize = fitLibraryPdfText(lines, fontSize, availableWidth, boxHeight,
            (line, size) => font.widthOfTextAtSize(line, size));
        } catch {
          throw Object.assign(new Error("A text field contains characters this PDF font cannot render."), { code: "VALIDATION" });
        }
      } else for(;fontSize>=5;fontSize-=.25){
        lines=[];
        for(const paragraph of value.split('\n')){
          let line='';
          for(const word of paragraph.split(/\s+/)){
            const next=line?`${line} ${word}`:word;
            if(multiline&&line&&font.widthOfTextAtSize(next,fontSize)>availableWidth){lines.push(line);line=word;}else line=next;
          }
          lines.push(line);
        }
        if(lines.every(line=>font.widthOfTextAtSize(line,fontSize)<=availableWidth)&&lines.length*fontSize*1.15<=boxHeight)break;
      }
      if(fontSize<5)throw Object.assign(new Error('This text is too long for its document field. Shorten it before submitting.'),{code:'VALIDATION'});
      const textOrigin = rotatedOffset(
        x,
        y,
        flushText ? 0 : Math.min(3, boxWidth / 4),
        Math.max(0, multiline ? boxHeight-fontSize : (boxHeight-fontSize)/2),
        rotation,
      );
      try {
        page.drawText(lines.join("\n"), {
          x: textOrigin.x,
          y: textOrigin.y,
          font,
          size: fontSize,
          color: rgb(0.08, 0.1, 0.16),
          maxWidth: availableWidth,
          lineHeight: fontSize * LIBRARY_TEXT_LINE_HEIGHT,
          rotate: degrees(rotation),
        });
      } catch {
        throw Object.assign(
          new Error("A text field contains characters this PDF font cannot render."),
          { code: "VALIDATION" },
        );
      }
      renderedCount += 1;
    } else if (annotation.type === "drawn-signature") {
      const match = String(annotation.value || "").match(
        /^data:image\/png;base64,(.+)$/,
      );
      if (!match)
        throw Object.assign(new Error("A drawn signature is invalid."), {
          code: "VALIDATION",
        });
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(match[1]))
        throw Object.assign(new Error("A drawn signature is invalid."), {
          code: "VALIDATION",
        });
      const signatureBytes = Buffer.from(match[1], "base64");
      if (signatureBytes.length < 24 || signatureBytes.length > MAX_SIGNATURE_BYTES)
        throw Object.assign(new Error("The drawn signature image is too large or invalid."), {
          code: "VALIDATION",
        });
      const pngSignature = signatureBytes.subarray(0, 8).toString("hex"),
        imageWidth = signatureBytes.readUInt32BE(16),
        imageHeight = signatureBytes.readUInt32BE(20);
      if (
        pngSignature !== "89504e470d0a1a0a" ||
        !imageWidth ||
        !imageHeight ||
        imageWidth > MAX_SIGNATURE_DIMENSION ||
        imageHeight > MAX_SIGNATURE_DIMENSION ||
        imageWidth * imageHeight > MAX_SIGNATURE_PIXELS
      )
        throw Object.assign(new Error("The drawn signature image is too large or invalid."), {
          code: "VALIDATION",
        });
      let image;
      try {
        image = await document.embedPng(new Uint8Array(signatureBytes));
      } catch {
        throw Object.assign(new Error("A drawn signature is invalid."), {
          code: "VALIDATION",
        });
      }
      if (drawSignature) {
        await drawSignature({ document, page, image, annotation, x, y, boxWidth, boxHeight, rotation });
      } else {
        page.drawImage(image, { x, y, width: boxWidth, height: boxHeight, rotate: degrees(rotation) });
      }
      renderedCount += 1;
    } else
      throw Object.assign(new Error("Unsupported PDF annotation."), {
        code: "VALIDATION",
      });
  }
  if (!renderedCount)
    throw Object.assign(new Error("Add at least one non-empty text or signature field."), {
      code: "VALIDATION",
    });
  return new Uint8Array(await document.save());
}

export async function saveCustomerAgreementDraft({ customer, entryId, annotations, baseVersionId, actor }) {
  const entry = pdfEntry(customer, entryId);
  const fail = (message, code = "VALIDATION") => { throw Object.assign(new Error(message), { code }); };
  if (!isAgreement(entry)) fail("Draft saves are available for Agreements.");
  if (entry.metadata?.agreementSubmission?.status === "submitted" || Number(entry.metadata?.signatureCount)>0) fail("Signed Agreements cannot be edited.", "CONFLICT");
  if (entry.metadata?.templateVersion !== AGREEMENT_TEMPLATE_VERSION) fail("Prepare this Agreement again from its Proposal.", "CONFLICT");
  if (String(baseVersionId) !== String(entry.metadata?.pdfCurrentVersionId || "original")) fail("This Agreement changed. Reload before saving.", "CONFLICT");
  if (!Array.isArray(annotations) || annotations.length > MAX_ANNOTATIONS) fail("Invalid draft fields.");
  const fields = new Map((entry.metadata?.formFields || []).filter(field=>!isRepresentativeField(field)).map(field=>[field.id,field]));
  const seen = new Set();
  const normalized = annotations.map(annotation=>{
    const field = fields.get(annotation.fieldId);
    if (!field || seen.has(field.id) || !String(annotation.value || "").trim()) fail("Invalid or repeated draft field.");
    seen.add(field.id);
    const signature = ["signature", "initials"].includes(field.type);
    if (!(signature ? ["drawn-signature","typed-signature"].includes(annotation.type) : annotation.type === "text")) fail("Invalid draft field type.");
    return { ...annotation, fieldId: field.id, fieldType: field.type, pageIndex: field.pageIndex, x: field.x, y: field.y, width: field.width, height: field.height, fontSize: field.fontSize || 12 };
  });
  const baseStorageKey = entry.metadata?.pdfDraft?.baseStorageKey || entry.storageKey;
  const source = await readCustomerObject(baseStorageKey);
  const bytes = normalized.length ? await applyPdfAnnotations(source, normalized) : source;
  const versionId = crypto.randomUUID(), now = new Date().toISOString();
  const storageKey = customerPdfKey({ customerId: customer.id, fileId: `draft-${versionId}`, fileName: "agreement-draft.pdf" });
  const metadata = { ...entry.metadata, storage:pdfStorage(storageKey), pdfCurrentVersionId: versionId, pdfDraft: { baseStorageKey, annotations: normalized }, pdfVersions: [...versions(entry), { id: versionId, storageKey, sizeBytes: bytes.length, createdAt: now, label: "Saved Agreement draft", actorEmail: actor.email || "" }] };
  await writeCustomerObject(storageKey, bytes, { contentType: "application/pdf" });
  try {
    const updated = await replaceCustomerFileVersion(customer.id, entry.id, { expectedStorageKey: entry.storageKey, storageKey, sizeBytes: bytes.length, metadata }, actor.id);
    if (!updated) fail("Agreement not found.", "NOT_FOUND");
    return updated;
  } catch(error) {
    if (["CONFLICT","NOT_FOUND"].includes(error.code)) await deleteCustomerObject(storageKey).catch(()=>{});
    throw error;
  }
}

export async function saveCustomerPdfVersion({
  customer,
  entryId,
  annotations,
  baseVersionId,
  actor,
  billingEmail,
  guided = false,
}) {
  const source = pdfEntry(customer, entryId);
  if(source.kind === "proposal") throw Object.assign(new Error("Proposals do not require signatures. Convert the Proposal to an Agreement first."),{code:"VALIDATION"});
  if(isAgreement(source)) return (await import("@/lib/customer-agreement-submission")).submitCustomerAgreement({customer,entry:source,annotations,baseVersionId,actor,billingEmail});
  if (source.kind === "coc") throw Object.assign(new Error("Certificates are immutable."), { code: "CONFLICT" });
  const entry = source,
    normalizedAnnotations = guided ? validateGuidedAnnotations(entry, annotations) : annotations,
    currentId =
      entry.metadata?.pdfCurrentVersionId ||
      versions(entry).at(-1)?.id ||
      "original";
  if (String(baseVersionId) !== String(currentId))
    throw Object.assign(
      new Error("This PDF changed in another window. Reload before saving."),
      { code: "CONFLICT" },
    );
  const bytes = await applyPdfAnnotations(
    await readCustomerObject(entry.storageKey),
    normalizedAnnotations,
    ),
    versionId = crypto.randomUUID(),
    storageKey = customerPdfKey({
      customerId: customer.id,
      fileName: `${(entry.name || "document").replace(/\.pdf$/i, "")}-edited.pdf`,
      fileId: `pdf-${versionId}`,
    }),
    now = new Date().toISOString(),
    history = versions(entry),
    version = {
      id: versionId,
      storageKey,
      sizeBytes: bytes.length,
      createdAt: now,
      label: `Added ${normalizedAnnotations.length} field${normalizedAnnotations.length === 1 ? "" : "s"}`,
      actorEmail: actor.email || "",
    },
    addedSignatureCount=normalizedAnnotations.filter((annotation)=>["typed-signature","drawn-signature"].includes(annotation?.type)).length,
    sourceEntryId = String(entry.metadata?.sourceDocumentEntryId || entry.id),
    signingAgreement = addedSignatureCount > 0 && (entry.kind === "agreement" || entry.metadata?.customerSection === "agreement"),
    metadata = {
      ...entry.metadata,
      storage: pdfStorage(storageKey),
      pdfCurrentVersionId: versionId,
      pdfVersions: [...history, version],
      sourceDocumentEntryId: sourceEntryId,
      sourceDocumentKind: entry.metadata?.sourceDocumentKind || entry.kind,
      ...(addedSignatureCount?{signatureCount:Number(entry.metadata?.signatureCount||0)+addedSignatureCount,signatureStatus:"signed",signedAt:now,signedBy:actor.email||actor.name||"USATII user"}:{}),
    };
  await writeCustomerObject(storageKey, bytes, {
    contentType: "application/pdf",
  });
  try {
    if (!entry.metadata?.sourceDocumentEntryId) {
      const signed = addedSignatureCount > 0;
      const created = await createEntry(customer.id, {
        type: "file",
        name: `${(entry.name || "document.pdf").replace(/\.pdf$/i, "")}-${signed ? "signed" : "edited"}.pdf`,
        title: `${entry.title || entry.name || "Document"} — ${signed ? "Signed copy" : "Edited copy"}`,
        kind: entry.kind === "coc" ? "coc" : signingAgreement ? "agreement" : signed ? "signatures" : entry.kind,
        mimeType: "application/pdf",
        sizeBytes: bytes.length,
        storageKey,
        status: signed ? "Signed" : entry.status,
        metadata: {
          ...metadata,
          customerSection: entry.kind === "coc" ? "coc" : signingAgreement ? "agreement" : signed ? "signatures" : (entry.metadata?.customerSection || entry.kind),
          derivativeType: signed ? "signed_copy" : "edited_copy",
          sourceDocumentTitle: entry.title || entry.name || "Document",
        },
      }, actor.id, {trustedDocument:true});
      return created;
    }
    const updated = await replaceCustomerFileVersion(
      customer.id,
      entry.id,
      {
        expectedStorageKey: entry.storageKey,
        storageKey,
        sizeBytes: bytes.length,
        metadata,
      },
      actor.id,
    );
    if (!updated)
      throw Object.assign(new Error("PDF not found."), { code: "NOT_FOUND" });
    return updated;
  } catch (error) {
    if (["CONFLICT", "NOT_FOUND"].includes(error?.code))
      await deleteCustomerObject(storageKey).catch(() => {});
    throw error;
  }
}

function validateGuidedAnnotations(entry, annotations) {
  const fields = Array.isArray(entry.metadata?.formFields) ? entry.metadata.formFields : [];
  if (!fields.length) throw Object.assign(new Error("This document has no guided fields."), { code: "VALIDATION" });
  const fieldMap = new Map(fields.map((field) => [String(field.id || ""), field]));
  const seen = new Set();
  const normalized = (Array.isArray(annotations) ? annotations : []).map((annotation) => {
    const fieldId = String(annotation?.fieldId || "");
    const field = fieldMap.get(fieldId);
    if (!field || seen.has(fieldId)) throw Object.assign(new Error("A guided field is missing, duplicated, or no longer available."), { code: "VALIDATION" });
    seen.add(fieldId);
    const fieldType = String(field.type || "text");
    const annotationType = String(annotation.type || "");
    const valid = fieldType === "text" ? annotationType === "text" : ["signature", "initials"].includes(fieldType) && ["typed-signature", "drawn-signature"].includes(annotationType);
    if (!valid || (annotation.fieldType && String(annotation.fieldType) !== fieldType)) throw Object.assign(new Error(`Complete “${field.label || fieldId}” with the required field type.`), { code: "VALIDATION" });
    return { ...annotation, fieldId, fieldType, pageIndex: Number(field.pageIndex), x: Number(field.x), y: Number(field.y), width: Number(field.width), height: Number(field.height), fontSize: Number(field.fontSize || annotation.fontSize || 12) };
  });
  const missing = fields.filter((field) => field.required !== false && !seen.has(String(field.id || "")));
  if (missing.length) throw Object.assign(new Error(`Complete required field: ${missing[0].label || missing[0].id}.`), { code: "VALIDATION" });
  return normalized;
}
export async function restoreCustomerPdfVersion({
  customer,
  entryId,
  versionId,
  baseVersionId,
  actor,
}) {
  const entry = pdfEntry(customer, entryId);
  if(isAgreement(entry) || entry.kind === "proposal") throw Object.assign(new Error("Prepare a new document from the Proposal instead of restoring this document."),{code:"CONFLICT"});
  if(entry.kind === "coc") throw Object.assign(new Error("Archived certificates are read-only."),{code:"CONFLICT"});
  const history = versions(entry),
    currentId =
      entry.metadata?.pdfCurrentVersionId || history.at(-1)?.id || "original";
  if (String(baseVersionId) !== String(currentId))
    throw Object.assign(
      new Error("This PDF changed in another window. Reload before restoring."),
      { code: "CONFLICT" },
    );
  const source = history.find((version) => version.id === String(versionId));
  if (!source)
    throw Object.assign(new Error("PDF version not found."), {
      code: "NOT_FOUND",
    });
  const bytes = await readCustomerObject(source.storageKey),
    newId = crypto.randomUUID(),
    storageKey = customerPdfKey({
      customerId: customer.id,
      fileName: `${(entry.name || "document").replace(/\.pdf$/i, "")}-restored.pdf`,
      fileId: `pdf-${newId}`,
    }),
    now = new Date().toISOString(),
    restored = {
      id: newId,
      storageKey,
      sizeBytes: bytes.length,
      createdAt: now,
      label: `Restored ${source.label || "earlier version"}`,
      actorEmail: actor.email || "",
    },
    metadata = {
      ...entry.metadata,
      storage: pdfStorage(storageKey),
      pdfCurrentVersionId: newId,
      pdfVersions: [...history, restored],
    };
  await writeCustomerObject(storageKey, bytes, {
    contentType: "application/pdf",
  });
  try {
    const updated = await replaceCustomerFileVersion(
      customer.id,
      entry.id,
      {
        expectedStorageKey: entry.storageKey,
        storageKey,
        sizeBytes: bytes.length,
        metadata,
      },
      actor.id,
    );
    if (!updated)
      throw Object.assign(new Error("PDF not found."), { code: "NOT_FOUND" });
    return updated;
  } catch (error) {
    if (["CONFLICT", "NOT_FOUND"].includes(error?.code))
      await deleteCustomerObject(storageKey).catch(() => {});
    throw error;
  }
}
