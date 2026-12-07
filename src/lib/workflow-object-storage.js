import "server-only";

import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getR2BucketName, getR2Client } from "@/lib/r2-storage";

function normalizedKey(value, { sharedRead = false } = {}) {
  const key = String(value || "").trim().replaceAll("\\", "/");
  const allowedPrefix = key.startsWith("work-flow/") || sharedRead && ["library/", "customers/"].some(prefix=>key.startsWith(prefix));
  if (!allowedPrefix || key.includes("\0") || key.split("/").some((part) => !part || part === "." || part === "..")) {
    throw Object.assign(new Error("Invalid Work Flow object key."), { code: "VALIDATION_FAILED", status: 400 });
  }
  return key;
}

export async function putWorkFlowObject(pathname, body, { contentType = "application/octet-stream" } = {}) {
  const key = normalizedKey(pathname);
  await getR2Client().send(new PutObjectCommand({
    Bucket: getR2BucketName(),
    Key: key,
    Body: body,
    ContentType: contentType,
  }));
  return { pathname: key, url: null, contentType };
}

export async function getWorkFlowObject(pathname) {
  // The caller authorizes the linked asset before reading another feature’s object.
  // Writes and deletions remain confined to the Work Flow namespace.
  const key = normalizedKey(pathname, { sharedRead: true });
  return getR2Client().send(new GetObjectCommand({ Bucket: getR2BucketName(), Key: key }));
}

export async function deleteWorkFlowObject(pathname) {
  if (!pathname) return;
  const key = normalizedKey(pathname);
  await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key: key }));
}

export function toWorkFlowWebReadableStream(body) {
  if (!body) return null;
  if (body instanceof ReadableStream) return body;
  if (typeof body.transformToWebStream === "function") return body.transformToWebStream();
  if (body instanceof Readable || typeof body.pipe === "function") return Readable.toWeb(body);
  return null;
}
