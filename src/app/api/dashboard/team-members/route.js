import { requirePortalSession } from '@/lib/portal/auth';
import { portalSql } from '@/lib/portal/database';
export async function GET() {
  const { error }=await requirePortalSession('admin');
  if(error) return error;
  const { rows:items }=await portalSql`SELECT id::text,email,email AS name FROM portal_users WHERE role='admin' AND is_active ORDER BY email`;
  return Response.json({items});
}
