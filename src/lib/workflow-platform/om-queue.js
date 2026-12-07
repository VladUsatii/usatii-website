import { firstCallWindow } from "./om-cadence";
import { displayValue } from "./display-value";

export const OM_VIEW = "om-call-queue";
export function leadClock(lead) {
  if (!lead) return null;
  if (lead.firstCallDeadline) return { label: "First call", due: lead.firstCallDeadline };
  const label = lead.kind === "Callback" ? "Callback" : lead.kind === "Rehash" ? "Rehash" : "Retry";
  // Date-only legacy rows have no promised time of day.
  const due = typeof lead.due === "string" && lead.due.includes("T") ? Date.parse(lead.due) : NaN;
  return {label, due: Number.isFinite(due) ? due : null};
}
export const outcomes = {
  scheduled: "Scheduled",
  callback: "Future Call Back",
  missed: "New Inquiry",
  rehash: "Rehash",
  dnc: "DNC/ Not Interested",
  declined: "Not Interested",
};
const localDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const omDay = (instant) => localDay.format(new Date(instant));
export function addDays(day, count) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
export function omFields(columns) {
  return Object.fromEntries(
    columns
      .filter((c) => !["deny", "redact"].includes(c.access?.readEffect))
      .map((c) => [c.label, c]),
  );
}
export function leadValue(item, fields, label) {
  const column = fields[label];
  if (label === "Marketing Status" && fields.Status?.settings?.omDisposition) {
    const status = leadValue(item, fields, "Status");
    if (status === "No Contact" || status === "Pipeline") return "New Inquiry";
    return status;
  }
  return column ? displayValue(item.values?.[column.id], column) : "";
}
function dateValue(item, fields, label) {
  return String(item.values?.[fields[label]?.id] || "").slice(0, 10);
}
export function queueLeads(items, fields, today, now = Date.now()) {
  // Without these fields we cannot reliably distinguish a callable lead from a DNC.
  if (
    !fields["Marketing Status"] ||
    !fields.Status ||
    !fields["Follow-up Date"]
  )
    return [];
  const queue = [];
  for (const item of items) {
    if (item.parentItemId || (item.state && item.state !== "active")) continue;
    const marketing = leadValue(item, fields, "Marketing Status"),
      status = leadValue(item, fields, "Status");
    if (
      marketing === "Unreachable" ||
      [marketing, status].some((s) =>
        /dnc|do not (call|contact)|not interested|dead lead|bad contact|out of scope|^sale$|scheduled|confirmed/i.test(
          s,
        ),
      )
    )
      continue;
    const follow = dateValue(item, fields, "Follow-up Date");
    const clock = item.omTiming;
    const timed =
      clock &&
      clock.board_date === follow &&
      clock.marketing === marketing &&
      clock.next_due_at;
    if (timed && (Date.parse(clock.next_due_at) > now ||
      (marketing === "New Inquiry" && clock.outcome === "missed" && clock.miss_count >= 7)))
      continue;
    const attempts = [1, 2, 3, 4, 5].some(
      (n) => item.values?.[fields["Call " + n]?.id] === true,
    );
    let kind,
      priority,
      firstCallDeadline,
      due = follow;
    if (marketing === "Rehash" || (!marketing && status === "Rehash")) {
      due = follow || (item.updatedAt && addDays(omDay(item.updatedAt), 30));
      if (!due || due > today) continue;
      kind = "Rehash";
      priority = 3;
    } else if (
      marketing === "Future Call Back" ||
      (!marketing && status === "Future Call Back")
    ) {
      if (!follow || follow > today) continue;
      kind = "Callback";
      priority = 1;
    } else if (
      ["", "New Inquiry", "Contacted", "Prospect"].includes(marketing)
    ) {
      if (!timed && follow > today) continue;
      if (
        follow ||
        attempts ||
        marketing === "Contacted" ||
        status === "No Contact"
      ) {
        if (!follow && marketing === "Contacted") continue; // Legacy Contacted alone has no reliable outcome.
        const unanswered = clock?.outcome === "missed" || status === "No Contact" ||
          (attempts && (!marketing || marketing === "New Inquiry"));
        kind = unanswered ? "New inquiry" : "Retry";
        priority = unanswered ? 4 : 2;
      } else if (
        (marketing === "New Inquiry" || !marketing) &&
        (!status || ["New Inquiry", "Pipeline"].includes(status))
      ) {
        kind = "New inquiry";
        const received = ["Received At", "Date Submitted", "Inquiry Date"].map(label => item.values?.[fields[label]?.id])
          .find(value => typeof value === "string" && /T.*(?:Z|[+-]\d\d:\d\d)$/i.test(value) && Number.isFinite(Date.parse(value)));
        const window = firstCallWindow(received || item.createdAt);
        if (window && now < window.opens) continue;
        firstCallDeadline = window?.deadline;
        // A fresh inquiry explicitly placed at the board's first rank leads the queue.
        priority = item.rank === "000000000000" ? -1 : 0;
        due = dateValue(item, fields, "Inquiry Date") || item.createdAt;
      } else continue;
    } else continue;
    queue.push({
      item,
      kind,
      priority,
      firstCallDeadline,
      due: timed ? new Date(clock.next_due_at).toISOString() : due || "",
    });
  }
  return queue.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.due.localeCompare(b.due) ||
      String(a.item.createdAt || "").localeCompare(
        String(b.item.createdAt || ""),
      ) ||
      a.item.id.localeCompare(b.item.id),
  );
}
export function dispositionValues(
  item,
  fields,
  outcome,
  date,
  today,
  exhausted = false,
) {
  const values = {};
  function write(label, value) {
    const column = fields[label];
    if (!column || column.readOnly)
      throw Error("The Leads board field " + label + " is unavailable.");
    if (column.type === "status") {
      const option = column.settings?.options?.find((o) => o.label === value);
      if (!option)
        throw Error("The Leads board is missing the " + value + " status.");
      value = option.id;
    }
    values[column.id] = value;
  }
  if (!Object.hasOwn(outcomes, outcome)) throw Error("Choose a call outcome.");
  if (
    !exhausted &&
    ["scheduled", "callback", "missed"].includes(outcome) &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      date < today ||
      addDays(date, 0) !== date)
  )
    throw Error("Choose a valid date today or later.");
  let marketing = exhausted ? "Rehash" : outcomes[outcome];
  const options = fields["Marketing Status"]?.settings?.options || [];
  if (outcome === "dnc") marketing = options.find(option => /^(dnc|do not contact|do not call)$/i.test(option.label))?.label || marketing;
  if (outcome === "declined" && !options.some(option => option.label === marketing))
    marketing = outcomes.dnc;
  write("Marketing Status", marketing);
  write(
    "Follow-up Date",
    ["callback", "missed", "rehash"].includes(outcome)
      ? date
      : null,
  );
  if (outcome === "scheduled") write("Appointment", date);
  if (outcome === "missed") write("Status", "No Contact");
  if (outcome === "callback") write("Status", "Future Call Back");
  if (outcome === "rehash") write("Status", "Rehash");
  if (fields.Status?.settings?.omDisposition)
    write("Status", exhausted ? "Rehash" : outcome === "missed" ? "No Contact" : marketing);
  return values;
}

export function callAttemptValues(item, fields, user) {
  if (fields.Setter?.type !== "person_refs" || !user?.id)
    throw Error("The Leads board requires an employee Setter.");
  const values = { [fields.Setter.id]: [{id: String(user.id), label: user.name || user.email}] };
  const attempt = [1, 2, 3, 4, 5].map(n => fields["Call " + n])
    .find(column => column && item.values?.[column.id] !== true);
  if (attempt) values[attempt.id] = true;
  return values;
}
