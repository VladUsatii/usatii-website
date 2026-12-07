const dayMs = 86400000;
const zone = "America/New_York";
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
const offset = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" });
const isoDay = ms => new Date(ms).toISOString().slice(0, 10);

function midnight(day) {
  const noon = new Date(Date.parse(day) + 12 * 3600000);
  const zoneOffset = offset.formatToParts(noon).find(part => part.type === "timeZoneName").value.slice(3);
  const candidate = new Date(day + "T00:00:00" + zoneOffset);
  const midnightOffset = offset.formatToParts(candidate).find(part => part.type === "timeZoneName").value.slice(3);
  return new Date(day + "T00:00:00" + midnightOffset).toISOString();
}

export const easternDay = date => dayKey.format(date);
const firstStart = Date.parse("2026-11-02");
const fortnight = 14 * dayMs;

export function easternRangeBounds(startDay, endDay) {
  return { from: midnight(startDay), to: midnight(isoDay(Date.parse(endDay) + dayMs)) };
}

export function paypalPeriod(startDay, endDay) {
  for (const day of [startDay, endDay]) {
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        !Number.isFinite(Date.parse(day)) || isoDay(Date.parse(day)) !== day) {
      throw new Error("Choose valid invoice dates.");
    }
  }
  const end = Date.parse(endDay);
  if (end < Date.parse(startDay) || end - Date.parse(startDay) >= 365 * dayMs) {
    throw new Error("Choose an invoice range of up to 365 days.");
  }
  const untilFriday = (5 - new Date(end).getUTCDay() + 7) % 7 || 7;
  return { startDay, endDay, payday: isoDay(end + untilFriday * dayMs),
    ...easternRangeBounds(startDay, endDay) };
}

function periodAt(start) {
  return paypalPeriod(isoDay(start), isoDay(start + 13 * dayMs));
}

export function nearbyPaypalPeriods(now = new Date()) {
  const today = Date.parse(easternDay(now));
  const current = firstStart + Math.floor((today - firstStart) / fortnight) * fortnight;
  return [periodAt(current - fortnight), periodAt(current), periodAt(current + fortnight)];
}

export function duePaypalPeriods(now) {
  const today = easternDay(now);
  const periods = [];
  for (let start = firstStart; isoDay(start) <= today; start += fortnight) {
    const period = periodAt(start);
    if (period.payday <= today) periods.push(period);
  }
  return periods;
}

export function overlapsRange(ranges, start, end) {
  return ranges.some(({ startDay, endDay }) => startDay <= end && endDay >= start);
}

export function isUnpaidPaypalInvoice(status) {
  return ["SENT", "UNPAID", "VIEWED"].includes(status);
}
