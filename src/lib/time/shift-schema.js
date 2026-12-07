import { portalSql } from '@/lib/portal/database';

export async function ensureShiftSchema() {
  await portalSql`CREATE TABLE IF NOT EXISTS portal_time_entries (
    id UUID PRIMARY KEY, email TEXT NOT NULL, started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMPTZ, note TEXT NOT NULL DEFAULT ''
  )`;
  await portalSql`CREATE UNIQUE INDEX IF NOT EXISTS portal_time_entries_one_open
    ON portal_time_entries(email) WHERE ended_at IS NULL`;
}
