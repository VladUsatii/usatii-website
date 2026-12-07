import { isPortalOwner } from './portal/owner';
import { portalSql } from './portal/database';
import { getActiveStaffSession } from './staff-session';
import { runWithDashboardAcl } from './dashboard-acl-context';
import { getStaffDashboardCapabilities } from './staff-users';
export function withPageAcl(_path, _method, handler) {
  return async (request,context) => {
    const session = await getActiveStaffSession();
    if (!session) return Response.json({error:{message:'Administrator sign-in required.'}},{status:401});
    const acl = {user:session.user,...getStaffDashboardCapabilities(session.user)};
    return runWithDashboardAcl(acl,()=>handler(request,context));
  };
}

export async function assertPageAccess(actor,page,action='view') {
  const {rows:[user]}=await portalSql`SELECT id::text,email,email AS name,role,'active' AS status FROM portal_users WHERE id::text=${String(actor?.id || '')} AND is_active AND role='admin'`;
  const acl={user:user && {...user,isOwner:isPortalOwner(user)},...getStaffDashboardCapabilities(user)};
  if(!acl.pages[page]?.[action]) throw Object.assign(new Error('Page access denied.'),{status:403});
  return acl;
}
