import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { AnnotationFlags, degrees, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFHexString, PDFName, PDFOptionList, PDFRadioGroup, PDFSignature, PDFString, PDFTextField, StandardFonts, rgb } from "pdf-lib";
import { librarySignatureInkFraction } from "@/lib/library-signature-placement";
import { applyPdfAnnotations } from "@/lib/customer-pdf-editor";
import JSZip from "jszip";
import mammoth from "mammoth";
import sharp from "sharp";
import { isPortalOwner } from "@/lib/portal/owner";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";

export function signingError(message, code = "VALIDATION") {
  return Object.assign(new Error(message), { code });
}

export async function librarySigner() {
  const user = currentDashboardAcl()?.user;
  if (!isPortalOwner(user)) throw signingError("USATII owner access required.", "FORBIDDEN");
  return { actor:user, ownerKey:String(user.id), label:user.name || user.email, canDelegate:false, shareable:false };
}

export async function librarySignatureAccounts(signer) {
  return [{ownerKey:signer.ownerKey,label:signer.label,shareable:false}];
}

export function librarySigningFormat(file) {
  const name = file.name.toLowerCase();
  if (file.mimeType === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (name.endsWith(".docx") || file.mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  return null;
}

export async function normalizeSignature(value) {
  const match = typeof value === "string" && value.length < 600_000 && /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw signingError("Add a valid signature image.");
  try {
    const input = Buffer.from(match[1], "base64");
    const image = sharp(input, { limitInputPixels: 1_000_000 });
    if ((await image.metadata()).format !== "png") throw new Error();
    const bytes = await image.resize({ width: 800, height: 240, fit: "inside", withoutEnlargement: true }).png().toBuffer();
    return `data:image/png;base64,${bytes.toString("base64")}`;
  } catch {
    throw signingError("The signature image could not be read.");
  }
}

export async function previewLibraryDocx(source) {
  let imageBudget = 2_000_000;
  const result = await mammoth.convertToHtml({ buffer: source }, {
    convertImage: mammoth.images.imgElement(async (image) => {
      if (!/^image\/(png|jpeg|gif)$/.test(image.contentType) || imageBudget <= 0) return {};
      const data = await image.read("base64");
      if (data.length > imageBudget) return {};
      imageBudget -= data.length;
      return { src: `data:${image.contentType};base64,${data}` };
    }),
  });
  return result.value;
}

function attestationLines({ signerName, signedAt, verificationId }) {
  return [
    `Signature of ${signerName}`,
    `Signed ${signedAt.replace("T", " ").replace(/\.\d+Z$/, " UTC")}`,
    "Verification ID",
    verificationId,
  ];
}

const signatureLine = /^((?:[\p{L}][\p{L}'’ -]{0,48} )?signature)\s*:?\s*(_{3,})\s*$/iu;
const filledLineKey = PDFName.of("RebuildItFilledSignatureLines");

export function libraryDocxCanSign(html) {
  const text = html.replace(/<\/(?:p|tr|div)>|<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "").replace(/&nbsp;/gi, " ");
  return !/Verification ID\s+[a-f\d-]{36}/i.test(text) && text.split("\n").some((line) => signatureLine.test(line.trim()));
}

export async function libraryPdfSignatureFields(source) {
  return pdfSignatureWidgets(await PDFDocument.load(new Uint8Array(source)));
}

function pdfSignatureWidgets(pdf, includeFilled = false) {
  const pages = pdf.getPages();
  const widgetPages = new Map();
  for (const [index, page] of pages.entries()) {
    const annotations = page.node.Annots();
    for (let item = 0; item < (annotations?.size() || 0); item++) {
      widgetPages.set(annotations.lookup(item), index);
    }
  }
  return pdf.getForm().getFields().flatMap((field) => {
    if (!(field instanceof PDFSignature) || (!includeFilled && field.acroField.dict.lookup(PDFName.of("V")) instanceof PDFDict)) return [];
    return field.acroField.getWidgets().flatMap((widget, index) => {
      if (!includeFilled && (widget.getFlags() & (AnnotationFlags.Invisible | AnnotationFlags.Hidden | AnnotationFlags.NoView)) !== 0) return [];
      const pageIndex = widgetPages.get(widget.dict);
      if (pageIndex === undefined) return [];
      const page = pages[pageIndex];
      const crop = page.getCropBox();
      const rotation = ((page.getRotation().angle % 360) + 360) % 360;
      const rect = widget.getRectangle();
      const left = Math.max(0, rect.x - crop.x);
      const bottom = Math.max(0, rect.y - crop.y);
      const right = Math.min(crop.width, rect.x + rect.width - crop.x);
      const top = Math.min(crop.height, rect.y + rect.height - crop.y);
      if (right <= left || top <= bottom) return [];
      const width = (right - left) / crop.width;
      const height = (top - bottom) / crop.height;
      const x = left / crop.width, y = 1 - top / crop.height;
      const boxes = {
        0: { x, y, width, height },
        90: { x: 1 - y - height, y: x, width: height, height: width },
        180: { x: 1 - x - width, y: 1 - y - height, width, height },
        270: { x: y, y: 1 - x - width, width: height, height: width },
      };
      return [{ ...boxes[rotation] || boxes[0], id: JSON.stringify([field.getName(), index]), label: field.getName() || "Signature", pageIndex }];
    });
  });
}

export async function scanLibraryPdfSignatures(source) {
  const pdf = await PDFDocument.load(new Uint8Array(source));
  const fields = pdfSignatureWidgets(pdf);
  const widgetBounds = pdfSignatureWidgets(pdf, true);
  const pages = pdf.getPages();
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(source), isEvalSupported: false, useSystemFonts: false });
  try {
    const document = await task.promise;
    for (let number = 1; number <= Math.min(document.numPages, 30) && fields.length < 40; number++) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const filled = new Set(pages[number - 1].node.lookupMaybe(filledLineKey, PDFString)?.decodeText().split("|"));
      for (const [index, item] of content.items.entries()) {
        const next = content.items[index + 1];
        const sameLine = !item.hasEOL && next?.transform && Math.abs(item.transform?.[5] - next.transform[5]) < 1;
        const text = item.str?.trim() || "";
        const joined = sameLine && signatureLine.exec(`${text} ${next.str.trim()}`);
        const match = signatureLine.exec(text) || joined;
        if (!match || !item.transform || fields.length >= 40) continue;
        const underscoreItem = joined ? next : item;
        const [a, b, , , left, bottom] = underscoreItem.transform;
        const length = Math.hypot(a, b);
        if (!length || !underscoreItem.width) continue;
        const offset = joined ? 0 : underscoreItem.width * text.lastIndexOf(match[2]) / text.length;
        const start = viewport.convertToViewportPoint(left + a / length * offset, bottom + b / length * offset);
        const end = viewport.convertToViewportPoint(left + a / length * underscoreItem.width, bottom + b / length * underscoreItem.width);
        // Only highlight horizontal, explicitly blank signature lines.
        if (Math.abs(start[1] - end[1]) > 1 || end[0] - start[0] < 24) continue;
        const x = Math.max(0, start[0] / viewport.width);
        const y = Math.max(0, (start[1] - 24) / viewport.height);
        const width = Math.min(1, end[0] / viewport.width) - x;
        const height = Math.min(1 - y, 24 / viewport.height);
        if (width <= 0 || height <= 0) continue;
        const id = `line:${number}:${Math.round(start[0])}:${Math.round(start[1])}`;
        if (filled.has(id) || fields.some((field) => field.id === id) || widgetBounds.some((field) => field.pageIndex === number - 1 &&
          x < field.x + field.width && x + width > field.x && y < field.y + field.height && y + height > field.y)) continue;
        fields.push({ id, label: match[1], pageIndex: number - 1, x, y, width, height });
      }
      page.cleanup();
    }
    return fields;
  } finally {
    await task.destroy();
  }
}

export async function fillLibraryPdfFields(source, updates) {
  const pdf = await PDFDocument.load(new Uint8Array(source));
  const form = pdf.getForm();
  let choiceFont;
  for (const { name, value } of updates) {
    const field = form.getFieldMaybe(name);
    if (!field || field.isReadOnly()) throw signingError("This PDF field cannot be edited.");
    if (field instanceof PDFTextField && typeof value === "string" && !field.isPassword() && !field.isFileSelector()) {
      const maxLength = field.getMaxLength();
      if (maxLength !== undefined && value.length > maxLength) {
        throw signingError(`Keep ${name} to ${maxLength} characters or fewer.`);
      }
      field.setText(value);
    } else if (field instanceof PDFCheckBox && typeof value === "boolean") {
      if (value) field.check();
      else field.uncheck();
    } else if (field instanceof PDFRadioGroup && typeof value === "string") {
      const onValue = field.acroField.getOnValues().find((option) => option.decodeText() === value);
      if (!onValue) throw signingError("Choose a valid radio option.");
      field.acroField.setValue(onValue);
    } else if ((field instanceof PDFDropdown || field instanceof PDFOptionList) && Array.isArray(value)) {
      if (value.length > 1 && !field.isMultiselect()) throw signingError("Choose one option for this PDF field.");
      if (!value.length) {
        field.clear();
        continue;
      }
      const options = field.acroField.getOptions();
      const indices = value.map((entry) => options.findIndex((option) => option.value.decodeText() === entry));
      if (indices.includes(-1) && !(field instanceof PDFDropdown && field.isEditable() && value.length === 1)) {
        throw signingError("Choose a valid option for this PDF field.");
      }
      const labels = indices.map((index, i) => options[index]?.display?.decodeText() ?? value[i]);
      field.select(labels);
      choiceFont ??= await pdf.embedFont(StandardFonts.Helvetica);
      field.updateAppearances(choiceFont);
      // pdf-lib selects by display label. Keep the PDF's actual export values and selection indices.
      const dict = field.acroField.dict;
      const exports = value.map((entry) => PDFHexString.fromText(entry));
      dict.set(PDFName.of("V"), exports.length === 1 ? exports[0] : pdf.context.obj(exports));
      if (indices.every((index) => index >= 0)) dict.set(PDFName.of("I"), pdf.context.obj(indices));
      else dict.delete(PDFName.of("I"));
    } else {
      throw signingError("This PDF field cannot be edited with that value.");
    }
  }
  try { return await pdf.save(); }
  catch { throw signingError("The PDF could not render one of the field values."); }
}

export async function stampLibraryPdf(source, annotations) {
  const fontBytes = await readFile(path.join(process.cwd(), "public/fonts/OpenSans-Regular.ttf"));
  let font;
  return applyPdfAnnotations(source, annotations, {
    async drawSignature({ document, page, image, annotation, x, y, boxWidth, boxHeight, rotation }) {
      if (!font) {
        document.registerFontkit(fontkit);
        font = await document.embedFont(new Uint8Array(fontBytes), { subset: true });
      }
      const fieldId = annotation.attestation.fieldId;
      if (fieldId?.startsWith("line:")) {
        const filled = page.node.lookupMaybe(filledLineKey, PDFString)?.decodeText();
        page.node.set(filledLineKey, PDFString.of(filled ? `${filled}|${fieldId}` : fieldId));
      } else if (fieldId) {
        const [name, index] = JSON.parse(fieldId);
        const field = document.getForm().getSignature(name);
        // The visible stamp replaces the unsigned widget's appearance.
        field.acroField.getWidgets()[index].setFlag(AnnotationFlags.Hidden);
      }
      const lines = attestationLines(annotation.attestation);
      const lineWidth = Math.max(...lines.map((line) => font.widthOfTextAtSize(line, 1)));
      const textLeft = boxWidth * librarySignatureInkFraction;
      const size = Math.min(6, (boxWidth - textLeft) / lineWidth, boxHeight / (lines.length * 1.22));
      const angle = rotation * Math.PI / 180;
      const rotate = degrees(rotation);
      const at = (left, bottom) => ({
        x: x + Math.cos(angle) * left - Math.sin(angle) * bottom,
        y: y + Math.sin(angle) * left + Math.cos(angle) * bottom,
      });
      const scaled = image.scaleToFit(textLeft, boxHeight);
      page.drawImage(image, { ...at(0, (boxHeight - scaled.height) / 2), ...scaled, rotate });
      const textBottom = (boxHeight - lines.length * size * 1.22) / 2;
      for (const [index, line] of lines.entries()) {
        const baseline = textBottom + (lines.length - index - 0.8) * size * 1.22;
        page.drawText(line, { ...at(textLeft, baseline), font, size, rotate, color: rgb(.16, .2, .26) });
      }
    },
  });
}

function escapeXml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export async function stampLibraryDocx(source, image, attestation) {
  const zip = await JSZip.loadAsync(source);
  const documentPath = "word/document.xml";
  const relPath = "word/_rels/document.xml.rels";
  const typesPath = "[Content_Types].xml";
  const document = await zip.file(documentPath)?.async("string");
  const types = await zip.file(typesPath)?.async("string");
  const originalRelationships = await zip.file(relPath)?.async("string");
  const relationships = originalRelationships?.replace(/(<Relationships\b[^>]*?)\s*\/>/, "$1></Relationships>")
    || '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  if (!document?.includes("</w:body>") || !types?.includes("</Types>") || !relationships.includes("</Relationships>")) {
    throw signingError("This Word document uses an unsupported structure.");
  }
  const id = crypto.randomUUID();
  const imagePath = `media/library-signature-${id}.png`;
  const bytes = Buffer.from(image.split(",")[1], "base64");
  const { width, height } = await sharp(bytes).metadata();
  const scale = Math.min(1600000 / width, 550000 / height);
  const cx = Math.round(width * scale), cy = Math.round(height * scale);
  let drawingId = 1;
  for (const match of document.matchAll(/<wp:docPr\b[^>]*\bid="(\d+)"/g)) {
    drawingId = Math.max(drawingId, Number(match[1]) + 1);
  }
  const stamp = `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${drawingId}" name="Signature"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="Signature.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="signature-${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  const bodyEnd = document.lastIndexOf("</w:body>");
  const lastSection = document.lastIndexOf("<w:sectPr", bodyEnd);
  const end = lastSection >= 0 && /^<w:sectPr\b[^>]*(?:\/>|>[\s\S]*?<\/w:sectPr>)\s*$/.test(document.slice(lastSection, bodyEnd))
    ? lastSection : bodyEnd;
  const lines = attestationLines(attestation).map((line) => `<w:t>${escapeXml(line)}</w:t>`).join("<w:br/>");
  const details = `<w:p><w:pPr><w:keepLines/></w:pPr><w:r><w:rPr><w:sz w:val="13"/></w:rPr>${lines}</w:r></w:p>`;
  const stampRow = `<w:tbl><w:tblPr><w:tblW w:w="4900" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="2700"/><w:gridCol w:w="2200"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr>${stamp}</w:tc><w:tc><w:tcPr><w:vAlign w:val="center"/></w:tcPr>${details}</w:tc></w:tr></w:tbl>`;
  zip.file(documentPath, document.slice(0, end) + stampRow + document.slice(end));
  zip.file(relPath, relationships.replace("</Relationships>", `<Relationship Id="signature-${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${imagePath}"/></Relationships>`));
  zip.file(typesPath, types.replace("</Types>", `<Override PartName="/word/${imagePath}" ContentType="image/png"/></Types>`));
  zip.file(`word/${imagePath}`, bytes);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
