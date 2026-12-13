import "server-only";

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@/lib/playground/storage";
import { getR2BucketName, getR2Client } from "@/lib/r2-storage";

export const ADMIN_MEDIA_MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 200;
const MAX_SEARCH_OBJECTS = 10_000;

export function normalizeAdminMediaKey(value, { allowEmpty = false } = {}) {
  const key = String(value ?? "").trim();
  if (!key && allowEmpty) return "";
  if (!key) throw new Error("An R2 object key is required.");
  if (key.length > 1024) throw new Error("The R2 object key is too long.");
  if (key.startsWith("/") || key.includes("\\") || key.includes("\0")) {
    throw new Error("Use a relative R2 key with forward slashes.");
  }
  const segments = key.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("The R2 object key contains an invalid path segment.");
  }
  return key;
}

export function normalizeAdminMediaPrefix(value) {
  const raw = String(value ?? "").trim().replace(/^\/+/, "");
  if (!raw) return "";
  const key = normalizeAdminMediaKey(raw.replace(/\/+$/, ""));
  return `${key}/`;
}

function encodeCopySource(bucket, key) {
  return `${encodeURIComponent(bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

function serializeObject(item) {
  return {
    key: item.Key,
    name: String(item.Key || "").split("/").pop() || item.Key,
    size: Number(item.Size || 0),
    lastModified: item.LastModified?.toISOString?.() || null,
    etag: String(item.ETag || "").replace(/^"|"$/g, ""),
    storageClass: item.StorageClass || null,
  };
}

export async function listAdminMediaObjects({ prefix = "", cursor = "", limit = DEFAULT_PAGE_SIZE, query = "" } = {}) {
  const client = getR2Client();
  const bucket = getR2BucketName();
  const normalizedPrefix = normalizeAdminMediaPrefix(prefix);
  const normalizedQuery = String(query || "").trim().toLowerCase();
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(limit) || DEFAULT_PAGE_SIZE));

  if (!normalizedQuery) {
    const result = await client.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: normalizedPrefix,
      Delimiter: "/",
      MaxKeys: pageSize,
      ContinuationToken: cursor || undefined,
    }));
    return {
      bucket,
      prefix: normalizedPrefix,
      folders: (result.CommonPrefixes || []).map(({ Prefix }) => ({
        key: Prefix,
        name: String(Prefix || "").slice(normalizedPrefix.length).replace(/\/$/, ""),
      })),
      objects: (result.Contents || []).filter((item) => item.Key !== normalizedPrefix).map(serializeObject),
      nextCursor: result.IsTruncated ? result.NextContinuationToken || "" : "",
      searchedObjects: null,
    };
  }

  const matches = [];
  let continuationToken = "";
  let scanned = 0;
  do {
    const result = await client.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: normalizedPrefix,
      MaxKeys: Math.min(1000, MAX_SEARCH_OBJECTS - scanned),
      ContinuationToken: continuationToken || undefined,
    }));
    const items = result.Contents || [];
    scanned += items.length;
    for (const item of items) {
      if (String(item.Key || "").toLowerCase().includes(normalizedQuery)) matches.push(serializeObject(item));
      if (matches.length >= pageSize) break;
    }
    continuationToken = result.IsTruncated ? result.NextContinuationToken || "" : "";
  } while (continuationToken && scanned < MAX_SEARCH_OBJECTS && matches.length < pageSize);

  return { bucket, prefix: normalizedPrefix, folders: [], objects: matches, nextCursor: "", searchedObjects: scanned };
}

export async function getAdminMediaObject(key) {
  const normalizedKey = normalizeAdminMediaKey(key);
  const client = getR2Client();
  const bucket = getR2BucketName();
  const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: normalizedKey }));
  const previewUrl = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: normalizedKey }), { expiresIn: 900 });
  const downloadUrl = await getSignedUrl(client, new GetObjectCommand({
    Bucket: bucket,
    Key: normalizedKey,
    ResponseContentDisposition: `attachment; filename="${normalizedKey.split("/").pop().replace(/["\\]/g, "_")}"`,
  }), { expiresIn: 900 });
  return {
    key: normalizedKey,
    name: normalizedKey.split("/").pop(),
    size: Number(result.ContentLength || 0),
    contentType: result.ContentType || "application/octet-stream",
    lastModified: result.LastModified?.toISOString?.() || null,
    etag: String(result.ETag || "").replace(/^"|"$/g, ""),
    cacheControl: result.CacheControl || "",
    metadata: result.Metadata || {},
    previewUrl,
    downloadUrl,
  };
}

async function adminMediaObjectExists(key) {
  try {
    await getR2Client().send(new HeadObjectCommand({ Bucket: getR2BucketName(), Key: key }));
    return true;
  } catch (error) {
    if (error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404) return false;
    throw error;
  }
}

export async function createAdminMediaUpload({ key, contentType, size, overwrite = false }) {
  const normalizedKey = normalizeAdminMediaKey(key);
  const normalizedSize = Number(size);
  if (!Number.isFinite(normalizedSize) || normalizedSize < 0 || normalizedSize > ADMIN_MEDIA_MAX_UPLOAD_BYTES) {
    throw new Error("Uploads must be 500 MB or smaller.");
  }
  const type = String(contentType || "application/octet-stream").slice(0, 255);
  const client = getR2Client();
  const bucket = getR2BucketName();
  if (!overwrite && await adminMediaObjectExists(normalizedKey)) {
    throw new Error("An object already exists at that key. Confirm replacement to overwrite it.");
  }
  const uploadUrl = await getSignedUrl(client, new PutObjectCommand({
    Bucket: bucket,
    Key: normalizedKey,
    ContentType: type,
    ContentLength: normalizedSize,
  }), { expiresIn: 900 });
  return { key: normalizedKey, uploadUrl, contentType: type, size: normalizedSize };
}

export async function verifyAdminMediaUpload({ key, size }) {
  const object = await getAdminMediaObject(key);
  if (Number.isFinite(Number(size)) && object.size !== Number(size)) throw new Error("The uploaded object size does not match.");
  return object;
}

export async function copyAdminMediaObject({ sourceKey, destinationKey, move = false, overwrite = false }) {
  const source = normalizeAdminMediaKey(sourceKey);
  const destination = normalizeAdminMediaKey(destinationKey);
  if (source === destination) throw new Error("Choose a different destination key.");
  const client = getR2Client();
  const bucket = getR2BucketName();
  await client.send(new HeadObjectCommand({ Bucket: bucket, Key: source }));
  if (!overwrite && await adminMediaObjectExists(destination)) {
    throw new Error("An object already exists at the destination. Confirm replacement to overwrite it.");
  }
  await client.send(new CopyObjectCommand({ Bucket: bucket, Key: destination, CopySource: encodeCopySource(bucket, source) }));
  await client.send(new HeadObjectCommand({ Bucket: bucket, Key: destination }));
  if (move) await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: source }));
  return { sourceKey: source, destinationKey: destination, moved: Boolean(move) };
}

export async function deleteAdminMediaObject(key) {
  const normalizedKey = normalizeAdminMediaKey(key);
  const client = getR2Client();
  const bucket = getR2BucketName();
  await client.send(new HeadObjectCommand({ Bucket: bucket, Key: normalizedKey }));
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: normalizedKey }));
  return { key: normalizedKey };
}
