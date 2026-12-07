export const INVENTORY_PRINT_PRESET = {
  id: "brother-ql-1110nwbc-dk-1247",
  printerName: "Brother QL-1110NWBC",
  labelName: "DK-1247 4.07 x 6.4 in die-cut shipping label",
  labelWidthIn: 4.07,
  labelHeightIn: 6.4,
  labelWidthMm: 103.4,
  labelHeightMm: 162.6,
  qrSizeIn: 2.25,
  contentPaddingIn: 0.16,
  pageWidthCss: "4.07in",
  pageHeightCss: "6.4in",
  qrSizeCss: "2.25in",
  contentPaddingCss: "0.16in",
};

export const INVENTORY_PRINT_JOB_STORAGE_PREFIX = "__rb_inventory_print_job__:";

export function buildInventoryPrintJobId() {
  return `inventory-qr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function buildInventoryPrintJobStorageKey(jobId) {
  return `${INVENTORY_PRINT_JOB_STORAGE_PREFIX}${String(jobId || "").trim()}`;
}
