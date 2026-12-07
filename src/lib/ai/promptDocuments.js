import "server-only";

import { randomUUID } from "node:crypto";

const MAX_DOCUMENTS = 4;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 80000;
const ALLOWED_TYPES = new Map([
  ["application/pdf", [".pdf"]],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", [".docx"]],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", [".xlsx"]],
  ["text/plain", [".txt"]],
  ["text/csv", [".csv"]],
]);

function invalid(message) {
  return Object.assign(new Error(message), { code: "AI_DOCUMENT_INVALID", status: 400 });
}

export async function extractAiPromptDocuments(documents = []) {
  if (!Array.isArray(documents) || documents.length > MAX_DOCUMENTS) throw invalid("Attach at most four documents.");
  const results = [];
  for (const input of documents) {
    const name = String(input?.name || "").trim().replace(/[\\/\x00-\x1f]/g, "_").slice(0, 200);
    const mimeType = String(input?.mimeType || "").toLowerCase().trim();
    const extensions = ALLOWED_TYPES.get(mimeType);
    if (!name || !extensions?.some((extension) => name.toLowerCase().endsWith(extension))) {
      throw invalid("Use a PDF, DOCX, XLSX, TXT, or CSV document with a matching file type.");
    }
    const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(input?.dataUrl || ""));
    if (!match || match[1].toLowerCase() !== mimeType || match[2].length > Math.ceil(MAX_BYTES * 4 / 3) + 8) throw invalid(`${name} has invalid or oversized data.`);
    const bytes = Buffer.from(match[2], "base64");
    if (!bytes.length || bytes.length > MAX_BYTES) throw invalid(`${name} must be 2 MB or smaller.`);
    let extracted;
    try {
      const { extractBidDocumentBytes } = await import("@/lib/bidops/source-normalizer");
      extracted = await extractBidDocumentBytes(bytes, { fileName: name, mimeType });
    } catch (error) {
      throw invalid(`${name} could not be inspected: ${error.message || "invalid document"}`);
    }
    if (extracted.unsupported) throw invalid(`${name} is not a supported document.`);
    const rawText = [extracted.text, ...(extracted.pages || []).map((page) => `Page ${page.pageNumber}: ${page.text}`)].filter(Boolean).join("\n\n").trim();
    const text = rawText.slice(0, MAX_EXTRACTED_CHARS);
    const warnings = [...(extracted.extractionWarnings || [])];
    if (rawText.length > text.length) warnings.push("Document text was truncated at the inspection limit.");
    if (!text) warnings.push("No extractable text was found; this document needs visual/OCR review before its contents can be used.");
    results.push({ id: randomUUID(), type: "prompt_document", name, mimeType, sizeBytes: bytes.length, text, warnings });
  }
  return results;
}
