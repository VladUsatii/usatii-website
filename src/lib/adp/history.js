import { fromZonedDateTime, shiftDateKey, zonedDateTime } from "../calendar-time";
import { periodFor } from "../time/register-periods";

// ADP looks up history by the original pay-period start, including periods
// that started in December 2025. Only import work dates belonging to 2026.
export function historyWindows(timeZone, now = new Date()) {
  const today = zonedDateTime(now, timeZone).slice(0, 10);
  const through = today < "2026-12-31" ? today : "2026-12-31";
  const windows = [];
  for (const cadence of ["WEEK", "BWKY"]) {
    let period = periodFor(cadence, "2026-01-01");
    while (period.start <= through && through >= "2026-01-01") {
      const first = period.start < "2026-01-01" ? "2026-01-01" : period.start;
      const last = period.end < through ? period.end : through;
      windows.push({
        periodStart: period.start,
        from: fromZonedDateTime(first + "T00:00", timeZone),
        to: fromZonedDateTime(shiftDateKey(last, 1) + "T00:00", timeZone),
        version: today <= period.end ? today : "closed",
      });
      period = periodFor(cadence, shiftDateKey(period.end, 1));
    }
  }
  return windows;
}
