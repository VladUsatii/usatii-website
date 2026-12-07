import { requirePortalSession } from '@/lib/portal/auth';
const MAX_BYTES = 4 * 1024 * 1024;
function invalid(message, status = 400) { throw Object.assign(new Error(message), { status }); }

async function extractScriptFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') invalid('Choose a script file to upload.');
  if (file.size > MAX_BYTES) invalid('Choose a file smaller than 4 MB.', 413);
  const extension = file.name?.split('.').pop().toLowerCase();
  if (!['txt', 'md', 'docx', 'pdf'].includes(extension)) invalid('Upload a PDF, DOCX, TXT, or Markdown file.');
  const buffer = Buffer.from(await file.arrayBuffer());
  let text;
  try {
    if (extension === 'pdf') {
      if (buffer.subarray(0, 5).toString() !== '%PDF-') invalid('This file is not a valid PDF.');
      const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const task = getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true });
      try {
        const document = await task.promise;
        if (document.numPages > 100) invalid('Choose a PDF with 100 pages or fewer.');
        const pages = [];
        for (let number = 1; number <= document.numPages; number++) {
          const page = await document.getPage(number);
          const content = await page.getTextContent();
          pages.push(content.items.map(item => `${item.str || ''}${item.hasEOL ? '\n' : ' '}`).join(''));
          page.cleanup();
        }
        text = pages.join('\n\n');
      } finally { await task.destroy(); }
    } else if (extension === 'docx') {
      const { default: JSZip } = await import('jszip');
      const archive = await JSZip.loadAsync(buffer);
      const entries = Object.values(archive.files);
      if (entries.length > 2000 || entries.reduce((sum, entry) => sum + Number(entry._data?.uncompressedSize || 0), 0) > 20 * 1024 * 1024) invalid('This Word document is too large to extract.');
      const document = archive.file('word/document.xml');
      if (!document) invalid('This file is not a Word document.');
      const xml = await document.async('string');
      text = xml.replace(/<w:tab\b[^>]*\/>/g, '\t').replace(/<\/w:p>/g, '\n')
        .replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    } else {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      if (text.includes('\0')) invalid('Upload a UTF-8 text file.');
    }
  } catch (error) {
    if (error.status) throw error;
    invalid('Unable to read this file. Try an unencrypted PDF, DOCX, or UTF-8 text file.');
  }
  text = String(text || '').trim();
  if (!text) invalid('No text found. For scanned PDFs, upload a text-based version or paste the script.');
  if (text.length > 50000) invalid('The script exceeds 50,000 characters. Shorten it before uploading.');
  return { title: file.name.replace(/\.[^.]+$/, '').slice(0, 200), body: text };
}

async function readUpload(request) {
  // Bound multipart bytes even when Content-Length is missing.
  const limit = MAX_BYTES + 65536;
  if (Number(request.headers.get('content-length') || 0) > limit) invalid('Choose a file smaller than 4 MB.', 413);
  if (!request.headers.get('content-type')?.startsWith('multipart/form-data')) invalid('Upload a script file.');
  const reader = request.body?.getReader();
  if (!reader) invalid('Choose a script file to upload.');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); invalid('Choose a file smaller than 4 MB.', 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let form;
  try { form = await new Response(new Blob(chunks), { headers: { 'Content-Type': request.headers.get('content-type') } }).formData(); }
  catch { invalid('Unable to read the upload. Choose the file again.'); }
  if (form.getAll('file').length !== 1) invalid('Upload one script file at a time.');
  return Response.json(await extractScriptFile(form.get('file')));
}

export async function POST(request) {
  const { error } = await requirePortalSession('admin');
  if (error) return error;
  try { return await readUpload(request); }
  catch (failure) { return Response.json({ error: failure.status ? failure.message : 'Unable to import script.' }, { status: failure.status || 500 }); }
}
