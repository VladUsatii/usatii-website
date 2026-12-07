import { portalDatabaseUrl } from '@/lib/portal/database';
import "server-only";

import { neon } from "@/lib/database";
import { playgroundContext } from "@/lib/playground/context";
import { isPushPreferenceKey, pushMuteKeys, pushPreferenceSections } from "./push-preference-catalog";

const defaultOffKeys = ["library_updates"];

let sql;
const schemas = new Map();

export async function ensurePushPreferenceSchema() {
  sql ??= neon(portalDatabaseUrl());
  const mode = playgroundContext()?.mode === "playground" ? "playground" : "company";
  if (!schemas.has(mode)) schemas.set(mode, sql.transaction(tx => [
    tx`SELECT pg_advisory_xact_lock(7324131)`,
    tx`CREATE TABLE IF NOT EXISTS mobile_push_mutes (
      principal_kind TEXT NOT NULL CHECK (principal_kind IN ('staff', 'installer')),
      principal_id BIGINT NOT NULL,
      preference_key TEXT NOT NULL,
      PRIMARY KEY (principal_kind, principal_id, preference_key)
    )`,
    tx`CREATE TABLE IF NOT EXISTS mobile_push_opt_ins (
      principal_kind TEXT NOT NULL CHECK (principal_kind IN ('staff', 'installer')),
      principal_id BIGINT NOT NULL,
      preference_key TEXT NOT NULL,
      PRIMARY KEY (principal_kind, principal_id, preference_key)
    )`,
  ]).catch(error => { schemas.delete(mode); throw error; }));
  await schemas.get(mode);
}

export async function readPushPreferences({ kind, id }) {
  await ensurePushPreferenceSchema();
  const rows = await sql`SELECT preference_key FROM mobile_push_mutes
    WHERE principal_kind = ${kind} AND principal_id = ${id}
    ORDER BY preference_key`;
  const optedIn = await sql`SELECT preference_key FROM mobile_push_opt_ins
    WHERE principal_kind = ${kind} AND principal_id = ${id}`;
  const enabled = new Set(optedIn.map(row => row.preference_key));
  const defaults = defaultOffKeys.filter(key => isPushPreferenceKey(kind, key) && !enabled.has(key));
  return { sections: pushPreferenceSections(kind), mutedKeys: [...new Set([...rows.map(row => row.preference_key), ...defaults])] };
}

export async function setPushPreference({ kind, id }, { key, enabled }) {
  if (!isPushPreferenceKey(kind, key) || typeof enabled !== "boolean") {
    throw Object.assign(new Error("Choose a notification preference from the current list."), { status: 400 });
  }
  await ensurePushPreferenceSchema();
  if (defaultOffKeys.includes(key)) {
    await sql.transaction(tx => enabled ? [
      tx`INSERT INTO mobile_push_opt_ins (principal_kind, principal_id, preference_key)
        VALUES (${kind}, ${id}, ${key}) ON CONFLICT DO NOTHING`,
      tx`DELETE FROM mobile_push_mutes WHERE principal_kind = ${kind} AND principal_id = ${id}
        AND preference_key = ${key}`,
    ] : [
      tx`DELETE FROM mobile_push_opt_ins WHERE principal_kind = ${kind} AND principal_id = ${id}
        AND preference_key = ${key}`,
      tx`INSERT INTO mobile_push_mutes (principal_kind, principal_id, preference_key)
        VALUES (${kind}, ${id}, ${key}) ON CONFLICT DO NOTHING`,
    ]);
    return readPushPreferences({ kind, id });
  }
  if (enabled) {
    await sql`DELETE FROM mobile_push_mutes WHERE principal_kind = ${kind} AND principal_id = ${id}
      AND preference_key = ${key}`;
  } else {
    await sql`INSERT INTO mobile_push_mutes (principal_kind, principal_id, preference_key)
      VALUES (${kind}, ${id}, ${key}) ON CONFLICT DO NOTHING`;
  }
  return readPushPreferences({ kind, id });
}

export async function isMobilePushMuted({ kind, id }, preference) {
  await ensurePushPreferenceSchema();
  const rows = await sql`SELECT 1 FROM mobile_push_mutes WHERE principal_kind = ${kind}
    AND principal_id = ${id} AND preference_key = ANY(${pushMuteKeys(preference)}::text[]) LIMIT 1`;
  if (rows.length > 0) return true;
  const type = preference[1];
  if (!defaultOffKeys.includes(type)) return false;
  const optedIn = await sql`SELECT 1 FROM mobile_push_opt_ins WHERE principal_kind = ${kind}
    AND principal_id = ${id} AND preference_key = ${type} LIMIT 1`;
  return optedIn.length === 0;
}
