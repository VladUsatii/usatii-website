import "server-only";

const VERSION_TABLE = "app_runtime_schema_versions";

export async function isRuntimeSchemaCurrent(sql, schemaKey, version) {
  const tableRows = await sql`
    SELECT to_regclass(${`public.${VERSION_TABLE}`}) AS table_name
  `;
  if (!tableRows[0]?.table_name) return false;

  const rows = await sql`
    SELECT 1
    FROM app_runtime_schema_versions
    WHERE schema_key = ${schemaKey}
      AND version = ${version}
    LIMIT 1
  `;
  return rows.length > 0;
}

export async function markRuntimeSchemaCurrent(sql, schemaKey, version) {
  await sql`
    CREATE TABLE IF NOT EXISTS app_runtime_schema_versions (
      schema_key TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    INSERT INTO app_runtime_schema_versions (schema_key, version, updated_at)
    VALUES (${schemaKey}, ${version}, NOW())
    ON CONFLICT (schema_key)
    DO UPDATE SET
      version = EXCLUDED.version,
      updated_at = NOW()
  `;
}
