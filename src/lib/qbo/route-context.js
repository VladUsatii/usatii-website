import "server-only";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getQboPermissions } from "@/lib/qbo/permissions";

export async function getQboRouteContext() {
  const acl = currentDashboardAcl();
  const session = acl?.user ? { user: acl.user } : await getActiveStaffSession();
  if (!session) {
    return {
      session: null,
      capabilities: null,
      permissions: {
        canView: false,
        canManageConnection: false,
        canRunSync: false,
        canReviewApprovals: false,
        canApproveWriteback: false,
        canEditMappings: false,
      },
    };
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  return {
    session,
    capabilities,
    permissions: getQboPermissions({ user: session.user, capabilities }),
  };
}
