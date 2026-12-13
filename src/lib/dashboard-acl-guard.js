import {pageForApiPath, actionForRequest, additionalPageRequirements} from './dashboard-acl-routes';
import { getActiveStaffSession } from './staff-session';
import { runWithDashboardAcl } from './dashboard-acl-context';
import { findStaffUserById, getStaffDashboardCapabilities } from './staff-users';
export function withPageAcl(_path, _method, handler) {
  return async (request,context) => {
    const session = await getActiveStaffSession();
    if (!session) return Response.json({error:{message:'Administrator sign-in required.'}},{status:401});
    const acl = {user:session.user,...getStaffDashboardCapabilities(session.user)};
    if (session.user.role !== 'admin') {
      const requirements = [[pageForApiPath(_path),actionForRequest(_method,_path)],...additionalPageRequirements(_path)];
      if (requirements.some(([page,action])=>!acl.pages[page]?.[action])) {
        return Response.json({error:{message:'Page access denied.'}},{status:403});
      }
    }
    return runWithDashboardAcl(acl,()=>handler(request,context));
  };
}

export async function assertPageAccess(actor,page,action='view') {
  const user=await findStaffUserById(actor?.id);
  const acl={user,...getStaffDashboardCapabilities(user)};
  if(!acl.pages[page]?.[action]) throw Object.assign(new Error('Page access denied.'),{status:403});
  return acl;
}
