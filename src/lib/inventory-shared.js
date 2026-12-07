export const INVENTORY_ACCESS_ROLE_OPTIONS = [
  { value: "none", label: "Default Employee Access", note: "Active employees automatically receive installer access unless elevated to manager." },
  { value: "installer", label: "Installer", note: "Can scan items, upload proof photos, and record field activity." },
  { value: "manager", label: "Manager", note: "Can manage projects, materials, labels, and all inventory workflows." },
];

export const INVENTORY_ACCESS_ROLE_SET = new Set(INVENTORY_ACCESS_ROLE_OPTIONS.map((option) => option.value));

export const INVENTORY_STATUS_OPTIONS = [
  { value: "pending", label: "Not Received" },
  { value: "checked_in", label: "Checked In" },
  { value: "checked_out", label: "Checked Out" },
  { value: "overstock", label: "Overstock" },
  { value: "return_pending", label: "Return Pending" },
  { value: "damaged", label: "Damaged" },
  { value: "wrong_item", label: "Wrong Item" },
];

export const INVENTORY_STATUS_SET = new Set(INVENTORY_STATUS_OPTIONS.map((option) => option.value));
export const INVENTORY_STATUS_LABELS = Object.fromEntries(
  INVENTORY_STATUS_OPTIONS.map((option) => [option.value, option.label]),
);

export const INVENTORY_STATUS_META = {
  pending: {
    label: "Not Received",
    classes: "border-amber-400/40 bg-amber-400/15 text-black",
  },
  checked_in: {
    label: "Checked In",
    classes: "border-emerald-400/40 bg-emerald-400/15 text-black",
  },
  checked_out: {
    label: "Checked Out",
    classes: "border-sky-400/40 bg-sky-400/15 text-black",
  },
  overstock: {
    label: "Overstock",
    classes: "border-cyan-400/40 bg-cyan-400/15 text-black",
  },
  return_pending: {
    label: "Return Pending",
    classes: "border-rose-400/40 bg-rose-400/15 text-black",
  },
  damaged: {
    label: "Damaged",
    classes: "border-rose-400/40 bg-rose-500/20 text-black",
  },
  wrong_item: {
    label: "Wrong Item",
    classes: "border-orange-400/40 bg-orange-400/15 text-black",
  },
};

export const INVENTORY_EVENT_OPTIONS = [
  {
    value: "check_in",
    label: "Delivery / Warehouse Check-In",
    note: "Use when material lands in the warehouse and becomes available.",
    statusAfter: "checked_in",
  },
  {
    value: "check_out",
    label: "Check Out / Leave Warehouse",
    note: "Use when material leaves the warehouse for a job.",
    statusAfter: "checked_out",
  },
  {
    value: "jobsite_check_in",
    label: "Arrived at Job",
    note: "Installer confirmation that the material reached the job site.",
    statusAfter: "checked_out",
  },
  {
    value: "excess_reported",
    label: "Excess / Backlogged",
    note: "Use when material is identified as excess and due back to the warehouse.",
    statusAfter: "checked_out",
  },
  {
    value: "overstock",
    label: "Overstock / Returned to Warehouse",
    note: "Use only when excess material physically returns to the warehouse.",
    statusAfter: "overstock",
  },
  {
    value: "return",
    label: "Return to Vendor",
    note: "Use when the item should leave Rebuildit possession and go back to the source.",
    statusAfter: "return_pending",
  },
  {
    value: "damaged",
    label: "Damaged Item",
    note: "Mark the item as damaged and not ready for installation.",
    statusAfter: "damaged",
  },
  {
    value: "wrong_item",
    label: "Wrong Item",
    note: "Mark the item as incorrect and not ready for installation.",
    statusAfter: "wrong_item",
  },
  {
    value: "missing_reported",
    label: "Missing Item",
    note: "Document that the item is missing without changing the current inventory status.",
    statusAfter: null,
  },
];

export const INVENTORY_EVENT_TYPE_SET = new Set(INVENTORY_EVENT_OPTIONS.map((option) => option.value));
export const INVENTORY_EVENT_LABELS = Object.fromEntries(
  INVENTORY_EVENT_OPTIONS.map((option) => [option.value, option.label]),
);
export const INVENTORY_EVENT_STATUS_AFTER = Object.fromEntries(
  INVENTORY_EVENT_OPTIONS.map((option) => [option.value, option.statusAfter]),
);

function toCount(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

export function normalizeInventoryAccessRole(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return INVENTORY_ACCESS_ROLE_SET.has(normalized) ? normalized : "none";
}

export function resolveEffectiveInventoryAccessRole({ role, isOwner = false, inventoryAccessRole } = {}) {
  const normalizedRole = String(role || "").trim().toLowerCase();
  const accessRole = normalizeInventoryAccessRole(inventoryAccessRole);

  if (normalizedRole === "admin" || isOwner) {
    return "manager";
  }

  // Inventory is intended to be available to the full active field team by default.
  if (normalizedRole === "employee") {
    return accessRole === "manager" ? "manager" : "installer";
  }

  return accessRole;
}

export function normalizeInventoryStatus(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return INVENTORY_STATUS_SET.has(normalized) ? normalized : "pending";
}

export function normalizeInventoryEventType(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return INVENTORY_EVENT_TYPE_SET.has(normalized) ? normalized : "";
}

export function getInventoryStatusMeta(value) {
  const status = normalizeInventoryStatus(value);
  return INVENTORY_STATUS_META[status] || INVENTORY_STATUS_META.pending;
}

export function buildInventoryCountSummary(rawCounts = {}) {
  const summary = {
    totalItems: toCount(rawCounts.totalItems),
    pendingCount: toCount(rawCounts.pendingCount),
    checkedInCount: toCount(rawCounts.checkedInCount),
    checkedOutCount: toCount(rawCounts.checkedOutCount),
    overstockCount: toCount(rawCounts.overstockCount),
    returnPendingCount: toCount(rawCounts.returnPendingCount),
    damagedCount: toCount(rawCounts.damagedCount),
    wrongItemCount: toCount(rawCounts.wrongItemCount),
  };

  summary.flaggedCount = summary.returnPendingCount + summary.damagedCount + summary.wrongItemCount;
  summary.notReadyCount = summary.pendingCount + summary.flaggedCount;
  summary.readyCount = Math.max(0, summary.totalItems - summary.notReadyCount);
  summary.isMaterialReady = summary.totalItems > 0 && summary.notReadyCount === 0;
  summary.hasIncompleteMaterials = summary.totalItems === 0 || summary.notReadyCount > 0;

  return summary;
}

export function formatInventoryProjectName(project = {}) {
  const poNumber = String(project?.poNumber || "").trim();
  const homeownerLastName = String(project?.homeownerLastName || "").trim();
  const projectCode = String(project?.projectCode || "").trim();

  if (poNumber && homeownerLastName) {
    return `PO ${poNumber} / ${homeownerLastName}`;
  }
  if (projectCode) return projectCode;
  if (poNumber) return `PO ${poNumber}`;
  if (homeownerLastName) return homeownerLastName;
  return "Inventory Project";
}
