const COLUMN_KEY_MAX_LENGTH = 60;
const TEXT_CELL_MAX = 2000;
const LONG_TEXT_CELL_MAX = 8000;

export const WORKFLOW_COLUMN_TYPES = [
  "text",
  "people",
  "status",
  "timeline",
  "last_updated",
  "email",
  "files",
  "date",
  "long_text",
  "connect",
  "link",
];

const WORKFLOW_COLUMN_TYPE_SET = new Set(WORKFLOW_COLUMN_TYPES);

export const READ_ONLY_WORKFLOW_COLUMN_TYPES = new Set(["last_updated", "connect"]);

export const WORKFLOW_DEFAULT_STATUS_OPTIONS = [
  { value: "Waiting for approval", color: "#84cc16" },
  { value: "NEW", color: "#ec4899" },
  { value: "Working", color: "#f59e0b" },
  { value: "Stuck", color: "#e11d48" },
  { value: "Finished", color: "#10b981" },
];

export const WORKFLOW_DEFAULT_COLUMNS = [
  { key: "task", label: "Task", type: "text" },
  { key: "people", label: "People", type: "people" },
  {
    key: "status",
    label: "Status",
    type: "status",
    config: {
      options: WORKFLOW_DEFAULT_STATUS_OPTIONS,
    },
  },
  { key: "timeline", label: "Timeline", type: "timeline" },
  { key: "last_updated", label: "Last updated", type: "last_updated" },
  { key: "email", label: "Email", type: "email" },
  { key: "files", label: "Files", type: "files" },
  { key: "start_date", label: "Start Date", type: "date" },
  { key: "finish_date", label: "Finish Date", type: "date" },
  { key: "description", label: "Description", type: "long_text" },
  { key: "connect_boards", label: "Connect boards", type: "connect" },
  { key: "link", label: "Link", type: "link" },
];

function clampString(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

export function normalizeColumnType(value, fallback = "text") {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  if (WORKFLOW_COLUMN_TYPE_SET.has(normalized)) return normalized;
  return WORKFLOW_COLUMN_TYPE_SET.has(fallback) ? fallback : "text";
}

export function normalizeColumnLabel(value, fallback = "Column") {
  const normalized = clampString(value, 80);
  return normalized || fallback;
}

export function toColumnKey(value, fallback = "column") {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, COLUMN_KEY_MAX_LENGTH);

  if (!normalized) {
    return String(fallback || "column")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, COLUMN_KEY_MAX_LENGTH);
  }

  return normalized;
}

export function ensureUniqueColumnKey(baseKey, existingKeys) {
  const safeBase = toColumnKey(baseKey, "column") || "column";
  const occupied = new Set(Array.isArray(existingKeys) ? existingKeys.filter(Boolean) : []);
  if (!occupied.has(safeBase)) return safeBase;

  let index = 2;
  while (index < 10000) {
    const candidate = `${safeBase}_${index}`.slice(0, COLUMN_KEY_MAX_LENGTH);
    if (!occupied.has(candidate)) return candidate;
    index += 1;
  }

  return `${safeBase}_${Date.now()}`.slice(0, COLUMN_KEY_MAX_LENGTH);
}

function normalizeStatusOption(item) {
  const value = clampString(item?.value, 80);
  if (!value) return null;
  const color = clampString(item?.color, 24);
  return {
    value,
    color: color || "",
  };
}

export function normalizeStatusOptions(value) {
  const options = Array.isArray(value) ? value.map(normalizeStatusOption).filter(Boolean) : [];
  if (options.length > 0) {
    const seen = new Set();
    return options.filter((option) => {
      if (seen.has(option.value)) return false;
      seen.add(option.value);
      return true;
    });
  }
  return WORKFLOW_DEFAULT_STATUS_OPTIONS;
}

function normalizeAttachmentItem(item) {
  if (!item || typeof item !== "object") return null;

  const url = clampString(item.url, 2000);
  if (!url) return null;

  return {
    url,
    name: clampString(item.name, 260) || "file",
    pathname: clampString(item.pathname, 400) || "",
    contentType: clampString(item.contentType, 120) || "application/octet-stream",
    size: Math.max(0, Number(item.size) || 0),
    uploadedAt: clampString(item.uploadedAt, 80) || new Date().toISOString(),
  };
}

function normalizeEmail(value) {
  return clampString(value, 320).toLowerCase();
}

function normalizeDate(value) {
  const raw = clampString(value, 30);
  if (!raw) return "";

  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return "";

  const year = parsed.getUTCFullYear();
  const month = `${parsed.getUTCMonth() + 1}`.padStart(2, "0");
  const day = `${parsed.getUTCDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeLink(value) {
  const raw = clampString(value, 2000);
  if (!raw) return "";
  if (raw.startsWith("http://") || raw.startsWith("https://")) return raw;
  if (raw.startsWith("/")) return raw;
  return `https://${raw}`;
}

function normalizeText(value, maxLength) {
  return clampString(value, maxLength);
}

export function normalizeColumnConfig(type, rawConfig) {
  const normalizedType = normalizeColumnType(type);
  const source = rawConfig && typeof rawConfig === "object" ? rawConfig : {};

  if (normalizedType === "status") {
    return {
      options: normalizeStatusOptions(source.options),
    };
  }

  if (normalizedType === "files") {
    return {
      multiple: source.multiple !== false,
    };
  }

  if (normalizedType === "connect") {
    return {
      readOnlyText: clampString(source.readOnlyText, 120) || "Coming soon",
    };
  }

  return {};
}

export function normalizeWorkflowCellValue({ column, value, existingValue }) {
  const type = normalizeColumnType(column?.type);

  if (READ_ONLY_WORKFLOW_COLUMN_TYPES.has(type)) {
    return existingValue;
  }

  if (value === null || value === undefined) return null;

  if (type === "files") {
    const list = Array.isArray(value) ? value : [];
    return list.map(normalizeAttachmentItem).filter(Boolean);
  }

  if (type === "email") {
    return normalizeEmail(value);
  }

  if (type === "date") {
    return normalizeDate(value);
  }

  if (type === "link") {
    return normalizeLink(value);
  }

  if (type === "long_text") {
    return normalizeText(value, LONG_TEXT_CELL_MAX);
  }

  if (type === "status") {
    return normalizeText(value, 80);
  }

  return normalizeText(value, TEXT_CELL_MAX);
}

export function normalizeWorkflowCells({
  cells,
  columnMap,
  existingCells = {},
}) {
  const next = { ...(existingCells && typeof existingCells === "object" ? existingCells : {}) };
  const input = cells && typeof cells === "object" ? cells : {};

  for (const [key, value] of Object.entries(input)) {
    const column = columnMap.get(key);
    if (!column) continue;

    if (value === null) {
      delete next[key];
      continue;
    }

    const normalized = normalizeWorkflowCellValue({
      column,
      value,
      existingValue: next[key],
    });

    if (normalized === null || normalized === undefined || normalized === "") {
      if (column.type === "files") {
        next[key] = [];
      } else {
        delete next[key];
      }
      continue;
    }

    next[key] = normalized;
  }

  return next;
}

function getStatusOptionMap(column) {
  if (!column || normalizeColumnType(column.type) !== "status") return [];
  const config = column.config && typeof column.config === "object" ? column.config : {};
  return normalizeStatusOptions(config.options);
}

export function buildWorkflowGroups({ board, columns, rows }) {
  const columnList = Array.isArray(columns) ? columns : [];
  const rowList = Array.isArray(rows) ? rows : [];
  const groupingColumnKey = String(board?.groupingColumnKey || "").trim();
  const groupingColumn = columnList.find((column) => column.columnKey === groupingColumnKey);

  if (!groupingColumn || normalizeColumnType(groupingColumn.type) !== "status") {
    return [
      {
        key: "all",
        label: "All items",
        color: "",
        rows: rowList,
      },
    ];
  }

  const statusOptions = getStatusOptionMap(groupingColumn);
  const grouped = new Map(statusOptions.map((option) => [option.value, []]));
  const unknownRows = [];

  rowList.forEach((row) => {
    const rowValue = clampString(row?.cells?.[groupingColumn.columnKey], 80);
    if (grouped.has(rowValue)) {
      grouped.get(rowValue).push(row);
    } else {
      unknownRows.push(row);
    }
  });

  const groups = statusOptions.map((option) => ({
    key: option.value,
    label: option.value,
    color: option.color,
    rows: grouped.get(option.value) || [],
  }));

  if (unknownRows.length > 0) {
    groups.push({
      key: "other",
      label: "Other",
      color: "",
      rows: unknownRows,
    });
  }

  return groups;
}

export function computeNextRevision(currentRevision) {
  const current = Number(currentRevision);
  if (!Number.isFinite(current) || current < 0) return 1;
  return Math.floor(current) + 1;
}
