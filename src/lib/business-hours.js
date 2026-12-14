import { fromZonedDateTime, shiftDateKey, zonedDateTime } from "./calendar-time.js";

export const BUSINESS_HOURS = Object.freeze({
  0: { label: "Closed", closed: true },
  1: { label: "9am-6pm", openMinute: 9 * 60, closeMinute: 18 * 60 },
  2: { label: "9am-6pm", openMinute: 9 * 60, closeMinute: 18 * 60 },
  3: { label: "9am-6pm", openMinute: 9 * 60, closeMinute: 18 * 60 },
  4: { label: "9am-6pm", openMinute: 9 * 60, closeMinute: 18 * 60 },
  5: { label: "9am-6pm", openMinute: 9 * 60, closeMinute: 18 * 60 },
  6: { label: "Appointment only", openMinute: 9 * 60, closeMinute: 18 * 60, appointmentOnly: true },
});

export function businessHoursForDate(value) {
  const date = value instanceof Date ? value : new Date(`${value}T12:00:00`);
  return BUSINESS_HOURS[date.getDay()];
}

export function isWithinBusinessHours(dateValue, timeKey, durationMinutes = 0) {
  const hours = businessHoursForDate(dateValue);
  if (!hours || hours.closed) return false;
  const [hour, minute] = String(timeKey).split(":").map(Number);
  const start = hour * 60 + minute;
  return Number.isFinite(start) && start >= hours.openMinute && start + durationMinutes <= hours.closeMinute;
}

export function closedCalendarBlocks(dateValue, gridStartHour = 8, gridEndHour = 18) {
  const hours = businessHoursForDate(dateValue);
  const gridStart = gridStartHour * 60;
  const gridEnd = gridEndHour * 60;
  if (!hours || hours.closed) return [{ top: 0, height: gridEnd - gridStart, label: "Closed" }];
  const blocks = [];
  if (hours.openMinute > gridStart) blocks.push({ top: 0, height: Math.min(gridEnd, hours.openMinute) - gridStart, label: "Closed" });
  if (hours.closeMinute < gridEnd) blocks.push({ top: Math.max(0, hours.closeMinute - gridStart), height: gridEnd - Math.max(gridStart, hours.closeMinute), label: "Closed" });
  return blocks.filter((block) => block.height > 0);
}

// Project Pacific opening hours onto a viewer's local calendar date.
export function localClosedCalendarBlocks(day, zone) {
  const openings = [];
  const midnight = Date.parse(day + "T00:00:00Z");
  for (const delta of [-1, 0, 1]) {
    const pacificDay = shiftDateKey(day, delta);
    const hours = businessHoursForDate(pacificDay);
    if (hours.closed) continue;
    const localMinute = minute => {
      const time = String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
      const instant = fromZonedDateTime(pacificDay + "T" + time, "America/Los_Angeles");
      return (Date.parse(zonedDateTime(instant, zone) + ":00Z") - midnight) / 60000;
    };
    const start = Math.max(0, localMinute(hours.openMinute));
    const end = Math.min(1440, localMinute(hours.closeMinute));
    if (start < end) openings.push({ start, end, appointmentOnly: hours.appointmentOnly });
  }
  const blocks = [];
  const label = openings.some(open => open.appointmentOnly) ? "Closed · Saturday by appointment" : "Closed";
  let cursor = 0;
  for (const { start, end } of openings) {
    if (cursor < start) blocks.push({ top: cursor, height: start - cursor, label });
    cursor = end;
  }
  if (cursor < 1440) blocks.push({ top: cursor, height: 1440 - cursor, label });
  return blocks;
}
