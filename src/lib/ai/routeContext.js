import "server-only";

import { getAiPermissions } from "@/lib/ai/permissions";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";

export async function getAiRouteContext(request = null) {
  const session = await getActiveStaffSession();
  if (!session) {
    return {
      session: null,
      capabilities: null,
      permissions: {
        canAccess: false,
        canReadHistory: false,
        canSendMessage: false,
        canExport: false,
        canGiveFeedback: false,
      },
    };
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  return {
    session,
    capabilities,
    permissions: getAiPermissions({ user: session.user, capabilities }),
  };
}
