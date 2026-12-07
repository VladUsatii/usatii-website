import "server-only";

function stripHtml(value) {
  return String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

async function pdfText(buffer) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await pdfjs.getDocument({ data: new Uint8Array(buffer), disableWorker: true }).promise;
  const pages = [];
  for (let pageNumber = 1; pageNumber <= Math.min(document.numPages, 120); pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    pages.push({ pageNumber, text: content.items.map((item) => item.str || "").join(" ").replace(/\s+/g, " ").trim().slice(0, 12000) });
  }
  return pages;
}

async function loadSafeOfficeArchive(buffer) {
  const {default:JSZip}=await import("jszip");
  const archive=await JSZip.loadAsync(buffer);
  const entries=Object.values(archive.files);
  if(entries.length>2000)throw new Error("Office attachment contains too many archive entries.");
  const expandedBytes=entries.reduce((sum,entry)=>sum+Number(entry?._data?.uncompressedSize||0),0);
  if(expandedBytes>60*1024*1024)throw new Error("Office attachment expands beyond the safe parsing limit.");
  return archive;
}

async function attachmentText(buffer, attachment) {
  const mime = String(attachment.mimeType || "").toLowerCase();
  const fileName = String(attachment.fileName || "").toLowerCase();
  if (mime === "application/pdf" || fileName.endsWith(".pdf")) {
    if(buffer.subarray(0,5).toString("ascii")!=="%PDF-")throw new Error("Attachment content does not match PDF type.");
    const pages=await pdfText(buffer);
    const hasText=pages.some((page)=>page.text);
    return { pages, text: "", extractionWarnings:hasText?[]:["PDF contains no extractable text; OCR is unavailable and human review is required."] };
  }
  if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || fileName.endsWith(".docx")) {
    if(buffer.subarray(0,2).toString("ascii")!=="PK")throw new Error("Attachment content does not match DOCX type.");
    await loadSafeOfficeArchive(buffer);
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer });
    return { pages: [], text: String(result.value || "").slice(0, 80000), extractionWarnings: (result.messages || []).map((item) => item.message).slice(0, 20) };
  }
  if (mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" || fileName.endsWith(".xlsx")) {
    if(buffer.subarray(0,2).toString("ascii")!=="PK")throw new Error("Attachment content does not match XLSX type.");
    const archive = await loadSafeOfficeArchive(buffer);
    const sharedXml = await archive.file("xl/sharedStrings.xml")?.async("text") || "";
    if(sharedXml.length>8*1024*1024)throw new Error("Spreadsheet shared strings exceed the safe parsing limit.");
    const shared = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)].map((match) => stripHtml(match[1]));
    const sheets = Object.keys(archive.files).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)).sort().slice(0, 20);
    const sheetText = [];
    for (const sheet of sheets) {
      const xml = await archive.file(sheet).async("text");
      if(xml.length>8*1024*1024)throw new Error("Spreadsheet sheet exceeds the safe parsing limit.");
      const values = [...xml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)].slice(0, 20000).map((match) => {
        const raw = match[2].match(/<v[^>]*>([\s\S]*?)<\/v>/i)?.[1] || match[2].match(/<t[^>]*>([\s\S]*?)<\/t>/i)?.[1] || "";
        return /\bt=["']s["']/i.test(match[1]) ? shared[Number(raw)] || "" : stripHtml(raw);
      }).filter(Boolean);
      sheetText.push(`${sheet.replace(/^.*\/|\.xml$/g, "")}: ${values.join(" | ")}`);
    }
    return { pages: [], text: sheetText.join("\n").slice(0, 100000) };
  }
  if (mime.startsWith("text/") || /\.(txt|csv|json|xml|html?)$/i.test(fileName)) {
    const raw = buffer.toString("utf8");
    return { pages: [], text: mime.includes("html") || /\.html?$/i.test(fileName) ? stripHtml(raw) : raw.slice(0, 50000) };
  }
  return { pages: [], text: "", unsupported: true };
}

export async function extractBidDocumentBytes(buffer,{fileName="document",mimeType="application/octet-stream"}={}){
  return attachmentText(Buffer.from(buffer),{fileName,mimeType});
}
