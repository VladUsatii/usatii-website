import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

let recordingClient = null;

export class CommunicationsRecordingConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "CommunicationsRecordingConfigError";
  }
}

function getRequiredEnv(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) {
    throw new CommunicationsRecordingConfigError(`Missing required recording storage environment variable: ${name}`);
  }
  return value;
}

function getRecordingStorageConfig() {
  const accountId = String(process.env.COMMUNICATIONS_RECORDINGS_R2_ACCOUNT_ID || process.env.R2_ACCOUNT_ID || "").trim();
  const accessKeyId = String(process.env.COMMUNICATIONS_RECORDINGS_R2_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(
    process.env.COMMUNICATIONS_RECORDINGS_R2_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY || "",
  ).trim();
  const bucket = String(process.env.COMMUNICATIONS_RECORDINGS_BUCKET || process.env.R2_BUCKET || "").trim();

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    throw new CommunicationsRecordingConfigError("Recording storage is not fully configured.");
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
  };
}

export function getCommunicationsRecordingClient() {
  if (recordingClient) {
    return recordingClient;
  }

  const { accountId, accessKeyId, secretAccessKey } = getRecordingStorageConfig();
  recordingClient = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return recordingClient;
}

export function getCommunicationsRecordingBucketName() {
  return getRecordingStorageConfig().bucket;
}

export function buildCommunicationsAudioObjectKey({ callSessionId, extension = "wav", now = new Date() } = {}) {
  const safeId = String(callSessionId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  const safeExtension = String(extension || "wav").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  if (!safeId) throw new Error("Call session id is required for a recording key.");
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `audio/calls/${year}/${month}/${day}/${safeId}.${safeExtension || "wav"}`;
}

export function buildVoicemailGreetingObjectKey({ inboxId, fileName = "greeting.mp3", now = new Date() } = {}) {
  const safeInboxId = String(inboxId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  const extension = String(fileName).split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "mp3";
  if (!safeInboxId) throw new Error("Inbox id is required for a greeting key.");
  return `audio/greetings/${safeInboxId}/${now.getTime()}-${Math.random().toString(36).slice(2, 10)}.${extension}`;
}

export async function createCommunicationsRecordingUploadUrl(objectKey, { contentType = "audio/wav", expiresIn = 900 } = {}) {
  const key = sanitizeObjectKey(objectKey);
  if (!key || !key.startsWith("audio/")) throw new Error("Invalid audio recording key.");
  return getSignedUrl(getCommunicationsRecordingClient(), new PutObjectCommand({
    Bucket: getCommunicationsRecordingBucketName(),
    Key: key,
    ContentType: contentType,
  }), { expiresIn: Math.max(60, Math.min(3600, Number(expiresIn) || 900)) });
}

export async function createCommunicationsRecordingPlaybackUrl(objectKey, { expiresIn = 300 } = {}) {
  const key = sanitizeObjectKey(objectKey);
  if (!key || !key.startsWith("audio/")) throw new Error("Invalid audio recording key.");
  return getSignedUrl(getCommunicationsRecordingClient(), new GetObjectCommand({
    Bucket: getCommunicationsRecordingBucketName(),
    Key: key,
    ResponseContentDisposition: "inline",
  }), { expiresIn: Math.max(60, Math.min(900, Number(expiresIn) || 300)) });
}

export async function headCommunicationsRecordingObject(objectKey) {
  return getCommunicationsRecordingClient().send(new HeadObjectCommand({
    Bucket: getCommunicationsRecordingBucketName(),
    Key: objectKey,
  }));
}

export async function deleteCommunicationsRecordingObject(objectKey) {
  const key = sanitizeObjectKey(objectKey);
  if (!key || !key.startsWith("audio/")) throw new Error("Invalid audio recording key.");
  await getCommunicationsRecordingClient().send(new DeleteObjectCommand({ Bucket: getCommunicationsRecordingBucketName(), Key: key }));
}

function sanitizeObjectKey(value) {
  const key = String(value || "").replace(/^\/+/, "").trim();
  if (!key || key === "." || key === "..") return null;
  if (key.includes("\\") || key.includes("\0") || key.split("/").some((segment) => segment === "..")) {
    return null;
  }
  return key;
}

export function isAbsoluteRecordingUrl(value) {
  return /^https?:\/\//i.test(String(value || "").trim());
}

export function normalizeRecordingObjectKey(recordingUrl) {
  const value = String(recordingUrl || "").trim();
  if (!value || isAbsoluteRecordingUrl(value)) {
    return null;
  }

  if (/^(s3|r2):\/\//i.test(value)) {
    const withoutProtocol = value.replace(/^(s3|r2):\/\//i, "");
    const slashIndex = withoutProtocol.indexOf("/");
    const key = slashIndex >= 0 ? withoutProtocol.slice(slashIndex + 1) : "";
    return sanitizeObjectKey(key);
  }

  return sanitizeObjectKey(value);
}

export async function fetchCommunicationsRecordingObject(objectKey, { range = "" } = {}) {
  const client = getCommunicationsRecordingClient();
  const bucket = getCommunicationsRecordingBucketName();

  return client.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      Range: String(range || "").trim() || undefined,
    }),
  );
}

export function toWebReadableStream(body) {
  if (!body) {
    return null;
  }

  if (typeof body.transformToWebStream === "function") {
    return body.transformToWebStream();
  }

  if (body instanceof Readable && typeof Readable.toWeb === "function") {
    return Readable.toWeb(body);
  }

  if (typeof body.getReader === "function") {
    return body;
  }

  return null;
}

export function isNoSuchRecordingObjectError(error) {
  if (!error || typeof error !== "object") {
    return false;
  }

  const name = String(error.name || "");
  const httpStatus = Number(error?.$metadata?.httpStatusCode);

  return name === "NoSuchKey" || name === "NotFound" || httpStatus === 404;
}
