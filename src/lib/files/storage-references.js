import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
// Removing one attachment must never erase bytes still used by another feature.
export async function hasFileReferences(storageKey, { excludeLibraryId = null } = {}) {
  const sql = getWorkFlowSql();
  const [tables] = await sql`SELECT to_regclass('document_library_files') IS NOT NULL AS library,to_regclass('customer_entries') IS NOT NULL AS customers,to_regclass('work_flow.asset_versions') IS NOT NULL AS workflow`;
  if (tables?.library) { const rows = await sql`SELECT id FROM document_library_files WHERE storage_key=${storageKey} AND (${excludeLibraryId}::bigint IS NULL OR id<>${excludeLibraryId}::bigint) LIMIT 1`; if (rows.length) return true; }
  if (tables?.customers) { const rows = await sql`SELECT id FROM customer_entries WHERE storage_key=${storageKey} OR EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(metadata->'pdfVersions','[]'::jsonb)) version WHERE version->>'storageKey'=${storageKey}) LIMIT 1`; if (rows.length) return true; }
  if (tables?.workflow) { const rows = await sql`SELECT id FROM work_flow.asset_versions WHERE storage_key=${storageKey} LIMIT 1`; if (rows.length) return true; }
  return false;
}
