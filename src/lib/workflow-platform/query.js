import { createHash } from "node:crypto";

const BOOLEAN_OPERATORS = new Set(["and", "or", "not"]);
const PREDICATE_OPERATORS = new Set(["eq", "neq", "in", "notIn", "contains", "startsWith", "endsWith", "isEmpty", "isNotEmpty", "gt", "gte", "lt", "lte", "between", "before", "after", "overdue"]);
const NULL_SEMANTICS = new Set(["exclude", "match", "empty"]);
const SPECIAL_FIELDS = new Set(["item.id", "item.name", "item.groupId", "item.parentItemId", "item.state", "item.createdAt", "item.updatedAt"]);

function fail(message, path, code = "INVALID_QUERY") {
  throw Object.assign(new Error(message), { code: "VALIDATION_FAILED", status: 400, fieldErrors: [{ field: path, code, message }] });
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}

export function hashWorkFlowQuery(query) {
  return createHash("sha256").update(JSON.stringify(canonical(query))).digest("hex");
}

export function validateWorkFlowQuery(input, { columns = [], maxDepth = 12, maxNodes = 200 } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("Query must be an object.", "query");
  if (input.version !== undefined && input.version !== 1) fail("Unsupported query version.", "version", "UNSUPPORTED_VERSION");
  const columnIds = new Set(columns.map((column) => String(column.id)));
  let nodeCount = 0;
  const visit = (node, path, depth) => {
    if (node === null || node === undefined) return null;
    if (!node || typeof node !== "object" || Array.isArray(node)) fail("Query node must be an object.", path);
    nodeCount += 1;
    if (nodeCount > maxNodes) fail(`Query cannot exceed ${maxNodes} nodes.`, path, "QUERY_TOO_COMPLEX");
    if (depth > maxDepth) fail(`Query cannot exceed ${maxDepth} levels.`, path, "QUERY_TOO_DEEP");
    const op = String(node.op || "");
    if (BOOLEAN_OPERATORS.has(op)) {
      const children = Array.isArray(node.children) ? node.children : [];
      if (op === "not" && children.length !== 1) fail("not requires exactly one child.", `${path}.children`);
      if (op !== "not" && children.length < 1) fail(`${op} requires at least one child.`, `${path}.children`);
      return { op, children: children.map((child, index) => visit(child, `${path}.children.${index}`, depth + 1)) };
    }
    if (!PREDICATE_OPERATORS.has(op)) fail(`Unsupported query operator: ${op || "(missing)"}.`, `${path}.op`, "UNSUPPORTED_OPERATOR");
    const fieldId = String(node.fieldId || "");
    if (!SPECIAL_FIELDS.has(fieldId) && !columnIds.has(fieldId)) fail("Query references a field that is not available on this board.", `${path}.fieldId`, "UNKNOWN_FIELD");
    const nulls = String(node.nulls || "exclude");
    if (!NULL_SEMANTICS.has(nulls)) fail("Invalid null semantics.", `${path}.nulls`);
    if (["in", "notIn"].includes(op) && !Array.isArray(node.value)) fail(`${op} requires an array value.`, `${path}.value`);
    if (op === "between" && (!Array.isArray(node.value) || node.value.length !== 2)) fail("between requires two values.", `${path}.value`);
    return { op, fieldId, nulls, value: node.value ?? null };
  };
  const sort = Array.isArray(input.sort) ? input.sort.map((entry, index) => {
    const fieldId = String(entry?.fieldId || "");
    if (!SPECIAL_FIELDS.has(fieldId) && !columnIds.has(fieldId)) fail("Sort references an unavailable field.", `sort.${index}.fieldId`, "UNKNOWN_FIELD");
    const direction = entry?.direction === "desc" ? "desc" : "asc";
    const nulls = entry?.nulls === "first" ? "first" : "last";
    return { fieldId, direction, nulls };
  }) : [];
  if (sort.length > 10) fail("A query can contain at most 10 sort fields.", "sort", "QUERY_TOO_COMPLEX");
  const query = { version: 1, where: visit(input.where, "where", 1), sort };
  return { query, hash: hashWorkFlowQuery(query), nodeCount };
}

function itemField(item, fieldId) {
  const special = { "item.id": item.id, "item.name": item.name, "item.groupId": item.groupId, "item.parentItemId": item.parentItemId, "item.state": item.state, "item.createdAt": item.createdAt, "item.updatedAt": item.updatedAt };
  return Object.hasOwn(special, fieldId) ? special[fieldId] : item.values?.[fieldId];
}

function empty(value) { return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0); }
function scalar(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value.amount ?? value.label ?? value.id ?? JSON.stringify(value);
  return value;
}
function text(value) { return String(scalar(value) ?? "").toLocaleLowerCase(); }
function compare(left, right) {
  const a = scalar(left); const b = scalar(right);
  const aNumber = Number(a); const bNumber = Number(b);
  if (a !== "" && b !== "" && Number.isFinite(aNumber) && Number.isFinite(bNumber)) return aNumber === bNumber ? 0 : aNumber < bNumber ? -1 : 1;
  return String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true, sensitivity: "base" });
}
function equal(left, right) { return compare(left, right) === 0; }

export function workFlowItemMatchesQuery(item, node, { now = new Date() } = {}) {
  if (!node) return true;
  if (node.op === "and") return node.children.every((child) => workFlowItemMatchesQuery(item, child, { now }));
  if (node.op === "or") return node.children.some((child) => workFlowItemMatchesQuery(item, child, { now }));
  if (node.op === "not") return !workFlowItemMatchesQuery(item, node.children[0], { now });
  const actual = itemField(item, node.fieldId);
  if (empty(actual)) {
    if (node.op === "isEmpty") return true;
    if (node.op === "isNotEmpty") return false;
    return node.nulls === "match" || (node.nulls === "empty" && empty(node.value));
  }
  if (node.op === "isEmpty") return false;
  if (node.op === "isNotEmpty") return true;
  if (node.op === "eq") return equal(actual, node.value);
  if (node.op === "neq") return !equal(actual, node.value);
  if (node.op === "in" || node.op === "notIn") {
    const candidates = Array.isArray(actual) ? actual.map(entry => entry?.id ?? entry) : [actual];
    const found = candidates.some(entry => node.value.some(value => equal(entry, value)));
    return node.op === "in" ? found : !found;
  }
  if (node.op === "contains") return Array.isArray(actual) ? actual.some((value) => equal(value, node.value) || text(value).includes(text(node.value))) : text(actual).includes(text(node.value));
  if (node.op === "startsWith") return text(actual).startsWith(text(node.value));
  if (node.op === "endsWith") return text(actual).endsWith(text(node.value));
  if (["gt", "after"].includes(node.op)) return compare(actual, node.value) > 0;
  if (node.op === "gte") return compare(actual, node.value) >= 0;
  if (["lt", "before"].includes(node.op)) return compare(actual, node.value) < 0;
  if (node.op === "lte") return compare(actual, node.value) <= 0;
  if (node.op === "between") return compare(actual, node.value[0]) >= 0 && compare(actual, node.value[1]) <= 0;
  if (node.op === "overdue") return compare(actual, now.toISOString().slice(0, 10)) < 0;
  return false;
}

export function sortWorkFlowItems(items, sort = [], mondayColumns) {
  const byId = new Map(mondayColumns?.map(c => [c.id, c]));
  const sortValue = (item, id) => {
    if (id === "item.rank") return item.rank;
    const value = itemField(item, id);
    const column = byId.get(id);
    if (!column || value == null) return value;
    if (column.type === "timeline") return value.start;
    if (column.type === "status") return column.settings?.labels_positions_v2?.[value?.id ?? value] ?? value;
    if (column.type === "multi_select" && Array.isArray(value)) return value.map(id => column.settings?.options?.find(o => String(o.id) === String(id))?.label ?? id).join(", ");
    return value;
  };
  const rules = sort.length ? sort : [{ fieldId: "item.createdAt", direction: "desc", nulls: "last" }];
  return [...items].sort((left, right) => {
    for (const rule of rules) {
      const a = sortValue(left, rule.fieldId);
      const b = sortValue(right, rule.fieldId);
      if (empty(a) !== empty(b)) return empty(a) ? (rule.nulls === "first" ? -1 : 1) : (rule.nulls === "first" ? 1 : -1);
      const result = compare(a, b);
      if (result) return rule.direction === "desc" ? -result : result;
    }
    if (mondayColumns && left.rank !== right.rank) return String(left.rank).localeCompare(String(right.rank));
    return String(left.id).localeCompare(String(right.id));
  });
}
