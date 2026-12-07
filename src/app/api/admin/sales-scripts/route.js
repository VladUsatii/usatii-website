import { portalSql } from '@/lib/portal/database';
import { requirePortalSession } from '@/lib/portal/auth';

async function access() {
  const auth = await requirePortalSession('admin');
  if (!auth.error) await portalSql`CREATE TABLE IF NOT EXISTS portal_sales_scripts (
    id UUID PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, meeting_type TEXT NOT NULL,
    scoring_guidance TEXT NOT NULL, updated_by_name TEXT NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW(),
    version INTEGER NOT NULL DEFAULT 1, archived BOOLEAN NOT NULL DEFAULT FALSE
  )`;
  return auth;
}

export async function GET() {
  const { error } = await access();
  if (error) return error;
  const { rows } = await portalSql`SELECT * FROM portal_sales_scripts ORDER BY archived, updated_at DESC`;
  return Response.json({ scripts: rows, canManage: true });
}

async function save(request) {
  const { session, error } = await access();
  if (error) return error;
  const fields = await request.json().catch(() => null);
  const update = request.method === 'PATCH';
  const archive = update && typeof fields?.archived === 'boolean';
  if (!fields || (!archive && Object.entries({title:200, body:50000, meetingType:200, scoringGuidance:20000}).some(([key, limit]) =>
    typeof fields[key] !== 'string' || fields[key].length > limit || (['title','body'].includes(key) && !fields[key].trim()))))
    return Response.json({ error: 'Check the script title, body and field lengths.' }, { status: 400 });
  if (update && (!Number.isInteger(fields.version) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(fields.id)))
    return Response.json({ error: 'Invalid script or version.' }, { status: 400 });
  let result;
  if (archive) result = await portalSql`UPDATE portal_sales_scripts SET archived=${fields.archived}, updated_by_name=${session.email},updated_at=NOW(),version=version+1 WHERE id=${fields.id} AND version=${fields.version} RETURNING *`;
  else if (update) result = await portalSql`UPDATE portal_sales_scripts SET title=${fields.title},body=${fields.body},meeting_type=${fields.meetingType},scoring_guidance=${fields.scoringGuidance},updated_by_name=${session.email},updated_at=NOW(),version=version+1 WHERE id=${fields.id} AND version=${fields.version} RETURNING *`;
  else result = await portalSql`INSERT INTO portal_sales_scripts(id,title,body,meeting_type,scoring_guidance,updated_by_name) VALUES(${crypto.randomUUID()},${fields.title},${fields.body},${fields.meetingType},${fields.scoringGuidance},${session.email}) RETURNING *`;
  if (!result.rows.length) return Response.json({ error: 'Script changed. Reload before saving.' }, {status:409});
  return Response.json({ script: result.rows[0] }, {status:update ? 200 : 201});
}

export { save as POST, save as PATCH };
