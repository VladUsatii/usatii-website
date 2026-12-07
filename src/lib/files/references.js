// Persist application references, never expiring storage URLs, in messages.
export const FILE_REFERENCE_PATTERN = /\[([^\]\n]{1,300})\]\(rebuildit-file:((?:library|workflow|customer):[a-zA-Z0-9:-]+)\)/g;
export function fileReferenceMarkdown(file) {
  return `[${String(file.name || "File").replace(/[\[\]\r\n]/g, " ")}](rebuildit-file:${file.ref})`;
}
export function parseFileReferences(text = "") {
  return [...String(text).matchAll(new RegExp(FILE_REFERENCE_PATTERN.source, "g"))].map(match => ({ ref: match[2], name: match[1], index: match.index, text: match[0] }));
}
export function fileEndpoint(ref) { return `/api/dashboard/files/${encodeURIComponent(ref)}`; }
