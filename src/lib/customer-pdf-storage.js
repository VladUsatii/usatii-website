import "server-only";
import { neon } from "@/lib/database";

// Keep each encoded query and response comfortably below the HTTP driver limit.
const chunkSize = 1024 * 1024;
export const isDatabasePdf = key => String(key).startsWith("pdf-db/customers/");
export const pdfStorage = key => isDatabasePdf(key) ? "postgres" : "cloudflare_r2";

export async function deleteDatabasePdf(key) {
  const sql = neon();
  await sql`DELETE FROM customer_pdf_chunks WHERE storage_key = ${key}`;
}

export async function writeDatabasePdf(key, body) {
  try {
    return await insertPdfChunks(key, body);
  } catch (cause) {
    throw Object.assign(new Error("Could not store the PDF. Your estimate is unchanged. Retry saving the document.", { cause }), { code: "PDF_STORAGE" });
  }
}

async function insertPdfChunks(key, body) {
  const sql = neon();
  const bytes = Buffer.from(body);
  const count = Math.ceil(bytes.length / chunkSize);
  if (!count) throw new Error("Empty customer PDF");
  await sql`CREATE TABLE IF NOT EXISTS customer_pdf_chunks (
    storage_key text NOT NULL, part integer NOT NULL, total integer NOT NULL,
    data bytea NOT NULL, PRIMARY KEY (storage_key, part)
  )`;
  // Keys are fresh UUIDs. A document is linked to its entry only after all parts succeed.
  let part = 0;
  try {
    for (; part < count; part++) {
      const data = bytes.subarray(part * chunkSize, (part + 1) * chunkSize).toString("base64");
      await sql`INSERT INTO customer_pdf_chunks (storage_key, part, total, data)
        VALUES (${key}, ${part}, ${count}, decode(${data}, 'base64'))`;
    }
    return key;
  } catch (error) {
    if (part) await deleteDatabasePdf(key).catch(() => {});
    throw error;
  }
}

export async function readDatabasePdf(key) {
  const sql = neon();
  const parts = [];
  let count = 1;
  for (let part = 0; part < count; part++) {
    const [row] = await sql`SELECT total, encode(data, 'base64') AS data FROM customer_pdf_chunks
      WHERE storage_key = ${key} AND part = ${part}`;
    if (!row || (part && count !== row.total)) {
      throw Object.assign(new Error("The saved PDF is incomplete or unavailable."), { code: "NOT_FOUND" });
    }
    count = row.total;
    parts.push(Buffer.from(row.data, "base64"));
  }
  return Buffer.concat(parts);
}
