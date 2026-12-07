import { ensureShiftSchema } from '@/lib/time/shift-schema';
import { requirePortalSession } from '@/lib/portal/auth';
import { portalSql } from '@/lib/portal/database';

async function access() {
  const auth = await requirePortalSession('admin');
  if (auth.error) return auth;
  await ensureShiftSchema();
  return auth;
}

export async function GET() {
  const { session, error } = await access();
  if (error) return error;
  const { rows } = await portalSql`SELECT * FROM portal_time_entries WHERE email=${session.email} ORDER BY started_at DESC`;
  return Response.json({ entries: rows });
}

export async function POST(request) {
  const { session, error } = await access();
  if (error) return error;
  const input = await request.json().catch(() => null);
  if (input?.action === 'start') {
    const result = await portalSql`INSERT INTO portal_time_entries (id,email) VALUES (${crypto.randomUUID()},${session.email}) ON CONFLICT DO NOTHING RETURNING id`;
    return Response.json({ changed: Boolean(result.rowCount) });
  }
  if (input?.action === 'stop' && typeof input.id === 'string') {
    const result = await portalSql`UPDATE portal_time_entries SET ended_at=NOW(),note=${String(input.note || '').slice(0,2000)}
      WHERE id::text=${input.id} AND email=${session.email} AND ended_at IS NULL RETURNING id`;
    return Response.json({ changed: Boolean(result.rowCount) });
  }
  return Response.json({ error: 'Invalid clock action.' }, { status: 400 });
}
