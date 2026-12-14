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

// Use the same Helvetica advances and line breaks in the editor and PDF.
export function layoutAgreementText(value, width, height, requestedSize = 10) {
  const text = String(value ?? "").trim().replace(/\r\n?/g,"\n").replace(/\t/g,"    ");
  const error = "This text will not fit in the field. Shorten it before saving.";
  if (text.length > 16000) return {error};
  const padding = 4;
  const available = width - padding * 2;
  const measure = part => libraryTextFont.widthOfTextAtSize(part, 1);
  try {
    const paragraphs = text.split("\n").map(line => line.split(/ +/).map(word => ({word, width:measure(word)})));
    for (let size = Math.min(14, Math.max(7, requestedSize || 10)); size >= 7; size -= .25) {
      const lines = [];
      const limit = available / size;
      for (const words of paragraphs) {
        let line = "", used = 0;
        for (const token of words) {
          if (!token.word) continue;
          if (line && used + measure(" ") + token.width > limit) {
            lines.push(line);
            line = "";
            used = 0;
          }
          if (token.width > limit) {
            for (const char of token.word) {
              const advance = measure(char);
              if (used + advance > limit) {
                lines.push(line);
                line = "";
                used = 0;
              }
              line += char;
              used += advance;
            }
          } else {
            if (line) { line += " "; used += measure(" "); }
            line += token.word;
            used += token.width;
          }
        }
        lines.push(line);
      }
      const leading = size * 1.35;
      if (lines.length * leading + 2 * padding <= height) return {lines,size,leading,padding};
    }
    return {error};
  } catch {
    return {error:"This PDF font cannot display one or more characters. Replace them before saving."};
  }
}
