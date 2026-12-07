import { playgroundContext } from "@/lib/playground/context";
import { playgroundS3Client } from "@/lib/playground/storage";
import "server-only";

import { S3Client } from "@aws-sdk/client-s3";

let r2Client = null;
let r2UploadSigningClient = null;

export class R2ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "R2ConfigError";
  }
}

function requiredEnv(name) {
  const value = String(process.env[name] || "").trim();
  if (!value) throw new R2ConfigError(`Missing required R2 environment variable: ${name}`);
  return value;
}

export function getR2Config() {
  if (playgroundContext()?.mode === "playground") return { bucket: "playground", accountId: "playground", accessKeyId: "playground", secretAccessKey: "playground" };
  const bucket = requiredEnv("USATII_WORK_R2_BUCKET");
  if (!bucket) throw new R2ConfigError("Missing R2 bucket name.");

  return {
    accountId: requiredEnv("R2_ACCOUNT_ID"),
    accessKeyId: requiredEnv("R2_ACCESS_KEY_ID"),
    secretAccessKey: requiredEnv("R2_SECRET_ACCESS_KEY"),
    bucket,
  };
}

export function getR2BucketName() {
  return getR2Config().bucket;
}

function createR2Client(requestChecksumCalculation) {
  const { accountId, accessKeyId, secretAccessKey } = getR2Config();
  return new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    ...(requestChecksumCalculation ? { requestChecksumCalculation } : {}),
    credentials: { accessKeyId, secretAccessKey },
  });
}

export function getR2Client() {
  if (playgroundContext()?.mode === "playground") return playgroundS3Client;
  if (!r2Client) r2Client = createR2Client();
  return r2Client;
}

export function getR2UploadSigningClient() {
  if (playgroundContext()?.mode === "playground") return playgroundS3Client;
  // Presigning has no body: an SDK checksum here would describe an empty file.
  if (!r2UploadSigningClient) r2UploadSigningClient = createR2Client("WHEN_REQUIRED");
  return r2UploadSigningClient;
}
