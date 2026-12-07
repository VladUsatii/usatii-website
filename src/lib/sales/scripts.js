import 'server-only';
import { randomUUID } from 'node:crypto';
import { neon } from "@/lib/database";
import { z } from 'zod';
import { ensureSalesSchema } from '@/lib/sales/store';
import { currentDashboardAcl } from '@/lib/dashboard-acl-context';
import { salesActor, readSalesBody, salesHandler } from '@/lib/sales/api';
import { canManageSalesScripts } from '@/lib/sales/permissions';

let ready;
const sqlClient = () => neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
async function ensureScripts() {
  if (!ready) ready = (async () => {
    await ensureSalesSchema();
    await sqlClient()`CREATE TABLE IF NOT EXISTS sales_scripts (
      id UUID PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
      meeting_type TEXT NOT NULL DEFAULT '', scoring_guidance TEXT NOT NULL DEFAULT '',
      archived BOOLEAN NOT NULL DEFAULT FALSE, version INTEGER NOT NULL DEFAULT 1,
      created_by BIGINT NOT NULL REFERENCES portal_users(id), updated_by BIGINT NOT NULL REFERENCES portal_users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
  })().catch(error => { ready = null; throw error; });
  return ready;
}
const fields = z.object({ title: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(50000), meetingType: z.string().trim().max(200).default(''), scoringGuidance: z.string().trim().max(20000).default('') });
const update = z.object({ id: z.uuid(), version: z.number().int().positive(), archived: z.boolean().optional(), ...fields.partial().shape });
function canManage(actor) { return canManageSalesScripts(actor, currentDashboardAcl()?.pages); }
export function scriptManagerActor() {
  const actor = salesActor({ write: true });
  if (!canManage(actor)) throw Object.assign(new Error('Sales script write access required.'), { status: 403 });
  return actor;
}
export const getSalesScripts = salesHandler(async () => {
  const actor = salesActor();
  await ensureScripts();
  const scripts = await sqlClient()`SELECT s.*, u.email AS updated_by_name FROM sales_scripts s JOIN portal_users u ON u.id=s.updated_by ORDER BY s.archived ASC,s.updated_at DESC`;
  return Response.json({ scripts, canManage: canManage(actor) });
});
export const createSalesScript = salesHandler(async request => {
  const actor = scriptManagerActor(), input = fields.parse(await readSalesBody(request));
  await ensureScripts();
  const [script] = await sqlClient()`INSERT INTO sales_scripts(id,title,body,meeting_type,scoring_guidance,created_by,updated_by)
    VALUES(${randomUUID()}::uuid,${input.title},${input.body},${input.meetingType},${input.scoringGuidance},${actor.id},${actor.id}) RETURNING *`;
  return Response.json({ script }, { status: 201 });
});
export const updateSalesScript = salesHandler(async request => {
  const actor = scriptManagerActor(), input = update.parse(await readSalesBody(request));
  await ensureScripts();
  const [script] = await sqlClient()`UPDATE sales_scripts SET title=COALESCE(${input.title ?? null},title),body=COALESCE(${input.body ?? null},body),
    meeting_type=COALESCE(${input.meetingType ?? null},meeting_type),scoring_guidance=COALESCE(${input.scoringGuidance ?? null},scoring_guidance),
    archived=COALESCE(${input.archived ?? null},archived),updated_by=${actor.id},updated_at=NOW(),version=version+1
    WHERE id=${input.id}::uuid AND version=${input.version} RETURNING *`;
  if (!script) throw Object.assign(new Error('This script changed. Reload it before saving.'), { status: 409 });
  return Response.json({ script });
});

export async function getSalesScript(id) {
  await ensureScripts();
  const [script] = await sqlClient()`SELECT * FROM sales_scripts WHERE id=${id}::uuid`;
  return script || null;
}
