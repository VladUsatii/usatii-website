import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getSignedUrl as nativeSignedUrl } from "@aws-sdk/s3-request-presigner";
import { neon } from "@neondatabase/serverless";
import { playgroundContext, playgroundDatabaseURL } from "@/lib/playground/context";
let sql, ready;
async function database() {
  sql ||= neon(playgroundDatabaseURL());
  ready ||= sql`CREATE TABLE IF NOT EXISTS playground_objects (object_key TEXT PRIMARY KEY,content_type TEXT NOT NULL,body_base64 TEXT NOT NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`.catch(error => { ready = null; throw error; });
  await ready;
  await sql`CREATE TABLE IF NOT EXISTS playground_object_chunks (object_key TEXT NOT NULL,generation TEXT NOT NULL,chunk_index INTEGER NOT NULL,body_base64 TEXT NOT NULL,PRIMARY KEY(object_key,generation,chunk_index))`;
  return sql;
}
function storedSize(value) { return value.startsWith('@chunks:') ? Number(value.split(':')[2]) : Buffer.byteLength(value,'base64'); }
function secret() { const value = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || process.env.AUTHJS_SECRET; if (!value) throw new Error("A signing secret is required for Playground files."); return value; }
function tokenFor(key, method, expires, userId) { return createHmac("sha256", secret()).update(JSON.stringify([key,method,expires,String(userId)])).digest("hex"); }
export function verifyPlaygroundObjectToken({ key, method, expires, userId, token }) {
  if (!Number.isSafeInteger(expires) || expires < Date.now() || expires > Date.now() + 3600000 || !/^[a-f0-9]{64}$/.test(token || "")) return false;
  return timingSafeEqual(Buffer.from(token,"hex"),Buffer.from(tokenFor(key,method,expires,userId),"hex"));
}
export function playgroundObjectURL(command, expiresIn = 300) {
  const context = playgroundContext(); if (context?.mode !== "playground" || !context.user?.id) throw new Error("A Playground session is required.");
  const method = command.constructor.name === "PutObjectCommand" ? "PUT" : "GET";
  const key = String(command.input.Key); const expires = Date.now() + Math.min(3600, expiresIn) * 1000;
  const params = new URLSearchParams({ key, method, expires: String(expires), token: tokenFor(key,method,expires,context.user.id) });
  return `/api/dashboard/playground/object/?${params}`;
}
export async function getSignedUrl(client, command, options) {
  return playgroundContext()?.mode === "playground" ? playgroundObjectURL(command, options?.expiresIn) : nativeSignedUrl(client,command,options);
}
export const playgroundS3Client = {
  async send(command) {
    const db = await database(); const { Key: key, Body: body, ContentType: type } = command.input;
    const kind = command.constructor.name;
    if (kind === "ListObjectsV2Command") {
      const { Prefix: prefix = "", Delimiter: delimiter, ContinuationToken: cursor = "", MaxKeys = 1000 } = command.input;
      const rows = await db`SELECT object_key,content_type,body_base64,updated_at FROM playground_objects WHERE starts_with(object_key,${prefix}) ORDER BY object_key`;
      const entries = new Map();
      for (const row of rows) {
        const suffix = row.object_key.slice(prefix.length);
        const split = delimiter ? suffix.indexOf(delimiter) : -1;
        const name = split >= 0 ? prefix + suffix.slice(0, split + delimiter.length) : row.object_key;
        entries.set(name, split >= 0 ? { Prefix: name } : { Key: name, Size: storedSize(row.body_base64), LastModified: new Date(row.updated_at), ETag: '"playground"', StorageClass: "STANDARD" });
      }
      const remaining = [...entries].filter(([name]) => name > cursor);
      const page = remaining.slice(0,Math.max(1,Math.min(1000,Number(MaxKeys)||1000)));
      return { Contents: page.map(([,value])=>value).filter(value=>value.Key), CommonPrefixes: page.map(([,value])=>value).filter(value=>value.Prefix), KeyCount: page.length, IsTruncated: remaining.length > page.length, NextContinuationToken: remaining.length > page.length ? page.at(-1)[0] : undefined };
    }
    if (!key) throw new Error("An object key is required.");
    if (kind === "CopyObjectCommand") {
      const source = decodeURIComponent(String(command.input.CopySource).replace(/^\//,"").split("/").slice(1).join("/"));
      const rows = await db`INSERT INTO playground_objects(object_key,content_type,body_base64) SELECT ${key},content_type,body_base64 FROM playground_objects WHERE object_key=${source} ON CONFLICT(object_key) DO UPDATE SET content_type=EXCLUDED.content_type,body_base64=EXCLUDED.body_base64,updated_at=NOW() RETURNING updated_at`;
      if (!rows.length) throw Object.assign(new Error("Object not found."), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });
      await db`DELETE FROM playground_object_chunks WHERE object_key=${key}`;
      await db`INSERT INTO playground_object_chunks(object_key,generation,chunk_index,body_base64) SELECT ${key},generation,chunk_index,body_base64 FROM playground_object_chunks WHERE object_key=${source}`;
      return { CopyObjectResult: { ETag: '"playground"', LastModified: new Date(rows[0].updated_at) } };
    }
    if (!["PutObjectCommand","DeleteObjectCommand","HeadObjectCommand","GetObjectCommand"].includes(kind)) throw new Error(`Unsupported Playground storage command: ${kind}`);
    if (kind === "PutObjectCommand") {
      let bytes;
      if (typeof body === "string" || body instanceof Uint8Array) bytes = Buffer.from(body);
      else if (body?.[Symbol.asyncIterator]) { const parts = []; for await (const part of body) parts.push(Buffer.from(part)); bytes = Buffer.concat(parts); }
      else bytes = Buffer.from(await new Response(body).arrayBuffer());
      if (bytes.length > 500 * 1024 * 1024) throw new Error("Playground files must be at most 500 MB.");
      let stored=bytes.toString('base64');
      if(bytes.length > 2*1024*1024) {
        const generation=crypto.randomUUID(),chunkSize=2*1024*1024;
        try {
          for(let offset=0;offset<bytes.length;offset+=chunkSize)await db`INSERT INTO playground_object_chunks(object_key,generation,chunk_index,body_base64) VALUES(${key},${generation},${offset/chunkSize},${bytes.subarray(offset,offset+chunkSize).toString('base64')})`;
        } catch(error) {await db`DELETE FROM playground_object_chunks WHERE object_key=${key} AND generation=${generation}`;throw error;}
        stored=`@chunks:${generation}:${bytes.length}`;
      }
      await db`INSERT INTO playground_objects(object_key,content_type,body_base64) VALUES(${key},${type || 'application/octet-stream'},${stored}) ON CONFLICT(object_key) DO UPDATE SET content_type=EXCLUDED.content_type,body_base64=EXCLUDED.body_base64,updated_at=NOW()`;
      return { ETag: '"playground"' };
    }
    if (kind === "DeleteObjectCommand") { await db`DELETE FROM playground_objects WHERE object_key=${key}`; await db`DELETE FROM playground_object_chunks WHERE object_key=${key}`; return {}; }
    const [row] = await db`SELECT content_type,body_base64,updated_at FROM playground_objects WHERE object_key=${key}`;
    if (!row) throw Object.assign(new Error("Object not found."), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } });
    let bytes;
    if(row.body_base64.startsWith('@chunks:')) {
      const generation=row.body_base64.split(':')[1],parts=[];
      for(let index=0;index<Math.ceil(storedSize(row.body_base64)/(2*1024*1024));index+=8) {
        const chunks=await db`SELECT body_base64 FROM playground_object_chunks WHERE object_key=${key} AND generation=${generation} AND chunk_index>=${index} AND chunk_index<${index+8} ORDER BY chunk_index`;
        parts.push(...chunks.map(chunk=>Buffer.from(chunk.body_base64,'base64')));
      }
      bytes=Buffer.concat(parts);
      if(bytes.length!==storedSize(row.body_base64))throw new Error('Playground file is incomplete.');
    } else bytes=Buffer.from(row.body_base64,'base64');
    return { ContentType: row.content_type, ContentLength: bytes.length, LastModified: new Date(row.updated_at), ETag: '"playground"', Body: { transformToByteArray: async () => bytes, transformToString: async () => bytes.toString(), transformToWebStream: () => new Response(bytes).body, async *[Symbol.asyncIterator]() { yield bytes; } } };
  },
};
