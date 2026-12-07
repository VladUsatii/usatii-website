import "server-only";
import { filePreviewFormat, structuredPreviewLimit } from "./preview-format";

export function assertLegacyWordPreview(name, contentType, size) {
  if (filePreviewFormat(name, contentType).kind !== "legacy-word" || size > structuredPreviewLimit) {
    throw Object.assign(new Error("This file cannot be previewed."), { status: 422 });
  }
}

export async function legacyWordPreview(bytes) {
  const { default: WordExtractor } = await import("word-extractor");
  const document = await new WordExtractor().extract(bytes);
  const text = document.getBody();
  return Response.json({ text: text.slice(0, 120_000), limited: text.length > 120_000 }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
