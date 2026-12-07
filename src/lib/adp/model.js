import { createHash } from "node:crypto";
import { z } from "zod";

export const adpError = (message, status = 400) => Object.assign(new Error(message), { status });
const identifier = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/);
export const personSchema = z.object({ kind: z.enum(["employee", "installer"]), personId: z.string().regex(/^[1-9]\d*$/) });
export const scheduleSchema = z.object({
  enabled: z.boolean().default(false), direction: z.enum(["import", "export", "both"]).default("import"),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).default("18:00"),
  timeZone: z.string().max(100).refine(value => { try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; } }).default("America/New_York"),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).default([1, 2, 3, 4, 5]),
  lookbackDays: z.number().int().min(1).max(90).default(14),
});
export const mappingSchema = personSchema.extend({
  associateOID: identifier, workAssignmentID: identifier, positionID: identifier,
  regularCode: identifier.or(z.literal("")), travelCode: identifier.or(z.literal("")),
  importEnabled: z.boolean().default(false), exportEnabled: z.boolean().default(false),
  timeZone: scheduleSchema.shape.timeZone,
  schedule: scheduleSchema.default(() => scheduleSchema.parse({})),
}).refine(m => !m.exportEnabled || Boolean(m.regularCode && m.travelCode), "Set pay codes before enabling exports.");
export const rangeSchema = z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
  .refine(value => Date.parse(value.to) > Date.parse(value.from) && Date.parse(value.to) - Date.parse(value.from) <= 90 * 86400000, "Choose a range of up to 90 days.");
export const timeReadRangeSchema = z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) }).refine(value => Date.parse(value.to)>Date.parse(value.from) && Date.parse(value.to)-Date.parse(value.from)<=366*86400000);
export const fingerprint = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const exportReviewFingerprint = (entries, mappingRevision) => fingerprint([mappingRevision, [...entries].sort((a, b) => a.entryID.localeCompare(b.entryID))]);
export function localDay(value, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// Scan actual UTC minutes: DST gaps are skipped and repeated wall times run once.
export function nextScheduledAt(schedule, after = new Date(), lastScheduledAt = null) {
  if (!schedule.enabled) return null;
  const start = +new Date(after), formatter = new Intl.DateTimeFormat("en-US", { timeZone: schedule.timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const [hour, minute] = schedule.time.split(":");
  const alreadyRanDay = localDay(start, schedule.timeZone);
  const current = Object.fromEntries(formatter.formatToParts(new Date(start)).map(part => [part.type, part.value]));
  for (let at = Math.floor(start / 60000) * 60000 + 60000; at < start + 9 * 86400000; at += 60000) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(at)).map(part => [part.type, part.value]));
    if (parts.hour === hour && parts.minute === minute && schedule.weekdays.includes(days.indexOf(parts.weekday))) {
      if (lastScheduledAt && localDay(at, schedule.timeZone) === localDay(lastScheduledAt, schedule.timeZone)) continue;
      if (localDay(at, schedule.timeZone) === alreadyRanDay && `${current.hour}:${current.minute}` >= schedule.time) continue;
      return new Date(at).toISOString();
    }
  }
  throw adpError("Unable to calculate the next schedule.");
}

export function exportEntries(detail, mapping, { customerId = null, from, to } = {}) {
  if (customerId && mapping.kind === "employee") throw adpError("Employee shifts do not have customer assignments. Select installers for a customer export.");
  const shifts = new Map((detail.shifts || []).filter(shift => !shift.open && shift.endedAt && (!customerId || String(shift.customerId) === customerId)).map(shift => [String(shift.id), shift]));
  const grouped = new Map();
  for (const line of detail.pay?.lines || []) {
    const shift = shifts.get(String(line.shiftId));
    if (!shift || (from && Date.parse(shift.startedAt) < Date.parse(from)) || (to && Date.parse(shift.endedAt) > Date.parse(to))) continue;
    const key = `${mapping.kind}:${mapping.personId}:${line.shiftId}:${line.day}:${line.timeType}`;
    const entry = grouped.get(key) || { entryID: `RI${fingerprint(key).slice(0, 28)}`, shiftId: String(line.shiftId), day: line.day, timeType: line.timeType, hours: 0, startedAt: shift.startedAt, endedAt: shift.endedAt, customerId: shift.customerId || null, entryCode: line.timeType === "travel" ? mapping.travelCode : mapping.regularCode };
    entry.hours += line.hours;
    grouped.set(key, entry);
  }
  return [...grouped.values()].filter(entry => entry.hours > 0).map(entry => {
    const seconds = Math.round(entry.hours * 3600);
    return { ...entry, hours: seconds / 3600, timeDuration: `PT${seconds}S`, fingerprint: fingerprint([entry.day, entry.entryCode, seconds]) };
  });
}

export function exportPayload(mapping, entries) {
  return { events: [{ eventID: "0", serviceCategoryCode: { codeValue: "core" }, eventNameCode: { codeValue: "time-entries.modify" },
    data: { eventContext: { associateOID: mapping.associateOID, workAssignmentID: mapping.workAssignmentID }, transform: { timeEntries: entries.map((entry, index) => ({
      itemID: String(index), entryID: entry.entryID, entryDate: entry.day, entryCode: { codeValue: entry.entryCode },
      entryTypeCode: { codeValue: "hours" }, eventTypeCode: { codeValue: "hoursEntry" }, timeDuration: entry.timeDuration, _changeCode: "add",
    })) } } }] };
}

export function durationHours(value) {
  const match = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(String(value || ""));
  return match ? Number(match[1] || 0) * 24 + Number(match[2] || 0) + Number(match[3] || 0) / 60 + Number(match[4] || 0) / 3600 : null;
}

// Explicit position mapping prevents importing another job held by the same worker.
export function importEntries(payload, mapping, range) {
  if (!Array.isArray(payload.teamTimeCards)) throw adpError("ADP returned an unsupported timecard response.", 502);
  const entries = [];
  for (const team of payload.teamTimeCards) for (const card of team.timeCards || []) {
    if (String(card.associateOID || team.associateOID) !== mapping.associateOID || String(card.positionID) !== mapping.positionID) continue;
    if (!Array.isArray(card.dayEntries)) throw adpError("ADP did not return expanded day entries for this timecard.", 502);
    for (const day of card.dayEntries) for (const entry of day.timeEntries || []) {
      const entryId = String(entry.entryID || "");
      const date = entry.entryDate || day.entryDate || day.date;
      if (!entryId || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw adpError("An ADP time entry is missing its stable ID or work date.", 502);
      if (date < localDay(range.from, mapping.timeZone) || date > localDay(Date.parse(range.to) - 1, mapping.timeZone)) continue;
      const startedAt = entry.startPeriod?.startDateTime || null, endedAt = entry.endPeriod?.endDateTime || null;
      if ((startedAt && !z.iso.datetime({ offset: true }).safeParse(startedAt).success) || (endedAt && !z.iso.datetime({ offset: true }).safeParse(endedAt).success)) throw adpError("ADP returned time without a supported timezone offset.", 502);
      const open = Boolean(startedAt && !endedAt);
      const measured = startedAt && endedAt ? (Date.parse(endedAt) - Date.parse(startedAt)) / 3600000 : null;
      const hours = durationHours(entry.timeDuration) ?? measured;
      if ((!open && hours == null) || (hours != null && (!Number.isFinite(hours) || hours < 0 || hours > 168))) throw adpError("An ADP entry has an unsupported duration. No changes were applied for this person.", 502);
      const code = entry.entryCode?.codeValue || "";
      const normalized = { entryId, day: date, startedAt, endedAt, hours: open ? null : hours, open, entryCode: code, timeType: code && code === mapping.travelCode ? "travel" : code && code === mapping.regularCode ? "regular" : "other", source: "adp", payload: entry };
      entries.push({ ...normalized, fingerprint: fingerprint([date, code, open ? null : Math.round(hours * 3600)]) });
    }
  }
  return entries;
}

export function confirmationState(response) {
  const body = response.body || {}, messages = [body.confirmMessage, ...(body.events || []).map(event => event.confirmMessage)].filter(Boolean);
  if (response.status === 207) return "review";
  const statuses = messages.map(message => String(message.requestStatusCode?.codeValue || "").toLowerCase());
  function containsFailure(value) {
    if (!value || typeof value !== "object") return false;
    if (Array.isArray(value)) return value.some(containsFailure);
    if (value.protocolStatusCode && Number(value.protocolStatusCode.codeValue) >= 400) return true;
    const code = String(value.codeValue || "");
    if (/^(err_|exp_)/i.test(code) || /^(error|fatal|failure|failed)$/i.test(code)) return true;
    return Object.values(value).some(containsFailure);
  }
  const failures = containsFailure(body) || messages.some(message => (message.resourceMessages || []).some(resource => {
    const code = resource.processStatusCode?.codeValue;
    return code && !["success", "succeeded", "completed"].includes(String(code).toLowerCase());
  }));
  if (failures || statuses.some(status => ["failed", "failure", "error", "partialsuccess", "partiallyfailed"].includes(status))) return "review";
  if (response.status === 202 || statuses.some(status => ["pending", "received", "inprogress", "processing"].includes(status))) return "pending";
  // A 2xx alone does not prove time has been posted to an ADP timecard.
  return statuses.length && statuses.every(status => ["success", "succeeded", "completed"].includes(status)) ? "succeeded" : "review";
}

export function csvText(rows) {
  return rows.map(row => row.map(value => { const text = String(value ?? ""); return `"${(/^[\s]*[=+@-]/.test(text) ? "'" : "") + text.replaceAll('"', '""')}"`; }).join(",")).join("\r\n");
}
