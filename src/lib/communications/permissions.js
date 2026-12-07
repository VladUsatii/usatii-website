export const COMMUNICATIONS_WRITE_PERMISSION = "write_communications";

function normalizeRole(role) {
  return String(role || "").trim().toLowerCase();
}

function normalizeStatus(status) {
  return String(status || "").trim().toLowerCase();
}

export function isActiveStaffUser(user) {
  const role = normalizeRole(user?.role);
  const status = normalizeStatus(user?.status);
  return (role === "admin" || role === "employee") && status === "active";
}

export function getCommunicationsPermissions({ user, capabilities = {} } = {}) {
  const role = normalizeRole(user?.role);
  const active = isActiveStaffUser(user);
  const canRead = active && (capabilities.pages ? capabilities.pages.communications?.view === true : true);
  // Communications is a core employee function. Active staff need the normal
  // calling, messaging, contact, and recording workflow without requesting a
  // second ACL after their employee account has already been approved.
  const canWrite = canRead && (capabilities.pages ? capabilities.pages.communications?.write === true : true);
  const canManageInboxSettings = Boolean(canWrite && role === "admin");

  return {
    canRead,
    canWrite,
    canManageInboxSettings,
  };
}

export function canAccessCommunicationsInbox({ user, inbox } = {}) {
  if (!isActiveStaffUser(user) || !inbox) return false;
  if (normalizeRole(user?.role) === "admin" || user?.isOwner) return true;
  const assigned = Array.isArray(inbox?.assignedUserIds) ? inbox.assignedUserIds.map(String) : [];
  // Existing voice/manual inboxes retain legacy visibility. A personal text
  // DID with no assignee is admin-only so it cannot leak while staff setup is
  // incomplete.
  if (assigned.length === 0) return String(inbox?.provider || "").toLowerCase() !== "voipms" && String(inbox?.provider || "").toLowerCase() !== "quo";
  return assigned.includes(String(user?.id || ""));
}
