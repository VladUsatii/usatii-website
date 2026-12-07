import "server-only";
import { neon } from "@/lib/database";
import { ensureLiveChatSchema } from "@/lib/live-chat";
import { ensureCustomersSchema } from "@/lib/customers-store";

let client;
let ready;
function sql() {
  return client ||= neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
}

async function ensureSchema() {
  if (!ready) ready = (async () => {
    await Promise.all([ensureLiveChatSchema(), ensureCustomersSchema()]);
    await sql()`CREATE TABLE IF NOT EXISTS live_chat_customers (
      conversation_id BIGINT PRIMARY KEY REFERENCES live_chat_conversations(id) ON DELETE CASCADE,
      customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  })().catch((error) => { ready = null; throw error; });
  return ready;
}

export async function getLiveChatCustomerId(conversationId) {
  if (!conversationId) return null;
  await ensureSchema();
  const [row] = await sql()`SELECT customer_id FROM live_chat_customers WHERE conversation_id = ${conversationId}`;
  return row ? String(row.customer_id) : null;
}

export async function convertLiveChatToCustomer(conversationId, actorId) {
  await ensureSchema();
  // Serialize conversions for this conversation. The following statement gets a
  // fresh READ COMMITTED snapshot after the lock, including any prior conversion.
  const [, rows] = await sql().transaction((tx) => [
    tx`SELECT id FROM live_chat_conversations WHERE id = ${conversationId} FOR UPDATE`,
    tx`WITH visitor AS (
      SELECT id, LEFT(TRIM(visitor_name), 180) AS name, LEFT(TRIM(visitor_phone), 60) AS phone
      FROM live_chat_conversations WHERE id = ${conversationId}
    ), existing AS (
      SELECT customer_id FROM live_chat_customers WHERE conversation_id = ${conversationId}
    ), created AS (
      INSERT INTO customers (name, phone, job_name, status, source, job_type, created_by_user_id)
      SELECT name, phone, LEFT(name || ' — Live Chat', 180), 'Lead', 'Live Chat', 'Other', ${actorId}
      FROM visitor WHERE name <> '' AND phone <> '' AND NOT EXISTS (SELECT 1 FROM existing)
      RETURNING id
    ), linked AS (
      INSERT INTO live_chat_customers (conversation_id, customer_id)
      SELECT ${conversationId}, id FROM created RETURNING customer_id
    ), logged AS (
      INSERT INTO customer_audit (customer_id, action, summary, actor_user_id, details)
      SELECT customer_id, 'customer.created', 'Created from Live Chat', ${actorId},
        jsonb_build_object('conversationId', ${conversationId}::text, 'source', 'Live Chat')
      FROM linked RETURNING customer_id
    )
    SELECT customer_id, TRUE AS created FROM logged
    UNION ALL SELECT customer_id, FALSE AS created FROM existing`,
  ], { isolationLevel: "ReadCommitted" });
  if (!rows.length) return null;
  return { customerId: String(rows[0].customer_id), created: rows[0].created };
}
