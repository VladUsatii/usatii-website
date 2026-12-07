import { requirePortalSession } from '@/lib/portal/auth';
import { portalSql } from '@/lib/portal/database';
export async function GET() {
  const {error}=await requirePortalSession('admin');
  if (error) return error;
  const {rows:items}=await portalSql`SELECT id::text,email,email AS name,role,'active' AS status FROM portal_users WHERE is_active AND role='admin' ORDER BY email`;
  return Response.json({items});
}
