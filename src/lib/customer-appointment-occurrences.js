import { zonedDateTime, fromZonedDateTime } from "@/lib/calendar-time";
const MAX_OCCURRENCES = 4000;

function validDate(value) {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function advance(first, recurrence, index, timeZone) {
  const wall = zonedDateTime(first,timeZone);
  const date = new Date(`${wall}:00Z`);
  const day = date.getUTCDate();
  if (recurrence === "daily") date.setUTCDate(day + index);
  else if (recurrence === "weekly") date.setUTCDate(day + 7 * index);
  else if (recurrence === "monthly") { date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth()+index); date.setUTCDate(day); if(date.getUTCDate()!==day)return null; }
  else if (recurrence === "yearly") { const month=date.getUTCMonth();date.setUTCFullYear(date.getUTCFullYear()+index);if(date.getUTCMonth()!==month)return null; }
  else return null;
  try { return new Date(fromZonedDateTime(date.toISOString().slice(0,16),timeZone)); } catch { return null; }
}

export function expandCustomerAppointmentOccurrences(entry, { from, to } = {}) {
  const windowStart = validDate(from);
  const windowEnd = validDate(to);
  const firstStart = validDate(entry?.startsAt);
  if (!windowStart || !windowEnd || !firstStart || windowEnd <= windowStart) return [];
  const firstEnd = validDate(entry?.endsAt) || new Date(firstStart.getTime() + 3600000);
  const duration = Math.max(1, firstEnd.getTime() - firstStart.getTime());
  const recurrence = String(entry?.metadata?.recurrence || "none");
  const recurrenceEnd = entry?.metadata?.recurrenceEnd
    ? validDate(fromZonedDateTime(`${entry.metadata.recurrenceEnd}T23:59`, entry.metadata?.timezone || "UTC"))
    : windowEnd;
  const finalStart = recurrence === "none" ? firstStart : (recurrenceEnd || firstStart);
  const occurrences = [];

  for (let cursor = new Date(firstStart), count = 0; cursor <= finalStart && cursor < windowEnd && count < MAX_OCCURRENCES; count += 1) {
    const end = new Date(cursor.getTime() + duration);
    if (cursor < windowEnd && end > windowStart) {
      occurrences.push({
        ...entry,
        occurrenceId: `${entry.id}:${cursor.toISOString()}`,
        seriesEntryId: String(entry.id),
        startsAt: cursor.toISOString(),
        endsAt: end.toISOString(),
        isRecurringOccurrence: cursor.getTime() !== firstStart.getTime(),
      });
    }
    if (recurrence === "none") break;
    let next;
    do { count += 1; next = advance(firstStart, recurrence, count, entry.metadata?.timezone || "UTC"); } while (!next && count < MAX_OCCURRENCES);
    if (!next || next <= cursor) break;
    cursor = next;
    count -= 1;
  }
  return occurrences;
}

export function customerAppointmentOverlaps(entries, { from, to, excludeEntryId = null } = {}) {
  const excluded = String(excludeEntryId || "");
  return (entries || []).flatMap((entry) => {
    if (excluded && String(entry.id) === excluded) return [];
    return expandCustomerAppointmentOccurrences(entry, { from, to });
  });
}

export function calendarDropTimeKey({ clientY, columnTop, startHour = 0, endHour = 24, headerHeight = 65, snapMinutes = 5, durationMinutes = 5 } = {}) {
  const snap = Math.max(1, Number(snapMinutes) || 5);
  const duration = Math.max(snap, Number(durationMinutes) || snap);
  const availableMinutes = Math.max(0, (endHour - startHour) * 60 - duration);
  const raw = Number(clientY) - Number(columnTop) - headerHeight;
  if (!Number.isFinite(raw)) return null;
  const offset = Math.min(availableMinutes, Math.round(Math.max(0, raw) / snap) * snap);
  const total = startHour * 60 + offset;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function calendarDragTimeKey({ clientY, gridTop, grabOffset = 0, snapMinutes = 5, durationMinutes = 5 } = {}) {
  return calendarDropTimeKey({ clientY: Number(clientY) - Number(grabOffset || 0), columnTop: gridTop, headerHeight: 0, snapMinutes, durationMinutes });
}
