import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const prefix = "data:image/webp;base64,";
const invalid = message => Object.assign(new Error(message), { code: "VALIDATION" });

// Store a bounded display image in the product's existing TEXT column. Never
// include its bytes in catalog JSON, estimates or agreement snapshots.
export function catalogPicturePath(id) {
  return `/api/dashboard/catalog/${id}/image`;
}

function usesNfcArtwork(row) {
  const label = [row.category, row.subcategory, row.name].join(" ").replace(/[^a-z0-9]+/gi, " ");
  return /\bnfc tools programming software\b/i.test(label);
}

export async function catalogPictureSource(row) {
  if (row.image_url || !usesNfcArtwork(row)) return row.image_url || "";
  const bytes = await readFile(path.join(process.cwd(), "public", "nfc-tools.webp"));
  return prefix + bytes.toString("base64");
}

export function catalogPictureUrl(row) {
  if (!row.image_url && usesNfcArtwork(row)) return catalogPicturePath(row.id);
  return row.image_url?.startsWith(prefix) ? catalogPicturePath(row.id) : row.image_url || "";
}

export function catalogPictureBytes(value) {
  return value?.startsWith(prefix) ? Buffer.from(value.slice(prefix.length), "base64") : null;
}

export async function catalogPictureForWrite(payload, id) {
  if (payload.picture === undefined) {
    if (payload.imageUrl === undefined || (id && payload.imageUrl === catalogPicturePath(id))) return null;
    const url = String(payload.imageUrl || "").trim();
    if (url && (!/^https:\/\//i.test(url) || url.length > 1000)) {
      throw invalid("Use an HTTPS picture link or choose a picture file.");
    }
    return url;
  }
  if (typeof payload.picture !== "string" || payload.picture.length > 4 * 1024 * 1024) {
    throw invalid("The picture is too large. Choose a smaller file.");
  }
  try {
    const image = sharp(Buffer.from(payload.picture, "base64"), { limitInputPixels: 40_000_000 });
    const { format } = await image.metadata();
    if (!["jpeg", "png", "gif", "webp"].includes(format)) throw invalid("Choose a JPG, PNG, GIF or WebP picture.");
    const bytes = await image.rotate().resize(960, 960, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 84 }).toBuffer();
    if (bytes.length > 1024 * 1024) throw invalid("Choose a smaller product picture.");
    return prefix + bytes.toString("base64");
  } catch (error) {
    if (error.code === "VALIDATION") throw error;
    throw invalid("Could not read this picture. Choose another file or remove it to save without a picture.");
  }
}
