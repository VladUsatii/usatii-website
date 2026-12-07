export const AVAILABILITY_BOARD_ID = process.env.NEXT_PUBLIC_USATII_AVAILABILITY_BOARD_ID || "";
export const AVAILABILITY_VIEW = "sales-availability";
export const SALES_ZONE = "America/Los_Angeles";

export function shiftDay(day, count) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function weekStart(day) {
  return shiftDay(day, -((new Date(day + "T12:00:00Z").getUTCDay() + 6) % 7));
}

// Clip and merge half-open intervals. Two adjacent reports can cover a full day.
export function dailyRanges(rows, day) {
  const start = day + "T00:00",
    end = shiftDay(day, 1) + "T00:00";
  const ranges = rows
    .filter((r) => r.from < end && r.until > start)
    .map((r) => [
      r.from < start ? start : r.from,
      r.until > end ? end : r.until,
    ])
    .sort((a, b) => a[0].localeCompare(b[0]));
  const merged = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (!last || range[0] > last[1]) merged.push(range);
    else if (range[1] > last[1]) last[1] = range[1];
  }
  return merged;
}
