const IMAGE_EXTENSIONS = new Set(["avif", "gif", "heic", "heif", "jpeg", "jpg", "png", "webp"]);
const DOCUMENT_EXTENSIONS = new Set(["csv", "doc", "docx", "key", "numbers", "pages", "pdf", "ppt", "pptx", "txt", "xls", "xlsx"]);
const VIDEO_EXTENSIONS = new Set(["mov", "mp4", "mpeg", "mpg", "webm"]);
const AUDIO_EXTENSIONS = new Set(["aac", "m4a", "mp3", "ogg", "wav", "weba"]);

function text(value, fallback = "") {
  return String(value ?? fallback).trim();
}

function numberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(text(value));
}

function extensionFor(name = "") {
  const match = /\.([a-z0-9]+)(?:[#?].*)?$/i.exec(text(name).toLowerCase());
  return match ? match[1] : "";
}

function nameFromUrl(value = "") {
  try {
    const url = new URL(value);
    const segment = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "");
    return segment || "attachment";
  } catch {
    return "attachment";
  }
}

export function inferMobileAttachmentKind({ contentType = "", name = "", pathname = "", url = "" } = {}) {
  const type = text(contentType).toLowerCase();
  const ext = extensionFor(name || pathname || url);
  if (type.startsWith("image/") || IMAGE_EXTENSIONS.has(ext)) return "image";
  if (type.startsWith("video/") || VIDEO_EXTENSIONS.has(ext)) return "video";
  if (type.startsWith("audio/") || AUDIO_EXTENSIONS.has(ext)) return "audio";
  if (type.includes("pdf") || DOCUMENT_EXTENSIONS.has(ext) || type.startsWith("text/")) return "document";
  if (type.includes("zip") || type.includes("archive")) return "archive";
  return "file";
}

export function mobileAttachmentIconSystemName(kind) {
  switch (kind) {
    case "image":
      return "photo";
    case "video":
      return "play.rectangle";
    case "audio":
      return "waveform";
    case "document":
      return "doc.text";
    case "archive":
      return "archivebox";
    default:
      return "paperclip";
  }
}

export function buildMobileAttachmentThumbnail(attachment = {}) {
  const kind = inferMobileAttachmentKind(attachment);
  const iconSystemName = mobileAttachmentIconSystemName(kind);
  const url = text(attachment.url);
  const previewable = kind === "image" && isHttpUrl(url);
  const variants = [
    {
      id: "icon",
      type: "symbol",
      systemName: iconSystemName,
      width: 48,
      height: 48,
    },
  ];

  if (previewable) {
    variants.push(
      { id: "small", type: "remoteImage", url, width: 160, height: 160 },
      { id: "medium", type: "remoteImage", url, width: 320, height: 320 },
      { id: "original", type: "remoteImage", url, width: null, height: null },
    );
  }

  return {
    kind,
    iconSystemName,
    isPreviewable: previewable,
    preferredVariantId: previewable ? "small" : "icon",
    variants,
  };
}

export function mapMobileAttachment(attachment, defaults = {}) {
  const source = typeof attachment === "string" ? { url: attachment } : attachment && typeof attachment === "object" ? attachment : {};
  const url = text(source.url);
  const pathname = text(source.pathname);
  const name = text(source.name) || (url ? nameFromUrl(url) : "") || (pathname ? pathname.split("/").pop() : "") || "attachment";
  const mapped = {
    ...defaults,
    id: text(source.id) || text(defaults.id) || `${text(defaults.columnKey, "file")}-${name}-${url || pathname}`,
    url: url || null,
    name,
    pathname: pathname || null,
    contentType: text(source.contentType) || text(source.type) || "application/octet-stream",
    size: numberOrNull(source.size),
    uploadedAt: text(source.uploadedAt) || null,
  };
  return {
    ...mapped,
    thumbnail: buildMobileAttachmentThumbnail(mapped),
  };
}

export function mapMobileAttachments(attachments, defaults = {}) {
  return (Array.isArray(attachments) ? attachments : []).map((attachment, index) =>
    mapMobileAttachment(attachment, {
      ...defaults,
      id: defaults.id ? `${defaults.id}-${index}` : undefined,
    }),
  );
}
