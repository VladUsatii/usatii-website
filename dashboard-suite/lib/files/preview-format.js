const formats = {
  pdf: ["pdf", "application/pdf"],
  jpg: ["image", "image/jpeg"], jpeg: ["image", "image/jpeg"], png: ["image", "image/png"],
  gif: ["image", "image/gif"], webp: ["image", "image/webp"], svg: ["image", "image/svg+xml"],
  heic: ["heic"], heif: ["heic"],
  mp3: ["audio", "audio/mpeg"], m4a: ["audio", "audio/mp4"], wav: ["audio", "audio/wav"],
  mov: ["video", "video/quicktime"], mp4: ["video", "video/mp4"], "3gp": ["video", "video/3gpp"],
  webm: ["video", "video/webm"],
  txt: ["text"], json: ["text"], html: ["text"], htm: ["text"], xml: ["text"],
  xlsx: ["sheet"], xlsm: ["sheet"], xlsb: ["sheet"], xls: ["sheet"], numbers: ["sheet"],
  csv: ["sheet"], tsv: ["sheet"],
  docx: ["word"], doc: ["legacy-word"], zip: ["archive"], esx: ["archive"],
};

const mimeFormats = new Map([
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
  ["application/vnd.ms-excel.sheet.macroenabled.12", "xlsm"],
  ["application/vnd.ms-excel.sheet.binary.macroenabled.12", "xlsb"],
  ["application/vnd.ms-excel", "xls"], ["application/vnd.apple.numbers", "numbers"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
  ["text/csv", "csv"], ["text/tab-separated-values", "tsv"],
  ["application/msword", "doc"], ["image/heic", "heic"], ["image/heif", "heif"], ["application/zip", "zip"], ["application/json", "json"], ["application/pdf", "pdf"],
]);

export function filePreviewFormat(name, contentType = "") {
  const extension = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  const mime = contentType?.split(";")[0].trim().toLowerCase() || "";
  const detected = Object.hasOwn(formats, extension) ? extension : mimeFormats.get(mime);
  const format = formats[detected];
  if (format) return { kind: format[0], mime: format[1] || "", extension: detected };
  const category = mime.split("/")[0];
  if (["image", "audio", "video", "text"].includes(category)) return { kind: category, mime, extension };
  return { kind: "", mime: "", extension };
}

export const structuredPreviewLimit = 16 * 1024 * 1024;
