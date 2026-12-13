import { directory, adminUser } from '@/lib/admin-staff';
import { isPortalOwner } from '@/lib/portal/owner';
import { requirePortalSession } from '@/lib/portal/auth';
import { portalSql } from '@/lib/portal/database';
export async function GET() {
  const {error,session}=await requirePortalSession('admin');
  if (error) return error;
  if(isPortalOwner(session)){
    await adminUser();
    const items=await directory();
    return Response.json({items, supervisors:items.filter(x=>x.status==='active').map(({id,name,email})=>({id,name,email}))});
  }
  const {rows:items}=await portalSql`SELECT id::text,email,email AS name,role,'active' AS status FROM portal_users WHERE is_active AND role='admin' ORDER BY email`;
  return Response.json({items});
}
