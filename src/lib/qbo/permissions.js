import "server-only";

function activeRole(user) {
  const role = String(user?.role || "").trim().toLowerCase();
  const status = String(user?.status || "").trim().toLowerCase();
  return status === "active" ? role : "";
}

export function getQboPermissions({ user, capabilities = {} } = {}) {
  const role = activeRole(user);
  const isAdmin = role === "admin";
  const explicitLevel = String(capabilities?.accountingAccessLevel || "").toLowerCase();
  const canView = capabilities.pages ? Boolean(role && capabilities.pages.accounting?.view) : isAdmin || explicitLevel === "read" || explicitLevel === "full" || (!explicitLevel && Boolean(capabilities?.canUseAccounting));
  const canManage = capabilities.pages ? Boolean(role && capabilities.pages.accounting?.write) : isAdmin || explicitLevel === "full" || (!explicitLevel && Boolean(capabilities?.canUseAccounting));

  return {
    accessLevel: canManage ? "full" : canView ? "read" : "disabled",
    canView,
    canManageConnection: canManage,
    canRunSync: canManage,
    canReviewApprovals: canView,
    canApproveWriteback: canManage,
    canEditMappings: canManage,
  };
}
