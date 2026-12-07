const TEXT_LIMIT = 2000;
const LONG_TEXT_LIMIT = 50000;
const URL_LIMIT = 4000;

export const WORK_FLOW_VALUE_TYPES = Object.freeze([
  "name", "text", "long_text", "decimal", "integer", "money", "percent", "boolean",
  "status", "multi_select", "date", "datetime", "timeline", "duration", "time_of_day",
  "week", "timezone", "email", "phone", "url", "location", "country", "rating", "color",
  "tag_refs", "person_refs", "team_refs", "assignee_refs", "domain_ref", "domain_refs", "dependency_refs",
  "board_item_refs", "asset_refs", "document_ref", "time_tracking", "vote", "button", "auto_number", "created_at", "updated_at",
  "formula_result", "json_readonly", "audit_actor", "action",
]);

const TYPE_SET = new Set(WORK_FLOW_VALUE_TYPES);
const READ_ONLY_TYPES = new Set(["button", "auto_number", "created_at", "updated_at", "formula_result", "json_readonly", "audit_actor", "action"]);
const MULTI_VALUE_TYPES = new Set(["multi_select", "tag_refs", "person_refs", "team_refs", "assignee_refs", "domain_refs", "dependency_refs", "board_item_refs", "asset_refs", "vote"]);

const FILTERS = Object.freeze({
  text: ["eq", "neq", "contains", "startsWith", "endsWith", "isEmpty", "isNotEmpty"],
  number: ["eq", "neq", "gt", "gte", "lt", "lte", "between", "isEmpty", "isNotEmpty"],
  boolean: ["eq", "neq", "isEmpty", "isNotEmpty"],
  option: ["eq", "neq", "in", "notIn", "isEmpty", "isNotEmpty"],
  temporal: ["eq", "before", "after", "between", "relative", "isEmpty", "isNotEmpty"],
  relation: ["contains", "notContains", "in", "notIn", "isEmpty", "isNotEmpty"],
});

function field(type, family, overrides = {}) {
  return Object.freeze({
    type,
    family,
    editable: !READ_ONLY_TYPES.has(type),
    filterOperators: FILTERS[family] || FILTERS.text,
    sortable: !["asset_refs", "json_readonly", "action"].includes(type),
    groupable: !["long_text", "asset_refs", "json_readonly", "action"].includes(type),
    aggregations: family === "number" ? ["sum", "average", "min", "max", "count"] : ["count"],
    ...overrides,
  });
}

export const WORK_FLOW_FIELD_REGISTRY = Object.freeze({
  name: field("name", "text"), text: field("text", "text"), long_text: field("long_text", "text", { groupable: false }),
  decimal: field("decimal", "number"), integer: field("integer", "number"), money: field("money", "number"), percent: field("percent", "number"),
  boolean: field("boolean", "boolean"), status: field("status", "option"), multi_select: field("multi_select", "option"),
  date: field("date", "temporal"), datetime: field("datetime", "temporal"), timeline: field("timeline", "temporal"),
  duration: field("duration", "number"), time_of_day: field("time_of_day", "temporal"), week: field("week", "temporal"), timezone: field("timezone", "option"),
  email: field("email", "text"), phone: field("phone", "text"), url: field("url", "text"), location: field("location", "relation"),
  country: field("country", "option"), rating: field("rating", "number"), color: field("color", "option"), tag_refs: field("tag_refs", "relation"),
  person_refs: field("person_refs", "relation"), team_refs: field("team_refs", "relation"), assignee_refs: field("assignee_refs", "relation"), domain_ref: field("domain_ref", "relation"),
  domain_refs: field("domain_refs", "relation"), dependency_refs: field("dependency_refs", "relation"), asset_refs: field("asset_refs", "relation"),
  board_item_refs: field("board_item_refs", "relation"), auto_number: field("auto_number", "number", { sortable: true, groupable: false }),
  time_tracking: field("time_tracking", "number", { groupable: false, aggregations: ["sum", "average", "min", "max", "count"] }),
  vote: field("vote", "relation", { groupable: false }), button: field("button", "text", { sortable: false, groupable: false, aggregations: [] }),
  created_at: field("created_at", "temporal"), updated_at: field("updated_at", "temporal"),
  document_ref: field("document_ref", "relation"), formula_result: field("formula_result", "text"), json_readonly: field("json_readonly", "text"),
  audit_actor: field("audit_actor", "relation"), action: field("action", "text", { sortable: false, groupable: false, aggregations: [] }),
});

export function getWorkFlowFieldDefinition(type) {
  return WORK_FLOW_FIELD_REGISTRY[String(type || "").trim()] || null;
}

export function normalizeWorkFlowFieldType(type, fallback = "text") {
  const normalized = String(type || "").trim().toLowerCase();
  return TYPE_SET.has(normalized) ? normalized : TYPE_SET.has(fallback) ? fallback : "text";
}

function stringValue(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function decimalValue(value) {
  if (value === "" || value === null || value === undefined) return null;
  const raw = typeof value === "number" ? String(value) : String(value).trim();
  if (!/^-?(?:\d+|\d*\.\d+)$/.test(raw)) throw new Error("Value must be a decimal number.");
  return raw.replace(/^(-?)0+(?=\d)/, "$1");
}

function integerValue(value) {
  if (value === "" || value === null || value === undefined) return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error("Value must be a safe integer.");
  return parsed;
}

function dateValue(value) {
  const raw = stringValue(value, 40);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00.000Z`))) throw new Error("Value must be a valid date.");
  return raw;
}

function datetimeValue(value) {
  const raw = stringValue(value, 80);
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) throw new Error("Value must be a valid date and time.");
  return parsed.toISOString();
}

function reference(value, expectedType = null) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Value must be a reference object.");
  const id = stringValue(value.id ?? value.entityId, 200);
  if (!id) throw new Error("Reference ID is required.");
  const result = { id };
  const type = stringValue(value.type ?? value.domainType, 100);
  if (expectedType && !type) throw new Error("Reference type is required.");
  if (type) result.type = type;
  if (value.label !== undefined) result.label = stringValue(value.label, 500);
  return result;
}

function uniqueArray(value, mapper) {
  if (!Array.isArray(value)) throw new Error("Value must be an array.");
  const result = [];
  const seen = new Set();
  for (const item of value) {
    const normalized = mapper(item);
    const key = typeof normalized === "object" ? `${normalized.type || ""}:${normalized.id}` : JSON.stringify(normalized);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }
  return result;
}

export function normalizeWorkFlowValue(type, value, settings = {}) {
  const normalizedType = normalizeWorkFlowFieldType(type);
  if (value === null || value === undefined || value === "") return null;

  switch (normalizedType) {
    case "name": return stringValue(value, Number(settings.maxLength) || 500);
    case "text": return stringValue(value, Number(settings.maxLength) || TEXT_LIMIT);
    case "long_text": return stringValue(value, Number(settings.maxLength) || LONG_TEXT_LIMIT);
    case "decimal": return decimalValue(value);
    case "integer": return integerValue(value);
    case "money": {
      if (!value || typeof value !== "object") throw new Error("Money requires amount and currency.");
      const amount = decimalValue(value.amount);
      const currency = stringValue(value.currency || settings.currency, 3).toUpperCase();
      if (!currency || !/^[A-Z]{3}$/.test(currency)) throw new Error("Money requires a three-letter currency code.");
      return { amount, currency };
    }
    case "percent": {
      const amount = decimalValue(value);
      if (amount !== null && (Number(amount) < Number(settings.min ?? 0) || Number(amount) > Number(settings.max ?? 100))) throw new Error("Percent is outside the configured range.");
      return amount;
    }
    case "boolean": {
      if (typeof value !== "boolean") throw new Error("Value must be true or false.");
      return value;
    }
    case "status": {
      const id = stringValue(typeof value === "object" ? value.id : value, 100);
      if (!id) return null;
      const options = Array.isArray(settings.options) ? settings.options : [];
      if (options.length && !options.some((option) => String(option.id) === id)) throw new Error("Status option is not configured.");
      return id;
    }
    case "multi_select": return uniqueArray(value, (item) => stringValue(typeof item === "object" ? item.id : item, 100)).filter(Boolean);
    case "date": return dateValue(value);
    case "datetime": return datetimeValue(value);
    case "timeline": {
      if (!value || typeof value !== "object") throw new Error("Timeline requires a start and end date.");
      const start = dateValue(value.start);
      const end = dateValue(value.end);
      if (!start || !end || end < start) throw new Error("Timeline end must be on or after its start.");
      return { start, end };
    }
    case "duration": return decimalValue(value);
    case "time_of_day": {
      const raw = stringValue(value, 8);
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(raw)) throw new Error("Value must be a valid local time.");
      return raw;
    }
    case "week": {
      const raw = stringValue(value, 8);
      if (!/^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/.test(raw)) throw new Error("Value must be an ISO week.");
      return raw;
    }
    case "timezone": return stringValue(value, 100);
    case "email": {
      const email = stringValue(value, 320).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Value must be a valid email address.");
      return email;
    }
    case "phone": {
      if (typeof value === "object") return { raw: stringValue(value.raw, 80), normalized: stringValue(value.normalized, 40), extension: stringValue(value.extension, 20), country: stringValue(value.country, 2).toUpperCase() };
      return { raw: stringValue(value, 80), normalized: "", extension: "", country: "" };
    }
    case "url": {
      const raw = stringValue(value, URL_LIMIT);
      let parsed;
      try { parsed = new URL(raw); } catch { throw new Error("Value must be a valid URL."); }
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error("URL protocol is not allowed.");
      return parsed.toString();
    }
    case "location": {
      if (!value || typeof value !== "object") throw new Error("Location must be an object.");
      const latitude = Number(value.latitude);
      const longitude = Number(value.longitude);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new Error("Location coordinates are invalid.");
      return { latitude, longitude, address: stringValue(value.address, 1000) };
    }
    case "country": return stringValue(value, 2).toUpperCase();
    case "rating": {
      const rating = Number(value);
      const maximum = Number(settings.maximum || 5);
      if (!Number.isInteger(rating) || rating < 0 || rating > maximum) throw new Error("Rating is outside the configured scale.");
      return rating;
    }
    case "color": {
      const color = stringValue(value, 20);
      if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error("Color must be a six-digit hexadecimal value.");
      return color.toUpperCase();
    }
    case "domain_ref": return reference(value, true);
    case "document_ref": return reference(value);
    case "time_tracking": {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Time tracking requires a structured timer value.");
      const totalSeconds = Number(value.totalSeconds || 0);
      if (!Number.isSafeInteger(totalSeconds) || totalSeconds < 0) throw new Error("Tracked time must be a non-negative whole number of seconds.");
      const runningSince = value.runningSince ? datetimeValue(value.runningSince) : null;
      const entries = Array.isArray(value.entries) ? value.entries.slice(-500).map((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`Time entry ${index + 1} is invalid.`);
        const startedAt = datetimeValue(entry.startedAt);
        const endedAt = entry.endedAt ? datetimeValue(entry.endedAt) : null;
        if (!startedAt || (endedAt && endedAt < startedAt)) throw new Error(`Time entry ${index + 1} has invalid dates.`);
        const seconds = Number(entry.seconds || 0);
        if (!Number.isSafeInteger(seconds) || seconds < 0) throw new Error(`Time entry ${index + 1} has an invalid duration.`);
        return { id: stringValue(entry.id || `entry_${index + 1}`, 200), startedAt, endedAt, seconds, note: stringValue(entry.note, 1000), ...(entry.person ? { person: reference(entry.person) } : {}) };
      }) : [];
      return { totalSeconds, runningSince, entries };
    }
    case "vote": return uniqueArray(value, (item) => reference(item));
    case "assignee_refs":
      return uniqueArray(value, (item) => {
        const normalized = reference(item, true);
        if (!["person", "team"].includes(normalized.type)) throw new Error("Assignees must reference a person or team.");
        return normalized;
      });
    case "tag_refs": case "person_refs": case "team_refs": case "domain_refs": case "dependency_refs": case "board_item_refs": case "asset_refs":
      return uniqueArray(value, (item) => reference(item, normalizedType === "domain_refs"));
    case "button": case "auto_number": case "created_at": case "updated_at": case "formula_result": case "json_readonly": case "audit_actor": case "action":
      throw new Error(`${normalizedType} values cannot be written directly.`);
    default: return value;
  }
}

export function validateWorkFlowColumnDefinition(input = {}) {
  const type = normalizeWorkFlowFieldType(input.type, "");
  if (!TYPE_SET.has(type)) return { ok: false, errors: [{ field: "type", code: "UNKNOWN_FIELD_TYPE", message: "Unknown field type." }] };
  const label = stringValue(input.label, 120);
  if (!label) return { ok: false, errors: [{ field: "label", code: "REQUIRED", message: "Column label is required." }] };
  const definition = getWorkFlowFieldDefinition(type);
  if (input.readOnly === false && !definition.editable) return { ok: false, errors: [{ field: "readOnly", code: "READ_ONLY_TYPE", message: "This field type is always read-only." }] };
  const settings = input.settings && typeof input.settings === "object" && !Array.isArray(input.settings) ? { ...input.settings } : {};
  if (type === "status" && settings.options !== undefined) {
    if (!Array.isArray(settings.options) || settings.options.length > 100) return { ok: false, errors: [{ field: "settings.options", code: "INVALID_OPTIONS", message: "Status options must be a list of at most 100 labels." }] };
    const ids = new Set();
    const options = [];
    for (let index = 0; index < settings.options.length; index += 1) {
      const option = settings.options[index];
      const id = stringValue(option?.id, 100);
      const optionLabel = stringValue(option?.label, 80);
      const color = stringValue(option?.color || "#579bfc", 20);
      if (!id || !optionLabel) return { ok: false, errors: [{ field: `settings.options.${index}`, code: "REQUIRED", message: "Every status label requires a stable ID and display name." }] };
      if (ids.has(id)) return { ok: false, errors: [{ field: `settings.options.${index}.id`, code: "DUPLICATE", message: "Status label IDs must be unique." }] };
      if (!/^#[0-9a-f]{6}$/i.test(color)) return { ok: false, errors: [{ field: `settings.options.${index}.color`, code: "INVALID_COLOR", message: "Status colors must use six-digit hexadecimal values." }] };
      ids.add(id);
      options.push({ ...option, id, label: optionLabel, color, description: stringValue(option.description, 240), active: option.active !== false, completion: Boolean(option.completion) });
    }
    settings.options = options;
  }
  return { ok: true, value: { label, type, required: Boolean(input.required), readOnly: !definition.editable || Boolean(input.readOnly), settings, validation: input.validation && typeof input.validation === "object" && !Array.isArray(input.validation) ? input.validation : {} } };
}

export function isMultiValueWorkFlowType(type) {
  return MULTI_VALUE_TYPES.has(normalizeWorkFlowFieldType(type));
}
