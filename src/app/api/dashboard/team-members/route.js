import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { portalSql } from '@/lib/portal/database';
async function handleGET() {

  const { rows:items }=await portalSql`SELECT id::text,email,email AS name FROM portal_users WHERE role IN ('admin','employee') AND is_active ORDER BY email`;
  return Response.json({items});
}

export const GET = withPageAcl("/api/dashboard/team-members", "GET", handleGET);
