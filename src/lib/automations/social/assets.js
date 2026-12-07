import "server-only";
import { randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  getR2BucketName,
  getR2Client,
  getR2UploadSigningClient,
} from "@/lib/r2-storage";
import { fileInfo, readFileBytes } from "../takeoff/files";
import { problem } from "../definition";

const types = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
};
export const maxBytes = 64 * 1024 * 1024;
export function assetType(id) {
  if (
    typeof id !== "string" ||
    !/^(?:part-)?[a-f0-9-]{36}\.(jpg|jpeg|png|webp|mp4|mov|mp3|m4a)$/.test(id)
  )
    throw problem("Choose an uploaded social media file.");
  return types[id.split(".").pop()];
}
function object(actor, id) {
  assetType(id);
  return {
    Bucket: getR2BucketName(),
    Key: "automations/social/" + encodeURIComponent(actor.id) + "/" + id,
  };
}
export async function reserveAsset(actor, { name, size }) {
  const ext = String(name).toLowerCase().split(".").pop(),
    id = randomUUID() + "." + ext;
  const contentType = assetType(id);
  if (!Number.isSafeInteger(size) || size < 1 || size > maxBytes)
    throw problem("Choose a file up to 64 MB.");
  const command = new PutObjectCommand({
    ...object(actor, id),
    ContentType: contentType,
    ContentLength: size,
    IfNoneMatch: "*",
  });
  const url = await getSignedUrl(getR2UploadSigningClient(), command, {
    expiresIn: 900,
    signableHeaders: new Set([
      "content-type",
      "content-length",
      "if-none-match",
    ]),
  });
  return {
    id,
    url,
    headers: { "Content-Type": contentType, "If-None-Match": "*" },
  };
}
export async function loadAsset(actor, id) {
  assetType(id);
  if (id.startsWith("part-")) {
    const key = id.slice(5).split(".")[0];
    const file = await fileInfo(actor, key);
    if (
      !file.sha256 ||
      file.size_bytes > maxBytes ||
      !file.name.toLowerCase().endsWith("." + id.split(".").pop())
    )
      throw problem("The media upload is incomplete.");
    return readFileBytes(actor, key);
  }
  const response = await getR2Client().send(
    new GetObjectCommand(object(actor, id)),
  );
  if (!response.ContentLength || response.ContentLength > maxBytes)
    throw problem("The media file exceeds the size limit.");
  return Buffer.from(await response.Body.transformToByteArray());
}
export async function saveAsset(actor, bytes, ext) {
  const id = randomUUID() + "." + ext;
  await getR2Client().send(
    new PutObjectCommand({
      ...object(actor, id),
      ContentType: assetType(id),
      Body: bytes,
    }),
  );
  return id;
}
export function assetUrl(actor, id, download = false) {
  const command = new GetObjectCommand({
    ...object(actor, id),
    ...(download
      ? {
          ResponseContentDisposition:
            'attachment; filename="USATII-' + id + '"',
        }
      : {}),
  });
  return getSignedUrl(getR2UploadSigningClient(), command, { expiresIn: 3600 });
}
