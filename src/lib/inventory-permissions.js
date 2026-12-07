import { resolveEffectiveInventoryAccessRole } from "@/lib/inventory-shared";

function normalizeRole(role) {
  return String(role || "").trim().toLowerCase();
}

function normalizeStatus(status) {
  return String(status || "").trim().toLowerCase();
}

function isActiveStaffUser(user) {
  const role = normalizeRole(user?.role);
  const status = normalizeStatus(user?.status);
  return (role === "admin" || role === "employee") && status === "active";
}

export function getInventoryPermissions({ user, capabilities = {} } = {}) {
  if (!isActiveStaffUser(user)) {
    return {
      accessRole: "none",
      canRead: false,
      canManage: false,
      canProcess: false,
    };
  }

  if (capabilities.pages) {
    const page = capabilities.pages.inventory;
    return { accessRole: capabilities.inventoryAccessRole, canRead: Boolean(page?.view), canManage: Boolean(page?.write && capabilities.canManageInventory), canProcess: Boolean(page?.write) };
  }

  const normalizedRole = normalizeRole(user?.role);
  if (normalizedRole === "admin" || user?.isOwner) {
    return {
      accessRole: "manager",
      canRead: true,
      canManage: true,
      canProcess: true,
    };
  }

  const accessRole = resolveEffectiveInventoryAccessRole({
    role: normalizedRole,
    isOwner: user?.isOwner,
    inventoryAccessRole: capabilities?.inventoryAccessRole,
  });
  const canRead = accessRole === "installer" || accessRole === "manager";
  const canManage = accessRole === "manager";
  const canProcess = accessRole === "installer" || accessRole === "manager";

  return {
    accessRole,
    canRead,
    canManage,
    canProcess,
  };
}
