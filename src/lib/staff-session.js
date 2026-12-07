import { isPortalOwner } from './portal/owner';
import { currentDashboardAcl } from './dashboard-acl-context';
import { getCurrentPortalSession } from './portal/auth';
export async function getActiveStaffSession() {
  const acl = currentDashboardAcl();
  if (acl?.user) return {user:acl.user};
  const session = await getCurrentPortalSession();
  if (session?.role !== 'admin') return null;
  const user = {
    id: String(session.userId),
    email: session.email,
    name: session.email,
    role: 'admin',
    status: 'active',
    isOwner: isPortalOwner(session),
  };
  return { user };
}
