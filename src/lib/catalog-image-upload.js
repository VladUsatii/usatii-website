import "server-only";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { put } from "@/lib/blob-storage";

export const MAX_CATALOG_IMAGE_BYTES = 4 * 1024 * 1024;
export const catalogImageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export async function uploadCatalogImage(bytes, type) {
  if (!bytes.length || bytes.length > MAX_CATALOG_IMAGE_BYTES || !catalogImageTypes.includes(type)) {
    throw Object.assign(new Error("Choose a JPEG, PNG, WebP, or GIF image under 4 MB."), { status: 400 });
  }
  let image;
  try {
    image = await sharp(bytes, { limitInputPixels: 40_000_000 })
      .rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
  } catch {
    throw Object.assign(new Error("This image could not be read."), { status: 400 });
  }
  try {
    const blob = await put(`catalog-image/${randomUUID()}.webp`, image, { access: "public", addRandomSuffix: false, contentType: "image/webp" });
    return { imageUrl: blob.url };
  } catch {
    throw Object.assign(new Error("Unable to upload this image. Try again."), { status: 503 });
  }
}
