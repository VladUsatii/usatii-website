export function displayValue(value, column) {
  if (value === null || value === undefined) return "";
  if (column.type === "time_tracking") return trackedTimeLabel(Number(value?.totalSeconds || 0));
  if (column.type === "vote") return `${Array.isArray(value) ? value.length : 0} votes`;
  if (column.type === "boolean") return value ? "Yes" : "No";
  if (column.type === "money") {
    const amount = Number(value?.amount);
    if (!Number.isFinite(amount)) return "";
    try { return new Intl.NumberFormat(undefined, { style: "currency", currency: value.currency || "USD" }).format(amount); }
    catch { return `${value.currency || ""} ${amount.toLocaleString()}`.trim(); }
  }
  if (column.type === "percent") return Number.isFinite(Number(value)) ? `${Number(value).toLocaleString()}%` : "";
  if (column.type === "status") return column.settings?.options?.find((option) => String(option.id) === String(value?.id || value))?.label || String(value?.label || value);
  if (column.type === "multi_select") return (Array.isArray(value) ? value : []).map((entry) => column.settings?.options?.find((option) => String(option.id) === String(entry?.id || entry))?.label || entry?.label || entry?.id || entry).join(", ");
  if (column.type === "phone") return [value?.raw || value?.normalized, value?.extension ? `ext. ${value.extension}` : ""].filter(Boolean).join(" ");
  if (column.type === "location") return value?.address || (value?.latitude != null && value?.longitude != null && Number.isFinite(Number(value.latitude)) && Number.isFinite(Number(value.longitude)) ? `${Number(value.latitude).toFixed(4)}, ${Number(value.longitude).toFixed(4)}` : "");
  if (column.type === "timeline") return value?.start ? timelineLabel(value) : "";
  if (["date", "datetime", "time_of_day", "week"].includes(column.type)) return formatTemporalValue(value, column.type);
  if (Array.isArray(value)) return value.map((entry) => displayValue(entry, { type: "text" })).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const label = value.label || value.name || value.title || value.displayName || value.address || value.id;
    if (label !== undefined && label !== null) return String(label);
    const entries = Object.entries(value).filter(([, entry]) => entry !== null && entry !== undefined && entry !== "" && typeof entry !== "object").slice(0, 3);
    return entries.length ? entries.map(([key, entry]) => `${key.replaceAll("_", " ")}: ${entry}`).join(" · ") : "Details available";
  }
  return String(value);
}

export function timelineLabel(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value?.start || "")) || !/^\d{4}-\d{2}-\d{2}$/.test(String(value?.end || ""))) return "Set dates";
  const start = new Date(`${value.start}T12:00:00Z`);
  const end = new Date(`${value.end}T12:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "Set dates";
  const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
  const left = `${month.format(start)} ${start.getUTCDate()}`;
  const right = start.getUTCMonth() === end.getUTCMonth() && start.getUTCFullYear() === end.getUTCFullYear() ? String(end.getUTCDate()) : `${month.format(end)} ${end.getUTCDate()}`;
  return `${left} – ${right}${start.getUTCFullYear() !== end.getUTCFullYear() ? `, ${end.getUTCFullYear()}` : ""}`;
}

export function formatTemporalValue(value, type) {
  if (!value) return "";
  if (type === "time_of_day") {
    const match = String(value).match(/^(\d{2}):(\d{2})/);
    if (!match) return String(value);
    const date = new Date(Date.UTC(2000, 0, 1, Number(match[1]), Number(match[2])));
    return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(date);
  }
  if (type === "week") {
    const match = String(value).match(/^(\d{4})-W(\d{2})$/);
    return match ? `Week ${Number(match[2])}, ${match[1]}` : String(value);
  }
  const source = type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T12:00:00Z` : value;
  const date = new Date(source);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("en-US", type === "datetime"
    ? { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }
    : { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date);
}

export function trackedTimeLabel(seconds = 0) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}` : `${minutes}:${String(remainder).padStart(2, "0")}`;
}
