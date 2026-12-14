"use client";
import { requestedView } from "@/lib/dashboard-feature-search";
import SiteSelect from "@/components/ui/Selector";


import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  History,
  LoaderCircle,
  PackagePlus,
  Printer,
  RefreshCw,
  ScanLine,
  Search,
  ShieldCheck,
  Truck,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarcodeSvg } from "@/components/dashboard/inventory/BarcodeSvg";
import { buildInventoryUnitBarcode } from "@/lib/inventory-barcodes";
import { deleteDirectBlobUpload, directBlobUpload } from "@/lib/direct-blob-upload";
import { buildInventoryPrintJobId, buildInventoryPrintJobStorageKey } from "@/lib/inventory-print";
import {
  formatInventoryProjectName,
  getInventoryStatusMeta,
  INVENTORY_EVENT_OPTIONS,
} from "@/lib/inventory-shared";

const EMPTY_SUMMARY = {
  activeProjects: 0,
  totalItems: 0,
  checkedInCount: 0,
  checkedOutCount: 0,
  pendingCount: 0,
  overstockCount: 0,
  returnPendingCount: 0,
  damagedCount: 0,
  wrongItemCount: 0,
  incompleteProjectCount: 0,
  flaggedCount: 0,
};

const DEFAULT_SCAN_ACTION = "check_in";
const MONDAY_AUTO_SYNC_FRESHNESS_MS = 15 * 60 * 1000;
const TRACKED_MATERIALS_GRID = "min-w-[886px] grid-cols-[minmax(280px,1.6fr)_124px_110px_72px_180px_120px]";
const PROJECT_PICKER_GRID = "min-w-[1100px] grid-cols-[minmax(0,1.45fr)_150px_110px_70px_70px_70px_70px_150px_90px]";

function formatDateTime(value) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleString();
}

function shouldRetryScannerConstraints(error) {
  const normalizedName = String(error?.name || "").trim();
  return normalizedName === "OverconstrainedError" || normalizedName === "NotFoundError";
}

function formatScannerOpenError(error) {
  const normalizedName = String(error?.name || "").trim();

  if (normalizedName === "NotAllowedError" || normalizedName === "PermissionDeniedError") {
    return "Camera access is blocked on this device. Allow camera permission and try again.";
  }
  if (normalizedName === "NotReadableError" || normalizedName === "TrackStartError") {
    return "The camera is already in use by another app or browser tab.";
  }
  if (normalizedName === "NotFoundError" || normalizedName === "DevicesNotFoundError") {
    return "No usable camera was found on this device.";
  }
  if (normalizedName === "SecurityError") {
    return "Camera scanning requires a secure browser tab (HTTPS) with camera permission enabled.";
  }

  return String(error?.message || "Unable to start the camera scanner.");
}

function createItemDraft() {
  return {
    itemName: "",
    quantity: 1,
    sku: "",
    category: "",
    supplierName: "",
    manufacturerName: "",
    notes: "",
  };
}

function createActivityDraft() {
  return {
    eventType: DEFAULT_SCAN_ACTION,
    notes: "",
    files: [],
  };
}

function createIntegrationState() {
  return {
    monday: {
      configured: false,
      itemImportMode: "row_id_or_url",
    },
  };
}

function normalizeSourceFieldKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function listSourceFields(source) {
  return Array.isArray(source?.data?.fields) ? source.data.fields : [];
}

function findSourceField(source, keys = []) {
  const fields = listSourceFields(source);
  for (const key of keys) {
    const normalizedKey = normalizeSourceFieldKey(key);
    const match = fields.find((field) => normalizeSourceFieldKey(field?.key || field?.title) === normalizedKey && field?.text);
    if (match) return match;
  }
  return null;
}

function getSourceFieldValue(source, keys = []) {
  return String(findSourceField(source, keys)?.text || "").trim();
}

function getProjectStageLabel(project) {
  const stage = getSourceFieldValue(project?.source, ["jobstatus", "job status", "status"]);
  return stage || String(project?.source?.data?.group?.title || "").trim() || "Unknown Stage";
}

function getProjectDisplayName(project, fallback = "Linked project") {
  if (!project) return fallback;
  return project.displayName || formatInventoryProjectName(project) || project.projectCode || fallback;
}

function snapshotScanDraft(scanDraft, barcodeValue) {
  return {
    barcodeValue: String(barcodeValue || scanDraft?.barcodeValue || "").trim(),
    eventType: scanDraft?.eventType || DEFAULT_SCAN_ACTION,
    notes: scanDraft?.notes || "",
    files: Array.isArray(scanDraft?.files) ? [...scanDraft.files] : [],
  };
}

function getInventoryStatusTextClass(status) {
  switch (String(status || "").trim().toLowerCase()) {
    case "checked_in":
      return "text-emerald-700";
    case "checked_out":
      return "text-sky-700";
    case "overstock":
      return "text-cyan-700";
    case "return_pending":
      return "text-rose-700";
    case "damaged":
      return "text-rose-700";
    case "wrong_item":
      return "text-orange-700";
    case "pending":
    default:
      return "text-amber-700";
  }
}

function SourceValue({ value }) {
  if (!value) return <span className="text-slate-400">-</span>;
  const text = String(value);
  if (/^https?:\/\//i.test(text)) {
    return (
      <a href={text} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#B8903D] hover:text-slate-900">
        <ExternalLink className="h-3.5 w-3.5" />
        <span className="truncate">{text}</span>
      </a>
    );
  }
  return <span className="text-slate-900">{text}</span>;
}

function MondaySourceCard({ source, title = "Monday Source", compact = false }) {
  if (!source || source.system !== "monday") return null;

  const highlightedFields = [
    ["Monday Table", source.data?.group?.title],
    ["Project status", getSourceFieldValue(source, ["jobstatus"])],
    ["Description", getSourceFieldValue(source, ["description"])],
    ["Location", getSourceFieldValue(source, ["location"])],
    ["Qty", getSourceFieldValue(source, ["qty", "quantity"])],
    ["Material Cost", getSourceFieldValue(source, ["materialcost", "material"])],
    ["Date Ordered", getSourceFieldValue(source, ["dateordered"])],
    ["Date Delivered", getSourceFieldValue(source, ["datedelivered"])],
    ["Delivered", getSourceFieldValue(source, ["delivered"])],
    ["Link 1", getSourceFieldValue(source, ["link1"])],
    ["Link 2", getSourceFieldValue(source, ["link2"])],
  ].filter((entry) => entry[1]);

  const sourceUrl = source?.data?.url || "";

  return (
    <div className="overflow-x-auto border border-slate-300 bg-white">
      <div className="min-w-[620px]">
        <div className="grid grid-cols-[150px_minmax(0,1fr)] border-b border-slate-300 bg-slate-100 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-600">
          <div className="border-r border-slate-300 px-2.5 py-2">Source</div>
          <div className="flex items-center justify-between gap-3 px-2.5 py-2">
            <span>{title}</span>
            {sourceUrl ? (
              <a
                href={sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-700 hover:text-black"
              >
                <ExternalLink className="h-3 w-3" />
                Open
              </a>
            ) : null}
          </div>
        </div>
        {[
          ["Row", `#${source.sourceId}${source.parentSourceId && !compact ? ` / Parent ${source.parentSourceId}` : ""}`],
          ["Board", source.data?.board?.name || "Monday"],
          ["Last Sync", formatDateTime(source.lastSyncedAt)],
          ...highlightedFields,
        ].map(([label, value], index) => (
          <div
            key={`${label}-${index}`}
            className={`grid grid-cols-[150px_minmax(0,1fr)] text-xs text-slate-700 ${index > 0 ? "border-t border-slate-200" : ""}`}
          >
            <div className="border-r border-slate-200 bg-slate-50 px-2.5 py-2 font-medium text-slate-500">{label}</div>
            <div className="break-words px-2.5 py-2">
              <SourceValue value={value} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Panel({ eyebrow, title, titleMeta = null, description, actions = null, children, className = "", bodyClassName = "", compact = false }) {
  return (
    <section
      className={`border border-slate-300 bg-white ${
        compact ? "p-2.5 sm:p-3" : "p-3 sm:p-4"
      } ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {title ? (
            <div className="flex min-w-0 items-baseline gap-2">
              <h2 className="truncate text-sm font-semibold uppercase tracking-[0.08em] text-slate-900">{title}</h2>
              {titleMeta}
            </div>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <div className={`${compact ? "mt-2" : "mt-3"} ${bodyClassName}`}>{children}</div>
    </section>
  );
}

function StatusBadge({ status }) {
  const meta = getInventoryStatusMeta(status);
  return (
    <span className={`inline-flex min-h-7 items-center rounded-none border px-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] ${meta.classes}`}>
      {meta.label}
    </span>
  );
}

function PlainStatusText({ status, className = "" }) {
  const meta = getInventoryStatusMeta(status);
  return <span className={`text-[11px] font-medium ${getInventoryStatusTextClass(status)} ${className}`}>{meta.label}</span>;
}

function ItemCard({ item, active = false, onSelect = null, first = false }) {
  return (
    <button
      type="button"
      onClick={() => onSelect?.(item)}
      className={`grid w-full cursor-pointer ${TRACKED_MATERIALS_GRID} items-center gap-2 px-2.5 py-1.5 text-left text-[11px] transition ${
        first ? "" : "border-t border-slate-200 "
      } ${
        active
          ? "bg-[#F6EEDC]"
          : "bg-white hover:bg-[#FBF6EC]"
      }`}
    >
      <div className="min-w-0">
        <p className="truncate text-[12px] font-medium text-slate-900">{item?.itemName || "Inventory Item"}</p>
      </div>
      <div className="truncate text-slate-600">{item?.sku || "-"}</div>
      <div className="truncate text-slate-600">{item?.category || "-"}</div>
      <div className="text-slate-700">{item?.quantity || 1}</div>
      <div className="truncate font-mono tracking-[0.04em] text-slate-600">{item?.barcodeValue || "-"}</div>
      <div className="flex items-center justify-end">
        <PlainStatusText status={item?.currentStatus} className="text-right" />
      </div>
    </button>
  );
}

function MetricStrip({ items, columnsClassName = "md:grid-cols-3 xl:grid-cols-5" }) {
  return (
    <div className={`grid gap-px overflow-hidden border-x border-slate-300 bg-slate-200 ${columnsClassName}`}>
      {items.map((item) => (
        <div key={item.label} className="bg-white px-3 py-2">
          <p className="text-[10px] uppercase tracking-[0.16em] text-slate-500">{item.label}</p>
          <div className="mt-1.5 flex items-end justify-between gap-3">
            <p className="text-xl font-semibold tracking-tight text-slate-900">{Number(item.value || 0).toLocaleString()}</p>
            {item.note ? <p className="text-right text-[11px] text-slate-500">{item.note}</p> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

function LauncherButton({
  icon: Icon,
  label,
  title,
  onClick,
  disabled = false,
  busy = false,
  buttonClassName = "",
  iconClassName = "",
  showLabel = false,
  wrapperClassName = "",
}) {
  const tooltip = title || label || "";
  const visibleLabel = label || title || "";
  return (
    <span className={`group relative inline-flex ${showLabel ? "flex-col items-center gap-1.5 text-center" : ""} ${wrapperClassName}`}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={tooltip}
        className={`inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-[#D1B064] bg-[#FFF8E5] text-slate-950 transition hover:bg-[#F7EAC2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D1B064]/40 disabled:cursor-not-allowed disabled:opacity-45 ${buttonClassName}`}
      >
        <Icon className={`h-4 w-4 ${busy ? "animate-spin" : ""} ${iconClassName}`} />
      </button>
      {showLabel && visibleLabel ? (
        <span className="max-w-24 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-700">{visibleLabel}</span>
      ) : (
        <span
          role="tooltip"
          className="pointer-events-none absolute left-1/2 top-full z-[80] mt-2 -translate-x-1/2 translate-y-1 whitespace-nowrap border border-black bg-black px-2 py-1 text-[11px] font-medium leading-none text-white opacity-0 shadow-[0_8px_20px_rgba(0,0,0,0.18)] transition duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100"
        >
          {tooltip}
        </span>
      )}
    </span>
  );
}

function DisclosurePanel({
  eyebrow,
  title,
  titleMeta = null,
  description,
  actions = null,
  open = true,
  onToggle = null,
  children,
  className = "",
  bodyClassName = "",
  compact = false,
}) {
  return (
    <section
      className={`border border-slate-300 bg-white ${
        compact ? "" : ""
      } ${className}`}
    >
      <div className={`flex flex-wrap items-start justify-between gap-2 ${compact ? "px-2.5 py-2.5 sm:px-3" : "px-3 py-3 sm:px-4"}`}>
        <button
          type="button"
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
          aria-expanded={open}
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center border border-slate-300 bg-white text-slate-600">
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </span>
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-sm font-semibold uppercase tracking-[0.08em] text-slate-900">{title}</span>
            {titleMeta}
          </span>
        </button>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {open ? (
        <div className={`border-t border-slate-300 ${compact ? "px-2.5 py-2.5 sm:px-3" : "px-3 py-3 sm:px-4"} ${bodyClassName}`}>{children}</div>
      ) : null}
    </section>
  );
}

function ModalShell({
  open,
  onClose = null,
  eyebrow,
  title,
  description,
  children,
  wide = false,
  closable = true,
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/18 p-4 backdrop-blur-sm">
      <div
        className="absolute inset-0"
        onClick={() => {
          if (closable) onClose?.();
        }}
      />
      <div
        className={`relative z-10 w-full border border-slate-300 bg-white shadow-[0_28px_90px_rgba(148,163,184,0.22)] ${
          wide ? "max-w-5xl" : "max-w-3xl"
        }`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-300 px-3 py-3 sm:px-4">
          <div>
            {title ? <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-slate-900">{title}</h2> : null}
          </div>
          {closable ? (
            <LauncherButton icon={X} title="Close" onClick={() => onClose?.()} buttonClassName="h-10 w-10" />
          ) : null}
        </div>
        <div className="max-h-[82vh] overflow-y-auto px-3 py-3 sm:px-4 sm:py-4">{children}</div>
      </div>
    </div>
  );
}

function ActivityFeed({ entries, emptyText, showProjectName = false, compact = false }) {
  if (!entries.length) {
    return <p className={`border border-slate-300 bg-white text-slate-600 ${compact ? "px-3 py-3 text-xs" : "px-4 py-4 text-sm"}`}>{emptyText}</p>;
  }

  return (
    <div className="overflow-x-auto border border-slate-300 bg-white">
      <div className={`min-w-[760px] grid grid-cols-[132px_minmax(0,1.1fr)_minmax(0,1fr)_112px] border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-600 ${compact ? "" : ""}`}>
        <span>Date</span>
        <span>Activity</span>
        <span>{showProjectName ? "Project / User" : "Item / User"}</span>
        <span>Status</span>
      </div>
      {entries.map((entry, index) => (
        <div
          key={entry.id}
          className={`grid min-w-[760px] grid-cols-[132px_minmax(0,1.1fr)_minmax(0,1fr)_112px] gap-2 px-2.5 ${compact ? "py-1.5" : "py-2"} ${index > 0 ? "border-t border-slate-200" : ""}`}
        >
          <div className="text-[11px] text-slate-500">{formatDateTime(entry.createdAt)}</div>
          <div className="min-w-0">
            <p className={`${compact ? "text-[12px]" : "text-sm"} font-medium text-slate-900`}>{entry.activityLabel}</p>
            {entry.notes ? <p className="mt-0.5 text-[11px] leading-4 text-slate-700">{entry.notes}</p> : null}
            {entry.attachments?.length ? (
              <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1">
                {entry.attachments.map((attachment) => (
                  <a
                    key={`${entry.id}-${attachment.url}`}
                    href={attachment.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-[#B8903D] hover:text-slate-900"
                  >
                    <Upload className="h-3 w-3" />
                    {attachment.name || "Attachment"}
                  </a>
                ))}
              </div>
            ) : null}
          </div>
          <div className="min-w-0 text-[11px] text-slate-500">
            {showProjectName && entry.projectName ? <p className="truncate">{entry.projectName}</p> : null}
            {entry.itemName ? <p className="truncate text-slate-700">{entry.itemName}</p> : null}
            <p className="truncate">{entry.actorName || "Unknown user"}</p>
          </div>
          <div className="flex items-start justify-end">{entry.statusAfter ? <PlainStatusText status={entry.statusAfter} className="text-right" /> : null}</div>
        </div>
      ))}
    </div>
  );
}

async function parseJson(response) {
  return response.json().catch(() => ({}));
}

export function InventoryTab() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [submittingItem, setSubmittingItem] = useState(false);
  const [submittingItemEdit, setSubmittingItemEdit] = useState(false);
  const [submittingActivity, setSubmittingActivity] = useState(false);
  const [submittingScan, setSubmittingScan] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [error, setError] = useState("");
  const [permissions, setPermissions] = useState({
    accessRole: "none",
    canRead: false,
    canManage: false,
    canProcess: false,
  });
  const [integrations, setIntegrations] = useState(createIntegrationState);
  const [mondaySyncState, setMondaySyncState] = useState(null);
  const [summary, setSummary] = useState(EMPTY_SUMMARY);
  const [projects, setProjects] = useState([]);
  const [recentActivity, setRecentActivity] = useState([]);
  const [priorityItems, setPriorityItems] = useState({ backlog: [], overstock: [] });
  const [allItems, setAllItems] = useState([]);
  const [allItemsLoading, setAllItemsLoading] = useState(false);
  const [allItemsOpen, setAllItemsOpen] = useState(false);
  const [allItemsStatus, setAllItemsStatus] = useState("all");
  const [allItemsProject, setAllItemsProject] = useState("all");
  const [selectedProjectId, setSelectedProjectId] = useState(()=>typeof window==="undefined"?"":new URLSearchParams(location.search).get("inventoryProject")||"");
  const [projectDetail, setProjectDetail] = useState(null);
  const [selectedItemSelection, setSelectedItemSelection] = useState({
    id: "",
    barcodeValue: "",
  });
  const [itemFilter, setItemFilter] = useState("");
  const [projectStageFilter, setProjectStageFilter] = useState("all");
  const [projectSearch, setProjectSearch] = useState("");
  const [visibleProjectCount, setVisibleProjectCount] = useState(50);
  const [itemDraft, setItemDraft] = useState(createItemDraft);
  const [itemEditDraft, setItemEditDraft] = useState(createItemDraft);
  const [activityDraft, setActivityDraft] = useState(createActivityDraft);
  const [scanDraft, setScanDraft] = useState({
    barcodeValue: "",
    eventType: DEFAULT_SCAN_ACTION,
    notes: "",
    files: [],
  });
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerStatus, setScannerStatus] = useState("");
  const [scannerError, setScannerError] = useState("");
  const [syncingMonday, setSyncingMonday] = useState(false);
  const [lastScanResult, setLastScanResult] = useState(null);
  const [overviewOpen, setOverviewOpen] = useState(() => requestedView("inventory","inventoryView") === "overview");
  const [priorityOpen, setPriorityOpen] = useState({ backlog: false, overstock: false });
  const [projectPickerOpen, setProjectPickerOpen] = useState(() => requestedView("inventory","inventoryView") === "projects");
  const [scanWorkflowOpen, setScanWorkflowOpen] = useState(false);
  const [manualScanEntryOpen, setManualScanEntryOpen] = useState(false);
  const [scanReadyToProcess, setScanReadyToProcess] = useState(false);
  const [pendingCrossProjectScan, setPendingCrossProjectScan] = useState(null);
  const [activityModalOpen, setActivityModalOpen] = useState(() => requestedView("inventory","inventoryView") === "activity");
  const [itemWorkspaceOpen, setItemWorkspaceOpen] = useState(false);
  const [projectSnapshotOpen, setProjectSnapshotOpen] = useState(true);
  const [materialComposerOpen, setMaterialComposerOpen] = useState(false);
  const [itemDetailOpen, setItemDetailOpen] = useState(false);
  const [itemEditOpen, setItemEditOpen] = useState(false);
  const [itemActivityOpen, setItemActivityOpen] = useState(true);
  const [itemHistoryOpen, setItemHistoryOpen] = useState(false);
  const [projectTimelineOpen, setProjectTimelineOpen] = useState(false);
  const activityFileInputRef = useRef(null);
  const scanFileInputRef = useRef(null);
  const scannerVideoRef = useRef(null);
  const scannerControlsRef = useRef(null);
  const scannerResolvingRef = useRef(false);
  const initialMondaySyncStartedRef = useRef(false);

  const selectedProject = useMemo(() => {
    if (!selectedProjectId) return null;
    return projects.find((project) => String(project.id) === String(selectedProjectId)) || projectDetail?.project || null;
  }, [projectDetail?.project, projects, selectedProjectId]);

  const selectedItemId = selectedItemSelection.id;
  const selectedItemBarcodeValue = selectedItemSelection.barcodeValue;

  const selectedItem = useMemo(() => {
    if (!selectedProjectId) return null;
    const items = Array.isArray(projectDetail?.items) ? projectDetail.items : [];
    const normalizedItemId = String(selectedItemId || "").trim();
    const normalizedBarcodeValue = String(selectedItemBarcodeValue || "").trim();

    if (normalizedItemId && normalizedBarcodeValue) {
      const exactMatch = items.find(
        (item) =>
          String(item.id) === normalizedItemId &&
          String(item.barcodeValue || "") === normalizedBarcodeValue,
      );
      if (exactMatch) return exactMatch;
    }

    if (normalizedBarcodeValue) {
      const barcodeMatch = items.find((item) => String(item.barcodeValue || "") === normalizedBarcodeValue);
      if (barcodeMatch) return barcodeMatch;
    }

    if (normalizedItemId) {
      return items.find((item) => String(item.id) === normalizedItemId) || null;
    }

    return null;
  }, [projectDetail?.items, selectedItemBarcodeValue, selectedItemId, selectedProjectId]);

  const selectedProjectStage = useMemo(() => getProjectStageLabel(selectedProject), [selectedProject]);

  const filteredItems = useMemo(() => {
    const query = String(itemFilter || "").trim().toLowerCase();
    const items = Array.isArray(projectDetail?.items) ? projectDetail.items : [];
    if (!query) return items;

    return items.filter((item) => {
      const haystack = [item.itemName, item.sku, item.category, item.barcodeValue]
        .map((value) => String(value || "").toLowerCase())
        .join(" ");
      return haystack.includes(query);
    });
  }, [itemFilter, projectDetail?.items]);

  const selectedItemHistory = useMemo(() => {
    if (!selectedItem?.id || !Array.isArray(projectDetail?.activity)) return [];
    return projectDetail.activity.filter((entry) => String(entry.itemId || "") === String(selectedItem.id));
  }, [projectDetail?.activity, selectedItem?.id]);

  const availableProjectStages = useMemo(() => {
    return [...new Set(projects.map((project) => getProjectStageLabel(project)).filter(Boolean))].sort((left, right) =>
      left.localeCompare(right),
    );
  }, [projects]);

  const latestMondaySyncAt = useMemo(() => projects.reduce((latest, project) => {
    const timestamp = Date.parse(String(project?.source?.lastSyncedAt || ""));
    return Number.isFinite(timestamp) ? Math.max(latest, timestamp) : latest;
  }, 0), [projects]);

  const filteredProjectsForPicker = useMemo(() => {
    const query = projectSearch.trim().toLowerCase();
    return projects.filter((project) => {
      if (projectStageFilter !== "all" && getProjectStageLabel(project) !== projectStageFilter) return false;
      if (!query) return true;
      return [project.displayName, project.projectCode, project.poNumber, project.homeownerLastName]
        .some((value) => String(value || "").toLowerCase().includes(query));
    });
  }, [projectSearch, projectStageFilter, projects]);

  const visibleProjectsForPicker = useMemo(
    () => filteredProjectsForPicker.slice(0, visibleProjectCount),
    [filteredProjectsForPicker, visibleProjectCount],
  );

  const scannerSupported =
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  const syncItemEditDraft = useCallback((item) => {
    if (!item) {
      setItemEditDraft(createItemDraft());
      return;
    }

    setItemEditDraft({
      itemName: item.itemName || "",
      quantity: Number(item.unitCount || item.quantity || 1),
      sku: item.sku || "",
      category: item.category || "",
      supplierName: item.supplierName || "",
      manufacturerName: item.manufacturerName || "",
      notes: item.notes || "",
    });
  }, []);

  const loadBootstrap = useCallback(async ({ syncMonday = false } = {}) => {
    const query = syncMonday ? "?syncMonday=1" : "";
    const response = await fetch(`/api/dashboard/inventory/bootstrap${query}`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    const data = await parseJson(response);

    if (!response.ok) {
      throw new Error(String(data?.error || "Unable to load inventory dashboard."));
    }

    const nextProjects = Array.isArray(data?.projects) ? data.projects : [];
    const nextSelectedProjectId =
      nextProjects.some((project) => String(project.id) === String(selectedProjectId))
        ? selectedProjectId
        : "";

    setPermissions(data.permissions || { accessRole: "none", canRead: false, canManage: false, canProcess: false });
    setIntegrations(data.integrations || createIntegrationState());
    if (data.mondaySync) {
      initialMondaySyncStartedRef.current = true;
      setMondaySyncState(data.mondaySync);
      if (data.mondaySync.ok === false) {
        setError(String(data.mondaySync.error || "Unable to sync Monday inventory."));
      }
    }
    setSummary(data.summary || EMPTY_SUMMARY);
    setProjects(nextProjects);
    setRecentActivity(Array.isArray(data?.recentActivity) ? data.recentActivity : []);
    setPriorityItems({
      backlog: Array.isArray(data?.priorityItems?.backlog) ? data.priorityItems.backlog : [],
      overstock: Array.isArray(data?.priorityItems?.overstock) ? data.priorityItems.overstock : [],
    });
    setSelectedProjectId(String(nextSelectedProjectId || ""));

    return nextSelectedProjectId;
  }, [selectedProjectId]);

  const openAllItems = useCallback(async () => {
    setAllItemsOpen(true);
    setAllItemsLoading(true);
    try {
      const response = await fetch("/api/dashboard/inventory/items", { cache: "no-store", headers: { Accept: "application/json" } });
      const data = await parseJson(response);
      if (!response.ok) throw new Error(String(data?.error || "Unable to load inventory items."));
      setAllItems(Array.isArray(data?.items) ? data.items : []);
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load inventory items."));
    } finally {
      setAllItemsLoading(false);
    }
  }, []);

  const loadProjectDetail = useCallback(
    async (
      projectId,
      { itemIdToSelect = "", itemBarcodeToSelect = "", preserveSelectedItem = true, selectFirstItem = true } = {},
    ) => {
      const normalizedProjectId = String(projectId || "").trim();
      if (!normalizedProjectId) {
        setProjectDetail(null);
        setSelectedItemSelection({ id: "", barcodeValue: "" });
        return null;
      }

      setDetailLoading(true);
      try {
        const response = await fetch(`/api/dashboard/inventory/projects/${normalizedProjectId}`, {
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        const data = await parseJson(response);
        if (!response.ok) {
          throw new Error(String(data?.error || "Unable to load project detail."));
        }

        const detail = data.detail || null;
        setProjectDetail(detail);
        setSelectedItemSelection((currentSelection) => {
          const items = Array.isArray(detail?.items) ? detail.items : [];
          const requestedItemId = String(itemIdToSelect || "").trim();
          const requestedBarcodeValue = String(itemBarcodeToSelect || "").trim();
          let requestedItem = null;
          if (requestedItemId) {
            requestedItem = items.find(
              (item) =>
                String(item.id) === requestedItemId &&
                (!requestedBarcodeValue || String(item.barcodeValue || "") === requestedBarcodeValue),
            );
          } else if (requestedBarcodeValue) {
            requestedItem = items.find((item) => String(item.barcodeValue || "") === requestedBarcodeValue);
          }
          if (requestedItem) {
            return {
              id: String(requestedItem.id || ""),
              barcodeValue: String(requestedItem.barcodeValue || ""),
            };
          }

          const currentItemId = String(currentSelection?.id || "").trim();
          const currentBarcodeValue = String(currentSelection?.barcodeValue || "").trim();
          const currentItem = preserveSelectedItem && currentItemId
            ? items.find(
                (item) =>
                  String(item.id) === currentItemId &&
                  (!currentBarcodeValue || String(item.barcodeValue || "") === currentBarcodeValue),
              )
            : null;
          if (currentItem) {
            return {
              id: String(currentItem.id || ""),
              barcodeValue: String(currentItem.barcodeValue || ""),
            };
          }

          const firstItem = selectFirstItem ? items[0] : null;
          return {
            id: String(firstItem?.id || ""),
            barcodeValue: String(firstItem?.barcodeValue || ""),
          };
        });
        return detail;
      } finally {
        setDetailLoading(false);
      }
    },
    [],
  );

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    setError("");
    try {
      if (integrations?.monday?.autoSyncConfigured) {
        setSyncingMonday(true);
        try {
          const response = await fetch("/api/dashboard/inventory/sync/monday", {
            method: "POST",
            headers: { Accept: "application/json" },
          });
          const data = await parseJson(response);
          if (!response.ok) {
            throw new Error(String(data?.error || "Unable to sync Monday inventory."));
          }
          setMondaySyncState(data);
          const projectId = await loadBootstrap();
          if (projectId) {
            await loadProjectDetail(projectId);
          } else {
            setProjectDetail(null);
          }
        } finally {
          setSyncingMonday(false);
        }
      } else {
        const projectId = await loadBootstrap();
        if (projectId) {
          await loadProjectDetail(projectId);
        } else {
          setProjectDetail(null);
        }
      }
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to refresh inventory."));
    } finally {
      setRefreshing(false);
    }
  }, [integrations?.monday?.autoSyncConfigured, loadBootstrap, loadProjectDetail]);

  const openProjectWorkspace = useCallback(
    async (
      projectId,
      { itemIdToSelect = "", itemBarcodeToSelect = "", preserveSelectedItem = false, selectFirstItem = true } = {},
    ) => {
      const normalizedProjectId = String(projectId || "").trim();
      if (!normalizedProjectId) return null;

      setError("");
      setItemFilter("");
      setSelectedProjectId(normalizedProjectId);
      setProjectPickerOpen(false);
      setItemWorkspaceOpen(false);
      setScanReadyToProcess(false);
      setProjectDetail(null);
      setSelectedItemSelection({ id: "", barcodeValue: "" });
      const detail = await loadProjectDetail(normalizedProjectId, {
        itemIdToSelect,
        itemBarcodeToSelect,
        preserveSelectedItem,
        selectFirstItem,
      });
      return detail;
    },
    [loadProjectDetail],
  );

  const openMatchedScannedItem = useCallback(
    async (matchedItem, scanSnapshot) => {
      if (!matchedItem?.projectId || !matchedItem?.id) {
        throw new Error("The scanned QR code is missing its inventory item reference.");
      }

      const nextScanDraft = {
        eventType: scanSnapshot?.eventType || DEFAULT_SCAN_ACTION,
        notes: scanSnapshot?.notes || "",
        files: Array.isArray(scanSnapshot?.files) ? [...scanSnapshot.files] : [],
      };
      const normalizedBarcodeValue = String(matchedItem.barcodeValue || scanSnapshot?.barcodeValue || "").trim();

      setScannerStatus(`Matched QR ${normalizedBarcodeValue}. Opening item workspace...`);
      await openProjectWorkspace(matchedItem.projectId, {
        itemIdToSelect: matchedItem.id,
        itemBarcodeToSelect: matchedItem.barcodeValue,
        preserveSelectedItem: false,
      });
      setActivityDraft(nextScanDraft);
      setScanDraft({
        barcodeValue: "",
        eventType: nextScanDraft.eventType,
        notes: "",
        files: [],
      });
      if (scanFileInputRef.current) {
        scanFileInputRef.current.value = "";
      }
      setScanReadyToProcess(true);
      setItemDetailOpen(false);
      setItemActivityOpen(true);
      setItemHistoryOpen(false);
      setItemWorkspaceOpen(true);
      setScannerOpen(false);
      setScanWorkflowOpen(false);
      setScannerStatus(`Opened ${matchedItem.itemName || normalizedBarcodeValue}`);
      return matchedItem;
    },
    [openProjectWorkspace],
  );

  const openScannedItemWorkspace = useCallback(
    async (barcodeValue) => {
      const normalizedBarcodeValue = String(barcodeValue || "").trim();
      if (!normalizedBarcodeValue || scannerResolvingRef.current) return null;

      scannerResolvingRef.current = true;
      const scanSnapshot = snapshotScanDraft(scanDraft, normalizedBarcodeValue);
      setScanDraft((current) => ({
        ...current,
        barcodeValue: normalizedBarcodeValue,
      }));
      setScannerStatus(`Matched QR ${normalizedBarcodeValue}. Looking up item...`);
      setScannerError("");

      try {
        const response = await fetch(`/api/dashboard/inventory/items/lookup?code=${encodeURIComponent(normalizedBarcodeValue)}`, {
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
        const data = await parseJson(response);
        if (!response.ok) {
          throw new Error(String(data?.error || "Unable to find the scanned QR code."));
        }

        const matchedItem = data?.item || null;
        if (!matchedItem?.projectId || !matchedItem?.id) {
          throw new Error("The scanned QR code is missing its inventory item reference.");
        }

        const matchedProjectId = String(matchedItem.projectId || "").trim();
        const currentProjectId = String(selectedProjectId || "").trim();
        if (currentProjectId && matchedProjectId && matchedProjectId !== currentProjectId) {
          const targetProject = projects.find((project) => String(project.id) === matchedProjectId) || null;
          setPendingCrossProjectScan({
            item: matchedItem,
            scan: scanSnapshot,
            currentProjectName: getProjectDisplayName(selectedProject, "Current project"),
            targetProjectName: getProjectDisplayName(targetProject, "Another project"),
          });
          setScannerOpen(false);
          setScanWorkflowOpen(false);
          setScannerStatus("");
          return matchedItem;
        }

        return await openMatchedScannedItem(matchedItem, scanSnapshot);
      } catch (lookupError) {
        setScannerError(String(lookupError?.message || "Unable to find the scanned QR code."));
        setScannerStatus("");
        return null;
      } finally {
        scannerResolvingRef.current = false;
      }
    },
    [openMatchedScannedItem, projects, scanDraft, selectedProject, selectedProjectId],
  );

  const stayOnCurrentProjectAfterScan = useCallback(() => {
    setPendingCrossProjectScan(null);
    setScannerStatus("");
    setScannerError("");
    setScanReadyToProcess(false);
    setScanDraft((current) => ({
      ...current,
      barcodeValue: "",
    }));
  }, []);

  const goToScannedProject = useCallback(async () => {
    const pendingScan = pendingCrossProjectScan;
    if (!pendingScan?.item) return;

    setSubmittingScan(true);
    setError("");
    try {
      setPendingCrossProjectScan(null);
      await openMatchedScannedItem(pendingScan.item, pendingScan.scan);
    } catch (scanError) {
      setError(String(scanError?.message || "Unable to open the scanned item."));
    } finally {
      setSubmittingScan(false);
    }
  }, [openMatchedScannedItem, pendingCrossProjectScan]);

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      setLoading(true);
      setError("");
      try {
        const projectId = await loadBootstrap();
        if (!active) return;
        if (projectId) {
          await loadProjectDetail(projectId, { preserveSelectedItem: false,itemIdToSelect:new URLSearchParams(location.search).get("inventoryItem")||"" });
        } else {
          setProjectDetail(null);
        }
      } catch (loadError) {
        if (active) {
          setError(String(loadError?.message || "Unable to load inventory."));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    bootstrap();
    return () => {
      active = false;
    };
  }, [loadBootstrap, loadProjectDetail]);

  useEffect(() => {
    if (loading) return;
    if (!integrations?.monday?.autoSyncConfigured) return;
    if (initialMondaySyncStartedRef.current) return;
    if (latestMondaySyncAt > 0 && Date.now() - latestMondaySyncAt < MONDAY_AUTO_SYNC_FRESHNESS_MS) return;

    initialMondaySyncStartedRef.current = true;
    setSyncingMonday(true);
    fetch("/api/dashboard/inventory/sync/monday", {
      method: "POST",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        const data = await parseJson(response);
        if (!response.ok) {
          throw new Error(String(data?.error || "Unable to sync Monday inventory."));
        }
        setMondaySyncState(data);
        const projectId = await loadBootstrap();
        if (projectId) {
          await loadProjectDetail(projectId);
        } else {
          setProjectDetail(null);
        }
      })
      .catch((syncError) => {
        setMondaySyncState({
          ok: false,
          error: String(syncError?.message || "Unable to sync Monday inventory."),
        });
      })
      .finally(() => {
        setSyncingMonday(false);
      });
  }, [integrations?.monday?.autoSyncConfigured, latestMondaySyncAt, loadBootstrap, loadProjectDetail, loading]);

  useEffect(() => {
    syncItemEditDraft(selectedItem);
  }, [selectedItem, syncItemEditDraft]);

  useEffect(() => {
    if (!selectedItem) {
      setItemWorkspaceOpen(false);
      setScanReadyToProcess(false);
    }
  }, [selectedItem]);

  useEffect(() => {
    if (projectStageFilter === "all") return;
    if (availableProjectStages.includes(projectStageFilter)) return;
    setProjectStageFilter("all");
  }, [availableProjectStages, projectStageFilter]);

  useEffect(() => {
    setVisibleProjectCount(50);
  }, [projectSearch, projectStageFilter]);

  useEffect(() => {
    if (!scanWorkflowOpen) {
      setScannerOpen(false);
      setManualScanEntryOpen(false);
      return;
    }

    if (manualScanEntryOpen) {
      setScannerOpen(false);
      return;
    }

    if (permissions.canProcess && scannerSupported) {
      setScannerOpen(true);
    }
  }, [manualScanEntryOpen, permissions.canProcess, scanWorkflowOpen, scannerSupported]);

  useEffect(() => {
    if (!scannerOpen) {
      scannerResolvingRef.current = false;
      setScannerStatus("");
      setScannerError("");
      return undefined;
    }

    if (!scannerSupported) {
      setScannerError("Camera scanning requires a secure browser with camera access enabled.");
      return undefined;
    }

    let cancelled = false;
    let ownedControls = null;
    const ownedVideoElement = scannerVideoRef.current;

    async function startScanner() {
      try {
        const { BrowserQRCodeReader } = await import("@zxing/browser");
        const reader = new BrowserQRCodeReader(undefined, {
          delayBetweenScanAttempts: 250,
          delayBetweenScanSuccess: 650,
          tryPlayVideoTimeout: 6000,
        });
        const previewElement = ownedVideoElement || undefined;
        const constraintCandidates = [
          {
            audio: false,
            video: {
              facingMode: { ideal: "environment" },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          },
          {
            audio: false,
            video: {
              facingMode: "environment",
            },
          },
          {
            audio: false,
            video: true,
          },
        ];

        setScannerStatus("Opening camera...");
        setScannerError("");

        let activeControls = null;
        let lastOpenError = null;

        for (const constraints of constraintCandidates) {
          try {
            activeControls = await reader.decodeFromConstraints(constraints, previewElement, (result, _error, controls) => {
              if (cancelled) return;
              scannerControlsRef.current = controls;

              const value = String(result?.getText?.() || result?.text || "").trim();
              if (!value || scannerResolvingRef.current) return;
              controls?.stop?.();
              scannerControlsRef.current = null;
              void openScannedItemWorkspace(value);
            });
            break;
          } catch (candidateError) {
            lastOpenError = candidateError;
            if (!shouldRetryScannerConstraints(candidateError)) {
              throw candidateError;
            }
          }
        }

        if (!activeControls) {
          throw lastOpenError || new Error("Unable to access a device camera.");
        }

        if (cancelled) {
          activeControls.stop?.();
          return;
        }

        ownedControls = activeControls;
        scannerControlsRef.current = activeControls;
        setScannerStatus("Point the camera at a QR code.");
      } catch (scannerOpenError) {
        if (!cancelled) {
          setScannerError(formatScannerOpenError(scannerOpenError));
        }
      }
    }

    startScanner();

    return () => {
      cancelled = true;
      ownedControls?.stop?.();
      scannerResolvingRef.current = false;
      if (scannerControlsRef.current === ownedControls) {
        scannerControlsRef.current = null;
      }
      if (ownedVideoElement) {
        const activeStream = ownedVideoElement.srcObject;
        if (activeStream && typeof activeStream.getTracks === "function") {
          activeStream.getTracks().forEach((track) => track.stop());
        }
        if (ownedVideoElement.srcObject === activeStream) {
          ownedVideoElement.srcObject = null;
        }
      }
    };
  }, [openScannedItemWorkspace, scannerOpen, scannerSupported]);

  async function uploadFiles(files) {
    const list = Array.isArray(files) ? files : [];
    if (list.length === 0) return [];

    setUploadingFiles(true);
    const uploaded = [];
    try {
      for (const file of list) {
        uploaded.push(await directBlobUpload(file, "inventory"));
      }
      return uploaded;
    } catch (uploadError) {
      await Promise.allSettled(uploaded.map((attachment) => deleteDirectBlobUpload(attachment.pathname, "inventory")));
      throw uploadError;
    } finally {
      setUploadingFiles(false);
    }
  }

  async function handleCreateItem(event) {
    event.preventDefault();
    if (!selectedProjectId) return;

    setSubmittingItem(true);
    setError("");
    try {
      const response = await fetch(`/api/dashboard/inventory/projects/${selectedProjectId}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [
            {
              itemName: itemDraft.itemName,
              quantity: Number(itemDraft.quantity || 1),
              sku: itemDraft.sku || null,
              category: itemDraft.category || null,
              supplierName: itemDraft.supplierName || null,
              manufacturerName: itemDraft.manufacturerName || null,
              notes: itemDraft.notes || null,
            },
          ],
        }),
      });
      const data = await parseJson(response);
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to create item."));
      }

      const createdItems = Array.isArray(data?.items) ? data.items : [];
      setItemDraft(createItemDraft());
      await Promise.all([
        loadBootstrap(),
        loadProjectDetail(selectedProjectId, {
          itemIdToSelect: String(createdItems[0]?.id || ""),
          itemBarcodeToSelect: String(createdItems[0]?.barcodeValue || ""),
          preserveSelectedItem: false,
        }),
      ]);
      if (createdItems[0]?.id) {
        setSelectedItemSelection({
          id: String(createdItems[0].id || ""),
          barcodeValue: String(createdItems[0].barcodeValue || ""),
        });
      }
    } catch (createError) {
      setError(String(createError?.message || "Unable to create item."));
    } finally {
      setSubmittingItem(false);
    }
  }

  async function handleSaveItemEdits(event) {
    event.preventDefault();
    if (!selectedItem?.id) return;

    setSubmittingItemEdit(true);
    setError("");
    try {
      const response = await fetch(`/api/dashboard/inventory/items/${selectedItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemName: itemEditDraft.itemName,
          quantity: Number(itemEditDraft.quantity || 1),
          sku: itemEditDraft.sku || null,
          category: itemEditDraft.category || null,
          supplierName: itemEditDraft.supplierName || null,
          manufacturerName: itemEditDraft.manufacturerName || null,
          notes: itemEditDraft.notes || null,
        }),
      });
      const data = await parseJson(response);
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to update item."));
      }

      await Promise.all([loadBootstrap(), loadProjectDetail(selectedProjectId)]);
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to update item."));
    } finally {
      setSubmittingItemEdit(false);
    }
  }

  async function handleSelectedItemActivity(event) {
    event.preventDefault();
    if (!selectedItem?.id) return;

    setSubmittingActivity(true);
    setError("");
    let attachments = [];
    try {
      attachments = await uploadFiles(activityDraft.files);
      const unitSpecific = Boolean(selectedItem.unitNumber && selectedItem.barcodeValue);
      const response = await fetch(unitSpecific ? "/api/dashboard/inventory/scan" : `/api/dashboard/inventory/items/${selectedItem.id}/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(unitSpecific ? { barcodeValue: selectedItem.barcodeValue } : {}),
          eventType: activityDraft.eventType,
          notes: activityDraft.notes || null,
          attachments,
        }),
      });
      const data = await parseJson(response);
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to record inventory activity."));
      }

      setScanReadyToProcess(false);
      setLastScanResult({
        item: data?.item || null,
        event: data?.event || null,
      });
      setActivityDraft(createActivityDraft());
      if (activityFileInputRef.current) {
        activityFileInputRef.current.value = "";
      }
      await Promise.all([loadBootstrap(), loadProjectDetail(selectedProjectId)]);
    } catch (activityError) {
      await Promise.allSettled(attachments.map((attachment) => deleteDirectBlobUpload(attachment.pathname, "inventory")));
      setError(String(activityError?.message || "Unable to record inventory activity."));
    } finally {
      setSubmittingActivity(false);
    }
  }

  async function handleScanSubmit(event) {
    event.preventDefault();
    if (!scanDraft.barcodeValue.trim()) return;

    setSubmittingScan(true);
    setError("");
    try {
      const matchedItem = await openScannedItemWorkspace(scanDraft.barcodeValue);
      if (!matchedItem) {
        throw new Error("Unable to find the scanned QR code.");
      }
    } catch (scanError) {
      setError(String(scanError?.message || "Unable to open the scanned item."));
    } finally {
      setSubmittingScan(false);
    }
  }

  function openPrintWindow(items) {
    if (typeof window === "undefined" || !selectedProject) return;

    const list = Array.isArray(items) ? items.filter(Boolean) : [];
    if (list.length === 0) return;

    const jobId = buildInventoryPrintJobId();
    const storageKey = buildInventoryPrintJobStorageKey(jobId);
    const printJob = {
      createdAt: new Date().toISOString(),
      project: {
        id: selectedProject.id,
        displayName: selectedProject.displayName || formatInventoryProjectName(selectedProject),
        projectCode: selectedProject.projectCode || "",
      },
      items: list.flatMap((item) => {
        const quantity = Math.max(1, Number(item.quantity || 1));
        return Array.from({ length: quantity }, (_, index) => ({
          id: `${item.id}-unit-${index + 1}`,
          itemName: `${item.itemName || "Inventory Item"} · Unit ${index + 1} of ${quantity}`,
          barcodeValue: buildInventoryUnitBarcode(item.barcodeValue || "", index + 1, quantity),
          quantity: 1,
        }));
      }),
    };

    try {
      window.localStorage.setItem(storageKey, JSON.stringify(printJob));
    } catch {
      setError("The label print job could not be prepared on this device.");
      return;
    }

    const url = `/dashboard/inventory/print?job=${encodeURIComponent(jobId)}`;
    const isLikelyMobile =
      window.matchMedia?.("(max-width: 820px)")?.matches || /android|iphone|ipad|ipod/i.test(window.navigator.userAgent || "");

    if (!isLikelyMobile) {
      const popup = window.open(url, "_blank");
      if (popup) {
        popup.focus();
        return;
      }
    }

    window.location.assign(url);
  }

  const overviewSummaryLine = `${Number(summary.activeProjects || 0).toLocaleString()} projects · ${Number(summary.totalItems || 0).toLocaleString()} items · ${Number(summary.checkedInCount || 0).toLocaleString()} checked in · ${Number(summary.flaggedCount || 0).toLocaleString()} flagged`;
  const lastScannedProjectName =
    projects.find((project) => String(project.id) === String(lastScanResult?.item?.projectId || ""))?.displayName ||
    selectedProject?.displayName ||
    "Linked project";
  const overviewPrimaryMetrics = [
    { label: "Active Projects", value: summary.activeProjects, note: "tracked" },
    { label: "Total Items", value: summary.totalItems, note: "scannable" },
    { label: "Checked In", value: summary.checkedInCount, note: "warehouse-ready" },
    { label: "Checked Out", value: summary.checkedOutCount, note: "assigned to projects" },
    { label: "Not Received", value: summary.pendingCount, note: "awaiting arrival" },
  ];
  const overviewSecondaryMetrics = [
    { label: "Overstock", value: summary.overstockCount, note: "returned in" },
    { label: "Return Pending", value: summary.returnPendingCount, note: "vendor-bound" },
    { label: "Damaged", value: summary.damagedCount, note: "hold for review" },
    { label: "Wrong Item", value: summary.wrongItemCount, note: "replacement needed" },
    { label: "Flagged", value: summary.flaggedCount, note: "all issues" },
    { label: "Incomplete Projects", value: summary.incompleteProjectCount, note: "attention needed" },
  ];
  const selectedProjectPrimaryMetrics = selectedProject
    ? [
        { label: "Total Items", value: selectedProject.counts.totalItems, note: "tracked" },
        { label: "Checked In", value: selectedProject.counts.checkedInCount, note: "warehouse-ready" },
        { label: "Checked Out", value: selectedProject.counts.checkedOutCount, note: "assigned to projects" },
        { label: "Pending", value: selectedProject.counts.pendingCount, note: "not landed" },
        { label: "Ready", value: selectedProject.counts.readyCount, note: "clear for install" },
      ]
    : [];
  const selectedProjectSecondaryMetrics = selectedProject
    ? [
        { label: "Overstock", value: selectedProject.counts.overstockCount, note: "back in shop" },
        { label: "Return Pending", value: selectedProject.counts.returnPendingCount, note: "send out" },
        { label: "Damaged", value: selectedProject.counts.damagedCount, note: "issue logged" },
        { label: "Wrong Item", value: selectedProject.counts.wrongItemCount, note: "replace" },
        { label: "Flagged", value: selectedProject.counts.flaggedCount, note: "needs review" },
      ]
    : [];

  if (loading) {
    return (
      <div className="flex min-h-[320px] items-center justify-center border border-slate-300 bg-white">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <LoaderCircle className="h-5 w-5 animate-spin text-[#D1B064]" />
          Loading inventory workspace...
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <section className="mx-auto mb-8 flex max-w-5xl flex-wrap items-start justify-center gap-4">
        <LauncherButton
          icon={ScanLine}
          label="Scan"
          title="Scan Workflow"
          description="Open the check-in, check-out, overstock, return, and proof-photo flow."
          onClick={() => {
            setManualScanEntryOpen(false);
            setScanWorkflowOpen(true);
          }}
          disabled={!permissions.canProcess}
          showLabel
          wrapperClassName="w-20"
          buttonClassName="h-14 w-14"
          iconClassName="h-6 w-6"
        />
        <LauncherButton
          icon={RefreshCw}
          label="Sync"
          title="Board Sync"
          description={integrations?.monday?.autoSyncConfigured ? "Re-poll Monday and refresh tracked inventory." : "Refresh inventory now and surface sync setup status."}
          onClick={() => {
            refreshAll().catch((loadError) => {
              setError(String(loadError?.message || "Unable to refresh inventory."));
            });
          }}
          disabled={refreshing || syncingMonday}
          busy={refreshing || syncingMonday}
          showLabel
          wrapperClassName="w-20"
          buttonClassName="h-14 w-14"
          iconClassName="h-6 w-6"
        />
        <LauncherButton
          icon={History}
          label="Activity"
          title="Recent Activity"
          description="Open the latest inventory movement across all tracked projects."
          onClick={() => setActivityModalOpen(true)}
          showLabel
          wrapperClassName="w-20"
          buttonClassName="h-14 w-14"
          iconClassName="h-6 w-6"
        />
        <LauncherButton
          icon={PackagePlus}
          label="All Items"
          title="All Inventory Items"
          description="View inventory by status across every project, or narrow it to one project."
          onClick={openAllItems}
          showLabel
          wrapperClassName="w-20"
          buttonClassName="h-14 w-14"
          iconClassName="h-6 w-6"
        />
        <LauncherButton
          icon={FolderOpen}
          label="Projects"
          title="Tracked Projects"
          description="Choose the project workspace you want to be inside."
          onClick={() => setProjectPickerOpen(true)}
          showLabel
          wrapperClassName="w-20"
          buttonClassName="h-14 w-14"
          iconClassName="h-6 w-6"
        />
      </section>

      <DisclosurePanel
        title="INVENTORY OVERVIEW"
        open={overviewOpen}
        onToggle={() => setOverviewOpen((current) => !current)}
        className="sticky top-3 z-20 bg-[#FFFDF8]/95 backdrop-blur-xl"
      >
        <div className="">
          <MetricStrip items={overviewPrimaryMetrics} />
          <MetricStrip items={overviewSecondaryMetrics} columnsClassName="md:grid-cols-3 xl:grid-cols-6" />
        </div>
      </DisclosurePanel>

      <section className="grid gap-1 lg:grid-cols-2" aria-label="Sales inventory availability">
        {[
          { key: "backlog", title: "BACKLOG LINE ITEMS", description: "Ordered items that have not been received yet.", items: priorityItems.backlog },
          { key: "overstock", title: "OVERSTOCK AVAILABLE", description: "On-hand surplus that sales can offer for a suitable job.", items: priorityItems.overstock },
        ].map((group) => (
          <DisclosurePanel
            key={group.key}
            title={group.title}
            titleMeta={<span className="text-[11px] font-medium text-slate-400">{group.items.length}</span>}
            open={priorityOpen[group.key]}
            onToggle={() => setPriorityOpen((current) => ({ ...current, [group.key]: !current[group.key] }))}
            compact
          >
            <p className="mb-2 text-xs text-slate-500">{group.description}</p>
            <div className="max-h-72 overflow-auto border border-slate-300 bg-white">
              {group.items.length ? group.items.map((item) => (
                <button
                  key={`${group.key}:${item.id}:${item.barcodeValue || ""}`}
                  type="button"
                  onClick={() => {
                    openProjectWorkspace(item.projectId, { itemIdToSelect: item.id, itemBarcodeToSelect: item.barcodeValue })
                      .then(() => setItemDetailOpen(true))
                      .catch((loadError) => setError(String(loadError?.message || "Unable to open item.")));
                  }}
                  className="grid w-full grid-cols-[minmax(0,1fr)_64px] gap-3 border-b border-slate-200 px-3 py-2 text-left last:border-b-0 hover:bg-[#FAF7F0]"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-900">{item.itemName || "Inventory Item"}</span>
                    <span className="block truncate text-[11px] text-slate-500">{item.projectName || "Inventory project"}{item.sku ? ` · ${item.sku}` : ""}</span>
                  </span>
                  <span className="text-right text-xs tabular-nums text-slate-600">Qty {item.quantity || 1}</span>
                </button>
              )) : <p className="px-3 py-5 text-sm text-slate-500">No {group.key} line items right now.</p>}
            </div>
          </DisclosurePanel>
        ))}
      </section>

      {error ? (
        <div className="flex items-start gap-3 border border-rose-300 bg-rose-50 px-3 py-3 text-sm text-rose-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      ) : null}

      {lastScanResult?.item ? (
        <Panel
          eyebrow="Latest Movement"
          title={lastScanResult.item.itemName}
          description={`${lastScanResult.event?.activityLabel || "Inventory activity recorded"} · ${lastScanResult.item.barcodeValue}`}
        >
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="border border-slate-300 bg-[#FAF7F0] px-3 py-2.5">
                <p className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Status</p>
                <div className="mt-2">
                  <StatusBadge status={lastScanResult.item.currentStatus} />
                </div>
              </div>
              <div className="border border-slate-300 bg-[#FAF7F0] px-3 py-2.5">
                <p className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Project</p>
                <p className="mt-2 text-sm font-semibold text-slate-900">{lastScannedProjectName}</p>
              </div>
              <div className="border border-slate-300 bg-[#FAF7F0] px-3 py-2.5">
                <p className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Timestamp</p>
                <p className="mt-2 text-sm font-semibold text-slate-900">{formatDateTime(lastScanResult.event?.createdAt)}</p>
              </div>
            </div>
            <MondaySourceCard source={lastScanResult.item.source} title="Imported Item Details" compact />
          </div>
        </Panel>
      ) : null}

      {!selectedProject ? (
        <Panel title="Select a Tracked Project">
          <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setProjectPickerOpen(true)}
                className="inline-flex min-h-10 cursor-pointer items-center rounded-full border border-[#D1B064] bg-[#FFF8E5] px-4 text-xs font-semibold uppercase tracking-[0.08em] text-slate-950 transition hover:bg-[#F7EAC2]"
              >
              <FolderOpen className="mr-2 h-4 w-4" />
              Open Tracked Projects
            </button>
          </div>
        </Panel>
      ) : (
        <>
          <DisclosurePanel
            title={selectedProject.displayName}
            titleMeta={
              <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-slate-400">
                {selectedProjectStage}
              </span>
            }
            open={projectSnapshotOpen}
            onToggle={() => setProjectSnapshotOpen((current) => !current)}
            actions={
              <>
                <div className="inline-flex min-h-9 items-center text-[11px] uppercase tracking-[0.12em] text-slate-600">
                  {selectedProject.counts.isMaterialReady ? (<ShieldCheck className="mr-2 h-4 w-4 text-emerald-300" />) : (<AlertTriangle className="mr-2 h-4 w-4 text-amber-300" />)}
                </div>
                <LauncherButton icon={FolderOpen} title="Change Project" onClick={() => setProjectPickerOpen(true)} />
                <LauncherButton
                  icon={RefreshCw}
                  title="Refresh Detail"
                  onClick={() => {
                    loadProjectDetail(selectedProject.id, { preserveSelectedItem: true }).catch((loadError) => {
                      setError(String(loadError?.message || "Unable to refresh project detail."));
                    });
                  }}
                  disabled={detailLoading}
                  busy={detailLoading}
                />
                <LauncherButton icon={Printer} title="Print Labels" onClick={() => openPrintWindow(projectDetail?.items || [])} />
              </>
            }
          >
            <div className="">
              <MetricStrip items={selectedProjectPrimaryMetrics} />
              <MetricStrip items={selectedProjectSecondaryMetrics} columnsClassName="md:grid-cols-3 xl:grid-cols-5" />
              {/* <div className="text-[11px] text-slate-500">Code {selectedProject.projectCode} · Last activity {formatDateTime(selectedProject.lastActivityAt)}</div> */}
              {/* {selectedProject.notes ? <div className="border border-slate-300 bg-[#FAF7F0] px-3 py-3 text-sm text-slate-700">{selectedProject.notes}</div> : null} */}
              {selectedProject.source?.system === "monday" ? <MondaySourceCard source={selectedProject.source} title="Monday Project Row" /> : null}
            </div>
          </DisclosurePanel>

          {permissions.canManage ? (
            <DisclosurePanel title="Add Material Line" open={materialComposerOpen} onToggle={() => setMaterialComposerOpen((current) => !current)}>
              <form onSubmit={handleCreateItem} className="grid gap-3 lg:grid-cols-2">
                <input
                  value={itemDraft.itemName}
                  onChange={(event) => setItemDraft((current) => ({ ...current, itemName: event.target.value }))}
                  placeholder="Item name"
                  className="h-11 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                />
                <input
                  type="number"
                  min="1"
                  max="999"
                  value={itemDraft.quantity}
                  onChange={(event) => setItemDraft((current) => ({ ...current, quantity: Number(event.target.value || 1) }))}
                  placeholder="Quantity"
                  className="h-11 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                />
                <input
                  value={itemDraft.sku}
                  onChange={(event) => setItemDraft((current) => ({ ...current, sku: event.target.value }))}
                  placeholder="SKU (optional)"
                  className="h-11 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                />
                <input
                  value={itemDraft.category}
                  onChange={(event) => setItemDraft((current) => ({ ...current, category: event.target.value }))}
                  placeholder="Category (optional)"
                  className="h-11 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                />
                <input
                  value={itemDraft.supplierName}
                  onChange={(event) => setItemDraft((current) => ({ ...current, supplierName: event.target.value }))}
                  placeholder="Supplier (optional)"
                  className="h-11 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                />
                <input
                  value={itemDraft.manufacturerName}
                  onChange={(event) => setItemDraft((current) => ({ ...current, manufacturerName: event.target.value }))}
                  placeholder="Manufacturer (optional)"
                  className="h-11 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                />
                <textarea
                  rows={3}
                  value={itemDraft.notes}
                  onChange={(event) => setItemDraft((current) => ({ ...current, notes: event.target.value }))}
                  placeholder="Notes (optional)"
                  className="lg:col-span-2 border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900 placeholder:text-slate-400"
                />
                <button
                  type="submit"
                  disabled={submittingItem}
                  className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-[#D1B064]/70 bg-[#D1B064] px-4 text-sm font-semibold uppercase tracking-[0.08em] text-black disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submittingItem ? (
                    <>
                      <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                      Adding...
                    </>
                  ) : (
                    <>
                      <PackagePlus className="mr-2 h-4 w-4" />
                      Add Material
                    </>
                  )}
                </button>
              </form>
            </DisclosurePanel>
          ) : null}

          <div className="space-y-5">
            <Panel
              title="Tracked Materials"
              titleMeta={<span className="text-[11px] font-medium uppercase tracking-[0.12em] text-slate-400">{filteredItems.length} shown</span>}
              compact
            >
              <div className="mb-4">
                <input
                  value={itemFilter}
                  onChange={(event) => setItemFilter(event.target.value)}
                  placeholder="Filter by item, SKU, category, or QR code"
                  className="h-10 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                />
              </div>

              {detailLoading && !projectDetail ? (
                <div className="flex min-h-[220px] items-center justify-center border border-slate-300 bg-[#FAF7F0] text-sm text-slate-600">
                  <LoaderCircle className="mr-2 h-4 w-4 animate-spin text-[#D1B064]" />
                  Loading project materials...
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredItems.length === 0 ? (
                    <p className="border border-slate-300 bg-white px-3 py-3 text-sm text-slate-600">
                      No materials match the current filter.
                    </p>
                  ) : (
                    <div className="overflow-x-auto border border-slate-300 bg-white">
                      <div className="min-w-full w-max">
                        <div className={`grid w-full ${TRACKED_MATERIALS_GRID} border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-600`}>
                          <span>Item</span>
                          <span>SKU</span>
                          <span>Category</span>
                          <span>Qty</span>
                          <span>QR Code</span>
                          <span className="text-right">Status</span>
                        </div>
                        {filteredItems.map((item, index) => (
                          <ItemCard
                            key={`${item.id}-${item.barcodeValue || index}`}
                            item={item}
                            first={index === 0}
                            active={
                              String(item.id) === String(selectedItemId) &&
                              (!selectedItemBarcodeValue || String(item.barcodeValue || "") === String(selectedItemBarcodeValue))
                            }
                            onSelect={(nextItem) => {
                              setScanReadyToProcess(false);
                              setSelectedItemSelection({
                                id: String(nextItem.id || ""),
                                barcodeValue: String(nextItem.barcodeValue || ""),
                              });
                              setItemActivityOpen(true);
                              setItemWorkspaceOpen(true);
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </Panel>
          </div>

          <DisclosurePanel title="Folder Timeline" open={projectTimelineOpen} onToggle={() => setProjectTimelineOpen((current) => !current)} compact>
            <ActivityFeed
              entries={Array.isArray(projectDetail?.activity) ? projectDetail.activity : []}
              emptyText="No project activity logged yet."
              compact
            />
          </DisclosurePanel>
        </>
      )}

      <ModalShell
        open={itemWorkspaceOpen && Boolean(selectedItem)}
        onClose={() => {
          setItemWorkspaceOpen(false);
          setScanReadyToProcess(false);
        }}
        title={selectedItem?.itemName || "Item Workspace"}
        wide
      >
        {selectedItem ? (
          <div className="space-y-4">
            {permissions.canProcess ? (
              <DisclosurePanel
                title={scanReadyToProcess ? "Finish This Scan" : "Update Item Status"}
                open={itemActivityOpen}
                onToggle={() => setItemActivityOpen((current) => !current)}
                compact
                className={scanReadyToProcess ? "border-2 border-[#D1B064] bg-[#FFF8E6]" : "border-2 border-slate-900"}
              >
                <form onSubmit={handleSelectedItemActivity} className="space-y-4">
                  <div className="border border-slate-300 bg-white px-3 py-3">
                    <p className="text-sm font-semibold text-slate-900">
                      {scanReadyToProcess ? "Scan found this item. Record what happened now." : "Change this item's status here."}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-slate-600">
                      Pick the status, add a reason if needed, attach photos, then press the big button.
                    </p>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-700">1. Choose Status</span>
                    <SiteSelect
                      value={activityDraft.eventType}
                      onChange={(event) => setActivityDraft((current) => ({ ...current, eventType: event.target.value }))}
                      className="h-14 w-full border-2 border-slate-900 bg-white px-3 text-base font-semibold text-slate-900"
                    >
                      {INVENTORY_EVENT_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </SiteSelect>
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-700">2. Add Notes / Reason</span>
                    <textarea
                      rows={4}
                      value={activityDraft.notes}
                      onChange={(event) => setActivityDraft((current) => ({ ...current, notes: event.target.value }))}
                      placeholder="Example: checked into warehouse, damaged corner, wrong color, delivered to client..."
                      className="w-full border-2 border-slate-300 bg-white px-3 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-700">3. Add Photos / Files</span>
                    <input
                      ref={activityFileInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      multiple
                      onChange={(event) =>
                        setActivityDraft((current) => ({
                          ...current,
                          files: Array.from(event.target.files || []),
                        }))
                      }
                      className="block w-full border-2 border-slate-300 bg-white px-3 py-3 text-sm text-slate-700 file:mr-3 file:rounded-none file:border file:border-slate-900 file:bg-slate-900 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white"
                    />
                  </label>

                  {activityDraft.files.length > 0 ? (
                    <p className="border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">
                      {activityDraft.files.length} file(s) ready to upload.
                    </p>
                  ) : null}

                  <button
                    type="submit"
                    disabled={submittingActivity || uploadingFiles}
                    className="inline-flex min-h-14 w-full cursor-pointer items-center justify-center rounded-full border border-[#D1B064]/70 bg-[#D1B064] px-5 text-base font-bold uppercase tracking-[0.08em] text-black shadow-[0_10px_24px_rgba(209,176,100,0.28)] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {submittingActivity || uploadingFiles ? (
                      <>
                        <LoaderCircle className="mr-2 h-5 w-5 animate-spin" />
                        {scanReadyToProcess ? "Processing Scan..." : "Saving Activity..."}
                      </>
                    ) : (
                      <>
                        {scanReadyToProcess ? <ScanLine className="mr-2 h-5 w-5" /> : <Truck className="mr-2 h-5 w-5" />}
                        {scanReadyToProcess ? "Save Scan Activity" : "Save Item Activity"}
                      </>
                    )}
                  </button>
                </form>
              </DisclosurePanel>
            ) : null}

            <DisclosurePanel
              title="Item Snapshot"
              open={itemDetailOpen}
              onToggle={() => setItemDetailOpen((current) => !current)}
              compact
              actions={
                <LauncherButton icon={Printer} title="Print Label" onClick={() => openPrintWindow([selectedItem])} />
              }
            >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <StatusBadge status={selectedItem.currentStatus} />
                    <div className="border border-slate-300 bg-white px-2.5 py-1.5 text-right">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">QR Code</p>
                      <p className="font-mono text-[11px] tracking-[0.14em] text-slate-700">{selectedItem.barcodeValue}</p>
                    </div>
                  </div>
                <div className="flex justify-center border border-slate-300 bg-white px-3 py-3">
                  <BarcodeSvg value={selectedItem.barcodeValue} className="h-40 w-40" />
                </div>
                <div className="grid gap-px border border-slate-300 bg-slate-200 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    ["Quantity", selectedItem.quantity],
                    ["Category", selectedItem.category || "-"],
                    ["Supplier", selectedItem.supplierName || "-"],
                    ["Manufacturer", selectedItem.manufacturerName || "-"],
                  ].map(([label, value]) => (
                    <div key={label} className="bg-white px-2.5 py-2 text-xs text-slate-700">
                      <p className="uppercase tracking-[0.08em] text-slate-500">{label}</p>
                      <p className="mt-1 text-sm font-semibold text-slate-900">{value}</p>
                    </div>
                  ))}
                </div>
                {selectedItem.notes ? (
                  <div className="border border-slate-300 bg-[#FAF7F0] px-3 py-2 text-sm text-slate-700">{selectedItem.notes}</div>
                ) : null}
                <MondaySourceCard source={selectedItem.source} title="Monday Item Details" compact />
              </div>
            </DisclosurePanel>

            {permissions.canManage ? (
              <DisclosurePanel
                title="Edit Item"
                open={itemEditOpen}
                onToggle={() => setItemEditOpen((current) => !current)}
                compact
              >
                <form onSubmit={handleSaveItemEdits} className="grid gap-3 sm:grid-cols-2">
                  <input
                    value={itemEditDraft.itemName}
                    onChange={(event) => setItemEditDraft((current) => ({ ...current, itemName: event.target.value }))}
                    className="h-10 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 sm:col-span-2"
                  />
                  <input
                    type="number"
                    min="1"
                    max="999"
                    value={itemEditDraft.quantity}
                    onChange={(event) => setItemEditDraft((current) => ({ ...current, quantity: Number(event.target.value || 1) }))}
                    className="h-10 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                  <input
                    value={itemEditDraft.sku}
                    onChange={(event) => setItemEditDraft((current) => ({ ...current, sku: event.target.value }))}
                    placeholder="SKU"
                    className="h-10 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                  <input
                    value={itemEditDraft.category}
                    onChange={(event) => setItemEditDraft((current) => ({ ...current, category: event.target.value }))}
                    placeholder="Category"
                    className="h-10 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                  <input
                    value={itemEditDraft.supplierName}
                    onChange={(event) => setItemEditDraft((current) => ({ ...current, supplierName: event.target.value }))}
                    placeholder="Supplier"
                    className="h-10 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                  <input
                    value={itemEditDraft.manufacturerName}
                    onChange={(event) => setItemEditDraft((current) => ({ ...current, manufacturerName: event.target.value }))}
                    placeholder="Manufacturer"
                    className="h-10 border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 sm:col-span-2"
                  />
                  <textarea
                    rows={3}
                    value={itemEditDraft.notes}
                    onChange={(event) => setItemEditDraft((current) => ({ ...current, notes: event.target.value }))}
                    placeholder="Notes"
                    className="border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 sm:col-span-2"
                  />
                  <button
                    type="submit"
                    disabled={submittingItemEdit}
                    className="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-full border border-[#D1B064]/70 bg-[#D1B064] px-4 text-sm font-semibold uppercase tracking-[0.08em] text-black disabled:cursor-not-allowed disabled:opacity-60 sm:col-span-2"
                  >
                    {submittingItemEdit ? (
                      <>
                        <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      "Save Item"
                    )}
                  </button>
                </form>
              </DisclosurePanel>
            ) : null}

            <DisclosurePanel title="Item Accountability Log" open={itemHistoryOpen} onToggle={() => setItemHistoryOpen((current) => !current)} compact>
              <ActivityFeed entries={selectedItemHistory} emptyText="No history yet for this item." compact />
            </DisclosurePanel>
          </div>
        ) : null}
      </ModalShell>

      <ModalShell
        open={scanWorkflowOpen}
        onClose={() => setScanWorkflowOpen(false)}
        title="PROCESS INVENTORY"
        wide
      >
        <form onSubmit={handleScanSubmit} className="space-y-4">
          <div className="space-y-4 border border-slate-300 bg-[#FAF7F0] p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-700">
                {manualScanEntryOpen ? "Manual QR Entry" : "Camera Scanner"}
              </div>
              <button
                type="button"
                onClick={() => setManualScanEntryOpen((current) => !current)}
                className="inline-flex min-h-9 cursor-pointer items-center border border-slate-300 bg-white px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-700"
              >
                {manualScanEntryOpen ? (
                  <>
                    <Camera className="mr-2 h-4 w-4" />
                    Use Camera
                  </>
                ) : (
                  "Enter Manually"
                )}
              </button>
            </div>

            {manualScanEntryOpen ? (
              <div className="space-y-3 border border-slate-300 bg-white p-3">
                <label className="block space-y-2">
                  <span className="text-xs uppercase tracking-[0.08em] text-slate-600">QR Code</span>
                  <input
                    value={scanDraft.barcodeValue}
                    onChange={(event) => setScanDraft((current) => ({ ...current, barcodeValue: event.target.value }))}
                    placeholder="Scan or type QR code"
                    className="h-11 w-full border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </label>
                <button
                  type="submit"
                  disabled={!permissions.canProcess || submittingScan || uploadingFiles || !scanDraft.barcodeValue.trim()}
                  className="inline-flex min-h-11 cursor-pointer items-center justify-center border border-[#D1B064]/70 bg-[#D1B064] px-5 text-sm font-semibold uppercase tracking-[0.08em] text-black disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submittingScan || uploadingFiles ? (
                    <>
                      <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                      Opening...
                    </>
                  ) : (
                    <>
                      <ChevronRight className="mr-2 h-4 w-4" />
                      Open Item
                    </>
                  )}
                </button>
              </div>
            ) : (
              <>
                {scannerSupported ? null : (
                  <p className="text-xs text-slate-500">This device does not expose camera scanning here, so manual QR entry is the fallback.</p>
                )}
                {scannerOpen ? (
                  <div className="overflow-hidden border border-slate-300 bg-slate-950">
                    <video ref={scannerVideoRef} muted playsInline className="aspect-[4/3] w-full object-cover" />
                  </div>
                ) : (
                  <div className="flex min-h-[280px] items-center justify-center border border-dashed border-slate-300 bg-white px-4 text-center text-sm text-slate-500">
                    {scannerSupported ? "Starting camera..." : "Camera scanning is unavailable on this device."}
                  </div>
                )}
              </>
            )}

            {scannerStatus ? <p className="text-xs text-emerald-700">{scannerStatus}</p> : null}
            {scannerError ? <p className="text-xs text-rose-600">{scannerError}</p> : null}
            {!permissions.canProcess ? <p className="text-sm text-slate-500">Your role can view inventory, but it cannot process scans.</p> : null}
          </div>

          <div className="grid gap-3 lg:grid-cols-[220px_minmax(0,1fr)]">
            <label className="block space-y-2">
              <span className="text-xs uppercase tracking-[0.08em] text-slate-600">Action</span>
              <SiteSelect
                value={scanDraft.eventType}
                onChange={(event) => setScanDraft((current) => ({ ...current, eventType: event.target.value }))}
                className="h-11 w-full border border-slate-300 bg-white px-3 text-sm text-slate-900"
              >
                {INVENTORY_EVENT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </SiteSelect>
            </label>
            <label className="block space-y-2">
              <span className="text-xs uppercase tracking-[0.08em] text-slate-600">Proof Photos</span>
              <input
                ref={scanFileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                multiple
                onChange={(event) =>
                  setScanDraft((current) => ({
                    ...current,
                    files: Array.from(event.target.files || []),
                  }))
                }
                className="block w-full text-xs text-slate-600 file:mr-3 file:border file:border-slate-300 file:bg-white file:px-3 file:py-2 file:text-xs file:font-semibold file:text-slate-700"
              />
            </label>
            <label className="block space-y-2 lg:col-span-2">
              <span className="text-xs uppercase tracking-[0.08em] text-slate-600">Notes</span>
              <textarea
                rows={4}
                value={scanDraft.notes}
                onChange={(event) => setScanDraft((current) => ({ ...current, notes: event.target.value }))}
                className="w-full border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900 placeholder:text-slate-400"
              />
            </label>
          </div>
          {scanDraft.files.length > 0 ? <p className="text-xs text-slate-500">{scanDraft.files.length} file(s) queued for upload.</p> : null}
        </form>
      </ModalShell>

      <ModalShell
        open={Boolean(pendingCrossProjectScan)}
        onClose={stayOnCurrentProjectAfterScan}
        title="QR Belongs to Another Project"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 border border-amber-300 bg-[#FFF8E6] px-4 py-3 text-sm text-slate-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div className="min-w-0">
              <p className="font-medium text-slate-900">
                This QR is assigned to {pendingCrossProjectScan?.targetProjectName || "another project"}.
              </p>
              <p className="mt-1 text-slate-600">
                You are currently in {pendingCrossProjectScan?.currentProjectName || "the current project"}. Choose whether to switch
                projects before processing this scan.
              </p>
            </div>
          </div>
          <div className="overflow-hidden border border-slate-300 bg-white">
            <div className="grid grid-cols-[140px_minmax(0,1fr)] border-b border-slate-200 text-xs">
              <div className="bg-slate-50 px-3 py-2 font-medium text-slate-500">Scanned Item</div>
              <div className="min-w-0 px-3 py-2 text-slate-900">
                {pendingCrossProjectScan?.item?.itemName || pendingCrossProjectScan?.scan?.barcodeValue || "Inventory item"}
              </div>
            </div>
            <div className="grid grid-cols-[140px_minmax(0,1fr)] text-xs">
              <div className="bg-slate-50 px-3 py-2 font-medium text-slate-500">QR Code</div>
              <div className="min-w-0 truncate px-3 py-2 font-mono text-slate-700">
                {pendingCrossProjectScan?.item?.barcodeValue || pendingCrossProjectScan?.scan?.barcodeValue || "-"}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={stayOnCurrentProjectAfterScan}
              disabled={submittingScan}
              className="inline-flex min-h-11 cursor-pointer items-center justify-center border border-slate-300 bg-white px-4 text-xs font-semibold uppercase tracking-[0.08em] text-slate-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Stay Here
            </button>
            <button
              type="button"
              onClick={() => {
                goToScannedProject().catch((scanError) => {
                  setError(String(scanError?.message || "Unable to open the scanned item."));
                });
              }}
              disabled={submittingScan}
              className="inline-flex min-h-11 cursor-pointer items-center justify-center border border-[#D1B064] bg-[#FFF8E5] px-4 text-xs font-semibold uppercase tracking-[0.08em] text-slate-950 hover:bg-[#F7EAC2] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submittingScan ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <ChevronRight className="mr-2 h-4 w-4" />}
              Go to Project
            </button>
          </div>
        </div>
      </ModalShell>

      <ModalShell open={activityModalOpen} onClose={() => setActivityModalOpen(false)} title="Recent Inventory Activity" wide>
        <ActivityFeed entries={recentActivity} emptyText="No activity logged yet." showProjectName />
      </ModalShell>

      <ModalShell open={allItemsOpen} onClose={() => setAllItemsOpen(false)} title="Inventory Across All Projects" wide>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <SiteSelect value={allItemsStatus} onChange={(event) => setAllItemsStatus(event.target.value)} className="h-10 border border-slate-300 bg-white px-3 text-sm">
              <option value="all">All statuses</option>
              {["pending", "checked_in", "checked_out", "overstock", "return_pending", "damaged", "wrong_item"].map((status) => (
                <option key={status} value={status}>{getInventoryStatusMeta(status).label}</option>
              ))}
            </SiteSelect>
            <SiteSelect value={allItemsProject} onChange={(event) => setAllItemsProject(event.target.value)} className="h-10 min-w-60 border border-slate-300 bg-white px-3 text-sm">
              <option value="all">All projects</option>
              {projects.map((project) => <option key={project.id} value={String(project.id)}>{project.displayName || formatInventoryProjectName(project)}</option>)}
            </SiteSelect>
          </div>
          <div className="max-h-[62vh] overflow-auto border border-slate-300 bg-white">
            {allItemsLoading ? <div className="p-6 text-center text-sm text-slate-500">Loading inventory items…</div> : null}
            {allItems.filter((item) => (allItemsStatus === "all" || item.currentStatus === allItemsStatus) && (allItemsProject === "all" || String(item.projectId) === allItemsProject)).map((item) => (
              <button key={`${item.id}:${item.barcodeValue || ""}`} type="button" onClick={() => { setAllItemsOpen(false); setSelectedProjectId(String(item.projectId)); loadProjectDetail(item.projectId, { itemIdToSelect: item.id, itemBarcodeToSelect: item.barcodeValue }).then(() => setItemDetailOpen(true)).catch((loadError) => setError(String(loadError?.message || "Unable to open item."))); }} className="grid w-full grid-cols-[minmax(180px,1fr)_160px_110px_70px] border-b border-slate-200 text-left text-sm last:border-b-0 hover:bg-[#FAF7F0]">
                <span className="px-3 py-2 font-medium text-slate-900">{item.itemName}</span>
                <span className="truncate px-3 py-2 text-slate-600">{item.projectName || projects.find((project) => String(project.id) === String(item.projectId))?.displayName || "Project"}</span>
                <span className="px-3 py-2"><StatusBadge status={item.currentStatus} /></span>
                <span className="px-3 py-2 text-right tabular-nums text-slate-600">{item.quantity}</span>
              </button>
            ))}
          </div>
        </div>
      </ModalShell>

      <ModalShell
        open={projectPickerOpen}
        onClose={() => setProjectPickerOpen(false)}
        title="Choose a Project Workspace"
        wide
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3 border border-slate-300 bg-[#FAF7F0] px-3 py-3">
            <button
              type="button"
              disabled
              className="inline-flex min-h-10 items-center border border-slate-300 bg-white px-3 text-xs font-semibold uppercase tracking-[0.08em] text-slate-400"
            >
              <PackagePlus className="mr-2 h-4 w-4" />
              Create Project Folder
            </button>
            <p className="text-sm text-slate-600">Sourced from the full Monday Installs board.</p>
            <div className="ml-auto">
              <LauncherButton
                icon={RefreshCw}
                title="Reload Projects"
                onClick={() => {
                  refreshAll().catch((loadError) => {
                    setError(String(loadError?.message || "Unable to refresh inventory."));
                  });
                }}
                disabled={refreshing || syncingMonday}
                busy={refreshing || syncingMonday}
              />
            </div>
          </div>

          {projects.length === 0 ? (
            <div className="border border-slate-300 bg-[#FAF7F0] px-5 py-6 text-sm text-slate-600">
              No tracked projects are available yet. Run a board sync and the Monday Installs rows will land here automatically.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="relative min-w-[240px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={projectSearch}
                    onChange={(event) => setProjectSearch(event.target.value)}
                    placeholder="Search project, PO, operator or code"
                    aria-label="Search tracked projects"
                    className="h-9 w-full border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#D1B064]"
                  />
                </label>
                <label className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.08em] text-slate-500">
                  <span>Stage</span>
                  <SiteSelect
                    value={projectStageFilter}
                    onChange={(event) => setProjectStageFilter(event.target.value)}
                    className="h-9 cursor-pointer border border-slate-300 bg-white px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-900"
                  >
                    <option value="all">All Stages</option>
                    {availableProjectStages.map((stage) => (
                      <option key={stage} value={stage}>
                        {stage}
                      </option>
                    ))}
                  </SiteSelect>
                </label>
                <p className="text-[11px] uppercase tracking-[0.08em] text-slate-400">
                  {filteredProjectsForPicker.length} project{filteredProjectsForPicker.length === 1 ? "" : "s"}
                </p>
              </div>

              {filteredProjectsForPicker.length === 0 ? (
                <div className="border border-slate-300 bg-[#FAF7F0] px-4 py-4 text-sm text-slate-600">
                  No tracked projects match the selected stage.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-300 bg-white">
                  <div className={`grid ${PROJECT_PICKER_GRID} border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-600`}>
                    <span>Project</span>
                    <span>Stage</span>
                    <span>Code</span>
                    <span>Items</span>
                    <span>In</span>
                    <span>Pending</span>
                    <span>Flagged</span>
                    <span>Last Activity</span>
                    <span className="text-right">Ready</span>
                  </div>
                  {visibleProjectsForPicker.map((project, index) => {
                    const active = String(project.id) === String(selectedProjectId);
                    const projectStage = getProjectStageLabel(project);
                    return (
                      <button
                        key={project.id}
                        type="button"
                        onClick={() => {
                          openProjectWorkspace(project.id, { preserveSelectedItem: false }).catch((loadError) => {
                            setError(String(loadError?.message || "Unable to open project detail."));
                          });
                        }}
                        className={`grid cursor-pointer ${PROJECT_PICKER_GRID} items-center gap-2 px-2.5 py-2 text-left text-[11px] transition ${
                          index > 0 ? "border-t border-slate-200" : ""
                        } ${active ? "bg-[#F6EEDC]" : "bg-white hover:bg-[#FBF6EC]"}`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[12px] font-medium text-slate-900">{project.displayName}</p>
                        </div>
                        <div className="truncate text-slate-500">{projectStage}</div>
                        <div className="truncate text-slate-600">{project.projectCode}</div>
                        <div className="text-slate-700">{project.counts.totalItems}</div>
                        <div className="text-slate-700">{project.counts.checkedInCount}</div>
                        <div className="text-slate-700">{project.counts.pendingCount}</div>
                        <div className="text-slate-700">{project.counts.flaggedCount}</div>
                        <div className="truncate text-slate-500">{formatDateTime(project.lastActivityAt)}</div>
                        <div className="flex justify-end">
                          {project.counts.isMaterialReady ? (
                            <ShieldCheck className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <AlertTriangle className="h-4 w-4 text-amber-600" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                  {visibleProjectsForPicker.length < filteredProjectsForPicker.length ? (
                    <button
                      type="button"
                      onClick={() => setVisibleProjectCount((count) => count + 50)}
                      className="w-full border-t border-slate-300 bg-slate-50 px-4 py-3 text-xs font-semibold uppercase tracking-[0.08em] text-slate-700 hover:bg-slate-100"
                    >
                      Show 50 More ({filteredProjectsForPicker.length - visibleProjectsForPicker.length} remaining)
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          )}
        </div>
      </ModalShell>
    </div>
  );
}
