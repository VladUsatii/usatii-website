import "server-only";
import { neon } from "@/lib/database";

// The roster kind identifies a Timecard account. Tax classification comes from
// a payroll policy or a uniquely matched active record in the connected company.
export async function quickBooksWorkerClassification(kind, personId) {
  const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  try {
    const rows = await sql`
      WITH roster AS (
        SELECT 'employee' AS kind,id,email AS name,email FROM portal_users WHERE is_active AND role='admin'
      ), person AS (
        SELECT * FROM roster p WHERE kind=${kind} AND id=${personId}
          AND trim(email)<>'' AND NOT EXISTS (SELECT 1 FROM roster other
            WHERE (other.kind,other.id)<>(p.kind,p.id) AND lower(trim(other.email))=lower(trim(p.email)))
      )
      SELECT q.entity_type FROM qbo_raw_entities q JOIN person p
        ON lower(trim(q.payload_json->'PrimaryEmailAddr'->>'Address'))=lower(trim(p.email))
        AND lower(trim(p.name)) IN (lower(trim(q.display_name)),
          lower(trim(concat_ws(' ',q.payload_json->>'GivenName',q.payload_json->>'FamilyName'))))
      WHERE q.org_id='usatii' AND q.realm_id=(SELECT realm_id FROM qbo_connections
        WHERE org_id='usatii' AND status='connected' AND disconnected_at IS NULL ORDER BY updated_at DESC LIMIT 1)
        AND NOT q.deleted AND q.active IS DISTINCT FROM false
        AND (q.entity_type='Employee' OR (q.entity_type='Vendor' AND q.payload_json->>'Vendor1099'='true'))
      LIMIT 2`;
    if (rows.length === 1) return rows[0].entity_type === "Employee" ? "employee" : "contractor";
    return null;
  } catch (error) {
    if (error.code === "42P01") return null;
    throw error;
  }
}
