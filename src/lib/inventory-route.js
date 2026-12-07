import "server-only";

import { getInventoryPermissions } from "@/lib/inventory-permissions";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";

export async function getInventoryRouteContext() {
  const session = await getActiveStaffSession();
  if (!session) {
    return {
      session: null,
      capabilities: null,
      permissions: {
        accessRole: "none",
        canRead: false,
        canManage: false,
        canProcess: false,
      },
    };
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getInventoryPermissions({
    user: session.user,
    capabilities,
  });

  return {
    session,
    capabilities,
    permissions,
  };
}
