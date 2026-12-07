import { StandardFontEmbedder, StandardFonts } from "pdf-lib";

export const LIBRARY_TEXT_LINE_HEIGHT = 1.15;
const libraryTextFont = StandardFontEmbedder.for(StandardFonts.Helvetica);

export function sizeLibraryTextBox(box) {
  const pageWidth = box.pageWidth || 612;
  const pageHeight = box.pageHeight || 792;
  const lines = (box.value || "").split(/\r?\n/);
  let textWidth;
  try {
    textWidth = Math.max(...lines.map(line => libraryTextFont.widthOfTextAtSize(line, box.fontSize)));
  } catch {
    return box;
  }
  const width = Math.min(1, (textWidth || box.fontSize * 10) / pageWidth);
  const height = Math.min(1, lines.length * box.fontSize * LIBRARY_TEXT_LINE_HEIGHT / pageHeight);
  return { ...box, width, height, x: Math.min(box.x, 1 - width), y: Math.min(box.y, 1 - height) };
}

export function fitLibraryPdfText(lines, size, width, height, measure) {
  const widest = Math.max(1, ...lines.map((line) => measure(line, 1)));
  return Math.min(size, width / widest, height / (lines.length * LIBRARY_TEXT_LINE_HEIGHT));
}
