import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { playgroundContext } from "@/lib/playground/context";
import { getR2BucketName, getR2Client, getR2UploadSigningClient } from "@/lib/r2-storage";
import { problem } from "../definition";

export const chunkSize = 1024 * 1024;
const maxSize = 256 * chunkSize;
const schemaByWorkspace = new Map();

async function database() {
  const sql = getWorkFlowSql();
  const workspace = playgroundContext()?.mode || "company";
  if (!schemaByWorkspace.has(workspace)) {
    schemaByWorkspace.set(workspace, ensureFileSchema(sql).catch((error) => {
      schemaByWorkspace.delete(workspace);
      throw error;
    }));
  }
  await schemaByWorkspace.get(workspace);
  return sql;
}

async function ensureFileSchema(sql) {
  await sql`CREATE TABLE IF NOT EXISTS automation_takeoff_files (
    id uuid PRIMARY KEY, owner_id text NOT NULL, name text NOT NULL, size_bytes integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), sha256 text)`;
  await sql`CREATE TABLE IF NOT EXISTS automation_takeoff_parts (
    file_id uuid NOT NULL REFERENCES automation_takeoff_files(id) ON DELETE CASCADE,
    part integer NOT NULL, bytes bytea NOT NULL, PRIMARY KEY(file_id,part))`;
  await sql`ALTER TABLE automation_takeoff_files ADD COLUMN IF NOT EXISTS object_key text`;
}

export async function reserveFile(actor, name, size, { directUpload = false, social = false } = {}) {
  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > maxSize ||
    typeof name !== "string" ||
    !(social ? /\.(jpg|jpeg|png|webp|mp4|mov|mp3|m4a)$/i : /\.(pdf|xlsx)$/i).test(name)
  )
    throw problem(social ? "Choose a supported social media file." : "Choose a PDF or Excel workbook up to 256 MB.");
  const sql = await database();
  const id = randomUUID();
  const useR2 = directUpload && process.env.TAKEOFF_DIRECT_UPLOADS === "1" && playgroundContext()?.mode !== "playground";
  if (!useR2) {
    await sql`INSERT INTO automation_takeoff_files(id,owner_id,name,size_bytes) VALUES(${id},${String(actor.id)},${name.slice(0, 240)},${size})`;
    return { id, chunkSize };
  }

  const objectKey = `takeoff/uploads/${id}`;
  const contentType = name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const url = await getSignedUrl(getR2UploadSigningClient(), new PutObjectCommand({
    Bucket: getR2BucketName(),
    Key: objectKey,
    ContentType: contentType,
    ContentLength: size,
    IfNoneMatch: "*",
  }), { expiresIn: 600, signableHeaders: new Set(["content-type", "content-length", "if-none-match"]) });
  await sql`INSERT INTO automation_takeoff_files(id,owner_id,name,size_bytes,object_key)
    VALUES(${id},${String(actor.id)},${name.slice(0, 240)},${size},${objectKey})`;
  return { id, upload: { url, headers: { "Content-Type": contentType, "If-None-Match": "*" } } };
}
export async function fileInfo(actor, id) {
  if (!/^[a-f0-9-]{36}$/i.test(id || ""))
    throw problem("Choose an uploaded plan.");
  const sql = await database();
  const [file] =
    await sql`SELECT id,name,size_bytes,sha256,object_key FROM automation_takeoff_files WHERE id=${id} AND owner_id=${String(actor.id)}`;
  if (!file) throw problem("File is unavailable.", 404);
  return file;
}
export async function writePart(actor, id, part, bytes) {
  const file = await fileInfo(actor, id);
  if (
    file.object_key ||
    !Number.isInteger(part) ||
    part < 0 ||
    bytes.length !== Math.min(chunkSize, file.size_bytes - part * chunkSize) ||
    !bytes.length
  )
    throw problem("Invalid upload chunk.");
  await getWorkFlowSql()`INSERT INTO automation_takeoff_parts(file_id,part,bytes) VALUES(${id},${part},decode(${bytes.toString("base64")},'base64')) ON CONFLICT DO NOTHING`;
}
export async function readFileBytes(actor, id) {
  return loadFileBytes(await fileInfo(actor, id));
}

async function loadFileBytes(file) {
  if (file.object_key) {
    const result = await getR2Client().send(new GetObjectCommand({ Bucket: getR2BucketName(), Key: file.object_key }));
    if (!result.Body || result.ContentLength !== file.size_bytes) throw problem("The upload is incomplete.");
    return Buffer.from(await result.Body.transformToByteArray());
  }
  const chunks = [];
  const { id } = file;
  for (let part = 0; part < Math.ceil(file.size_bytes / chunkSize); part += 4) {
    const rows =
      await getWorkFlowSql()`SELECT encode(bytes,'base64') AS data FROM automation_takeoff_parts WHERE file_id=${id} AND part BETWEEN ${part} AND ${part + 3} ORDER BY part`;
    chunks.push(...rows.map((row) => Buffer.from(row.data, "base64")));
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.length !== file.size_bytes)
    throw problem("The upload is incomplete.");
  return bytes;
}
export async function finishFile(actor, id) {
  const { object_key, ...file } = await fileInfo(actor, id);
  if (file.sha256) return file;
  const bytes = await loadFileBytes({ ...file, object_key }),
    sha = createHash("sha256").update(bytes).digest("hex");
  if (
    /\.pdf$/i.test(file.name) &&
    !bytes.subarray(0, 1024).includes(Buffer.from("%PDF-"))
  )
    throw problem("The file is not a PDF.");
  await getWorkFlowSql()`UPDATE automation_takeoff_files SET sha256=${sha} WHERE id=${id}`;
  return { ...file, sha256: sha };
}
