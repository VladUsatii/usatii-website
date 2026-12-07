export const installs = "18393403516",
  labor = "18393403275";
export const projectFields = {
  job: "text_mkz4gshz",
  closer: "multiple_person_mkz47adq",
  status: "color_mkz4w13b",
  sheets: "file_mkz4g5eq",
  FE: "numeric_mkz5jp98",
  BE: "numeric_mkz5taea",
  dateFE: "date_mkz57mgp",
  dateBE: "date_mkz5r7bt",
  links: "board_relation_mkz4eqhs",
  deposit: "date_mkz4qszd",
  final: "date_mkz4j1fd",
  depositFiles: "file_mkz4v4hz",
  finalFiles: "file_mkz4pwa7",
};
export const laborFields = {
  vendor: "color_mkz4vppg",
  projects: "board_relation_mkz3j1j5",
  FE: "numeric_mkz4vnc7",
  BE: "numeric_mkz4jw8n",
  dateFE: "date4",
  dateBE: "date_mkznp3dn",
};
export function problem(message, status = 400) {
  return Object.assign(Error(message), { status });
}
export function isDate(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function period(start, end) {
  if (
    !isDate(start) ||
    !isDate(end) ||
    start > end ||
    Date.parse(end) - Date.parse(start) > 31 * 86400000
  )
    throw problem("Select a pay period of up to 32 days.");
  return { start, end };
}
export function cents(value) {
  if (value == null || !/^\d{1,9}(?:\.\d{1,2})?$/.test(String(value)))
    return null;
  const [whole, part = ""] = String(value).split(".");
  return Number(whole) * 100 + Number(part.padEnd(2, "0"));
}
export function within(date, p) {
  return Boolean(date && date >= p.start && date <= p.end);
}
export function approval(source, input) {
  if (!source.eligible || !source.sheets.length || source.amount === null)
    throw problem(
      "Check the payable stage, commission sheet, and stage amount before approval.",
    );
  if (
    !Array.isArray(input.lines) ||
    !input.lines.length ||
    input.lines.length > 50
  )
    throw problem("Allocate the commission to at least one payee.");
  const seen = new Set();
  const lines = input.lines.map((line) => {
    const name = String(line.name || "").trim(),
      amount = cents(line.amount),
      key = name.toLowerCase();
    if (!name || name.length > 150 || seen.has(key) || !amount)
      throw problem("Use a distinct payee and positive amount on each line.");
    seen.add(key);
    return { name, amount, paidDate: "" };
  });
  const note = String(input.note || "").trim();
  if (note.length > 1500) throw problem("Shorten the review note.");
  const differs =
    lines.reduce((sum, l) => sum + l.amount, 0) !== source.amount ||
    JSON.stringify(lines.map((l) => [l.name, l.amount]).sort()) !==
      JSON.stringify(source.allocations.map((l) => [l.name, l.amount]).sort());
  if (
    (differs || source.date || source.allocations.some((l) => l.date)) &&
    !note
  )
    throw problem(
      "Record why the allocation is correct and how any existing payment dates were checked.",
    );
  if (input.verified !== true)
    throw problem("Confirm the sheet, payees, amount and unpaid status.");
  return { lines, note };
}

export function payrollCsv(data, p) {
  const rows = [
    [
      "Employee",
      "Job Number",
      "Project",
      "FE",
      "BE",
      "Date FE",
      "Date BE",
      "Period start",
      "Period end",
    ],
  ];
  for (const row of data.rows) {
    const lines = data.comparison
      ? row.allocations.filter((l) => within(l.date, p))
      : row.state === "Approved"
        ? row.lines.filter((l) => !l.paidDate)
        : [];
    for (const l of lines) {
      const fe = row.stage === "FE",
        amount = (l.amount / 100).toFixed(2);
      rows.push([
        l.name,
        row.job,
        row.customer,
        fe ? amount : "",
        fe ? "" : amount,
        fe ? l.date || "" : "",
        fe ? "" : l.date || "",
        p.start,
        p.end,
      ]);
    }
  }
  const escape = (v) => {
    let text = String(v);
    if (/^\s*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return rows.map((r) => r.map(escape).join(",")).join("\r\n");
}

// The commission workbook has one tab per biweekly Friday check date.
export function commissionCycle(now = new Date(), offset = 0) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const day = 86400000;
  const anchor = Date.UTC(2026, 10, 20);
  const end =
    anchor +
    (Math.ceil((Date.parse(today + "T00:00:00Z") - anchor) / (14 * day)) +
      offset) *
      14 *
      day;
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  return { start: iso(end - 13 * day), end: iso(end) };
}
