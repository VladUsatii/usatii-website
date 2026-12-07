import "server-only";

export function getAiPermissions({ user, capabilities = {} } = {}) {
  const role = String(user?.role || "").trim().toLowerCase();
  const status = String(user?.status || "").trim().toLowerCase();
  const isActiveStaff = (role === "admin" || role === "employee") && status === "active";
  const canAccess = Boolean(isActiveStaff && capabilities?.canUseAi);

  return {
    canAccess,
    canUseInternetResearch: Boolean(canAccess && String(process.env.AI_INTERNET_RESEARCH_ENABLED || "false").toLowerCase() === "true"),
    canReadHistory: canAccess,
    canSendMessage: canAccess && (!capabilities.pages || capabilities.pages.ai?.write === true),
    canExport: canAccess,
    canGiveFeedback: canAccess && (!capabilities.pages || capabilities.pages.ai?.write === true),
  };
}
