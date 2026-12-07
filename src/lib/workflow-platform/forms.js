import { createHash } from "node:crypto";
import { normalizeWorkFlowValue } from "@/lib/workflow-platform/field-registry";

function formError(message, path, code = "INVALID_FORM") { throw Object.assign(new Error(message), { code: "VALIDATION_FAILED", status: 400, fieldErrors: [{ field: path, code, message }] }); }
function canonical(value) { if (Array.isArray(value)) return value.map(canonical); if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])); return value; }

export function validateWorkFlowFormDefinition(input, { columns = [] } = {}) {
  const fields = Array.isArray(input?.fields) ? input.fields : [];
  if (!fields.length || fields.length > 250) formError("A form requires between 1 and 250 fields.", "fields", "FIELD_LIMIT");
  const fieldKeys = new Set();
  const columnMap = new Map(columns.map((column) => [String(column.id), column]));
  for (const [index, field] of fields.entries()) {
    const key = String(field?.key || "").trim();
    if (!key || fieldKeys.has(key)) formError("Every form field needs a unique key.", `fields.${index}.key`, "DUPLICATE_FIELD_KEY");
    fieldKeys.add(key);
    if (!field.columnId || !columnMap.has(String(field.columnId))) formError("Form field references an unavailable board column.", `fields.${index}.columnId`, "UNKNOWN_COLUMN");
  }
  for (const [index, field] of fields.entries()) {
    for (const dependency of Array.isArray(field.visibleWhen) ? field.visibleWhen : []) if (!fieldKeys.has(String(dependency.fieldKey))) formError("Visibility rule references an unknown form field.", `fields.${index}.visibleWhen`, "UNKNOWN_FIELD");
  }
  const definition = { fields: canonical(fields), destination: canonical(input.destination || {}), presentation: canonical(input.presentation || {}), settings: canonical(input.settings || {}) };
  return { definition, hash: createHash("sha256").update(JSON.stringify(definition)).digest("hex") };
}

export function validateWorkFlowFormSubmission(definition, answers, { columns = [] } = {}) {
  const errors = [];
  const values = {};
  const columnMap = new Map(columns.map((column) => [String(column.id), column]));
  const answerMap = answers && typeof answers === "object" && !Array.isArray(answers) ? answers : {};
  const visible = (field) => (field.visibleWhen || []).every((rule) => {
    const actual = answerMap[rule.fieldKey];
    return rule.op === "neq" ? actual !== rule.value : actual === rule.value;
  });
  for (const field of definition.fields || []) {
    if (!visible(field)) continue;
    const raw = answerMap[field.key];
    if (field.required && (raw === null || raw === undefined || raw === "")) { errors.push({ field: field.key, code: "REQUIRED", message: `${field.label || field.key} is required.` }); continue; }
    if (raw === null || raw === undefined || raw === "") continue;
    const column = columnMap.get(String(field.columnId));
    try { values[column.id] = normalizeWorkFlowValue(column.type || column.field_type_key, raw, column.settings || column.settings_json || {}); }
    catch (error) { errors.push({ field: field.key, code: "INVALID_VALUE", message: error.message }); }
  }
  return { ok: errors.length === 0, errors, values };
}
