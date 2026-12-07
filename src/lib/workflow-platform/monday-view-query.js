// Compile saved Monday rules at read time so relative dates advance without a sync.
function unavailable() {
  throw Object.assign(new Error("This Monday view references an unavailable field or filter."), { code: "MONDAY_VIEW_UNAVAILABLE", status: 409 });
}

function dateWindow(value, now, timezone, firstDay) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return [value, value];
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = key => Number(parts.find(p => p.type === key).value);
  const today = new Date(Date.UTC(part("year"), part("month") - 1, part("day")));
  const day = shift => new Date(today.getTime() + shift * 86400000).toISOString().slice(0, 10);
  const offsets = { TODAY: 0, TOMORROW: 1, YESTERDAY: -1 };
  if (Object.hasOwn(offsets, value)) return [day(offsets[value]), day(offsets[value])];
  if (value === "FUTURE_DATETIME") return [day(1), "9999-12-31"];
  const weeks = { THIS_WEEK: 0, ONE_WEEK_AGO: -1, ONE_WEEK_FROM_NOW: 1 };
  if (Object.hasOwn(weeks, value)) {
    const first = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(firstDay);
    if (first < 0) unavailable();
    const start = weeks[value] * 7 - (today.getUTCDay() - first + 7) % 7;
    return [day(start), day(start + 6)];
  }
  const months = { THIS_MONTH: 0, ONE_MONTH_AGO: -1, ONE_MONTH_FROM_NOW: 1 };
  if (!Object.hasOwn(months, value)) unavailable();
  const month = today.getUTCMonth() + months[value];
  return [new Date(Date.UTC(today.getUTCFullYear(), month, 1)), new Date(Date.UTC(today.getUTCFullYear(), month + 1, 0))].map(d => d.toISOString().slice(0, 10));
}

export function mondayViewQuery(presentation, columns, groups, identities = [], now = new Date()) {
  const bySource = new Map(columns.filter(c => c.settings?.sourceLevel !== "subitem").map(c => [c.settings?.sourceColumnId, c]));
  const field = id => id === "name" ? { id: "item.name" } : id === "group" ? { id: "item.groupId" } : bySource.get(id) || unavailable();
  const rule = input => {
    const column = field(input.column_id);
    const op = String(input.operator).toUpperCase();
    let values = input.compare_value;
    if (!Array.isArray(values)) unavailable();
    if (op === "BETWEEN" && values.length === 2) return { op: "between", fieldId: column.id, value: values };
    if (!["ANY_OF", "NOT_ANY_OF"].includes(op)) unavailable();
    const negative = op === "NOT_ANY_OF";
    if (column.type === "date") {
      const ranges = values.map(v => ({ op: "between", fieldId: column.id, value: dateWindow(v, now, presentation.timezone || "America/New_York", presentation.firstDay || "monday") }));
      const condition = ranges.length === 1 ? ranges[0] : { op: "or", children: ranges };
      return negative ? { op: "not", children: [condition] } : condition;
    }
    if (column.id === "item.groupId") {
      values = input.compare_attribute?.toUpperCase() === "LABEL" ? groups.filter(g => values.includes(g.title)).map(g => g.id)
        : identities.filter(m => m.source_kind === "group" && values.includes(m.source_id)).map(m => m.destination_id);
    } else if (["person_refs", "team_refs", "assignee_refs"].includes(column.type)) {
      values = values.flatMap(v => {
        const match = /^(person|team)-(\d+)$/.exec(v);
        if (!match) unavailable();
        const identity = identities.find(m => m.source_kind === match[1] && m.source_id === match[2]);
        return [`monday:${match[1]}:${match[2]}`, ...(identity ? [identity.destination_id] : [])];
      });
    } else if (column.settings?.options) {
      values = values.map(v => (column.settings.options.find(o => String(o.id) === String(v) || o.label === v)?.id ?? v));
    }
    return { op: negative ? "notIn" : "in", fieldId: column.id, value: values, nulls: negative ? "match" : "exclude" };
  };
  const group = input => {
    const children = [...(input.rules || []).map(rule), ...(input.groups || []).map(group)].filter(Boolean);
    if (!children.length) return null;
    const op = String(input.operator || "and").toLowerCase();
    if (!["and","or"].includes(op)) unavailable();
    return children.length === 1 ? children[0] : { op, children };
  };
  return { version: 1, where: presentation.sourceFilter ? group(presentation.sourceFilter) : null,
    sort: (presentation.sourceSort || []).map(s => ({ fieldId: field(s.column_id).id, direction: String(s.direction).toLowerCase(), nulls: String(s.direction).toLowerCase() === "desc" ? "last" : "first" })) };
}
