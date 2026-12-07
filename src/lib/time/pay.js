import { fromZonedDateTime } from "../calendar-time";

const DAY_MS = 86_400_000;

function localDay(iso, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function weekKey(day) {
  const date = new Date(`${day}T12:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - offset * DAY_MS).toISOString().slice(0, 10);
}

import { shiftChangeSummary } from "./managed-shifts";

export function applyTimeAdjustments(shifts, adjustments = []) {
  const byShift = new Map(adjustments.filter((item) => item.shiftId).map((item) => [String(item.shiftId), item]));
  const corrected = shifts.map((shift) => {
    const adjustment = byShift.get(String(shift.id));
    if (!adjustment) return shift;
    const startedAt = adjustment.startedAt || shift.startedAt;
    const endedAt = adjustment.endedAt || shift.endedAt;
    const mealMinutes = Number(adjustment.mealMinutes ?? shift.mealMinutes);
    const workedHours = endedAt ? Math.max(0, (new Date(endedAt) - new Date(startedAt)) / 3_600_000 - mealMinutes / 60) : shift.workedHours;
    const timePeriods = shift.timePeriods?.map((period, index, periods) => ({ ...period, startedAt: index === 0 ? startedAt : period.startedAt, endedAt: index === periods.length - 1 ? endedAt : period.endedAt }));
    return { ...shift, correctionSummary: adjustment.reason && shiftChangeSummary(shift,{...shift,startedAt,endedAt,mealMinutes},adjustment.reason), startedAt, endedAt, mealMinutes, workedHours, timePeriods, corrected: true, correctionId: adjustment.correctionId };
  });
  for (const adjustment of adjustments.filter((item) => !item.shiftId)) {
    const startedAt = adjustment.startedAt, endedAt = adjustment.endedAt;
    if (!startedAt || !endedAt) continue;
    const mealMinutes = Number(adjustment.mealMinutes || 0);
    corrected.push({ correctionSummary: adjustment.reason && shiftChangeSummary(null,adjustment,adjustment.reason), id: `adjustment-${adjustment.id}`, startedAt, endedAt, mealMinutes, workedHours: Math.max(0, (new Date(endedAt) - new Date(startedAt)) / 3_600_000 - mealMinutes / 60), open: false, corrected: true, correctionId: adjustment.correctionId });
  }
  return corrected.sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
}

// Split paid time at local midnight, rate changes and report boundaries.
// Raw shifts retain actual lunch intervals; approved corrections have only a
// lunch total, so distribute that unpaid time proportionally across the shift.
function basePaidSegments(shift) {
  const start = +new Date(shift.startedAt), end = +new Date(shift.endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const hours = Math.max(0, Number(shift.workedHours || 0));
  if ((!shift.corrected || shift.correctedMealPunches) && shift.mealPeriods?.length) {
    let cursor = start;
    const result = [];
    for (const meal of shift.mealPeriods) {
      const mealStart = Math.min(end, Math.max(cursor, +new Date(meal.startedAt)));
      const mealEnd = Math.min(end, Math.max(mealStart, +new Date(meal.endedAt)));
      if (mealStart > cursor) result.push({ start: cursor, end: mealStart, factor: 1 });
      cursor = mealEnd;
    }
    if (cursor < end) result.push({ start: cursor, end, factor: 1 });
    return result;
  }
  return [{ start, end, factor: Math.min(1, hours * 3_600_000 / (end - start)) }];
}

function paidSegments(shift) {
  const periods = shift.timePeriods?.length ? shift.timePeriods : [{ startedAt: shift.startedAt, endedAt: shift.endedAt, timeType: shift.timeType || "regular" }];
  return basePaidSegments(shift).flatMap(segment => periods.map(period => ({
    start: Math.max(segment.start, +new Date(period.startedAt)),
    end: Math.min(segment.end, +new Date(period.endedAt || shift.endedAt)),
    factor: segment.factor, timeType: period.timeType,
  })).filter(segment => segment.end > segment.start));
}

function nextLocalMidnight(at, timeZone) {
  const day = localDay(at, timeZone);
  let low = at, high = at + 2 * DAY_MS;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (localDay(middle, timeZone) === day) low = middle;
    else high = middle;
  }
  return high;
}

// Allocate each weekly agreement across seven payroll dates. Differences of
// rounded cumulative amounts make adjacent date ranges reconcile to the cent.
function salaryForRange(policies, start, end, timeZone) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !policies.some(p => p.payType === "salary")) return [];
  const lastDay = localDay(end - 1, timeZone);
  const weeks = new Map();
  for (let day = localDay(start, timeZone); day <= lastDay; day = new Date(Date.parse(day) + DAY_MS).toISOString().slice(0,10)) {
    const policy = policies.find(p => p.effectiveFrom <= day);
    if (policy?.payType !== "salary" || !policy.annualSalaryCents) continue;
    const week = weekKey(day);
    const offset = (Date.parse(day) - Date.parse(week)) / DAY_MS;
    const weekly = Math.round(policy.annualSalaryCents / 52);
    const nextDay = new Date(Date.parse(day) + DAY_MS).toISOString().slice(0,10);
    const dayStart = Date.parse(fromZonedDateTime(day + "T00:00", timeZone));
    const dayEnd = Date.parse(fromZonedDateTime(nextDay + "T00:00", timeZone));
    const elapsed = instant => Math.max(0, Math.min(1, (instant - dayStart) / (dayEnd - dayStart)));
    const cumulative = instant => Math.round(weekly * (offset + elapsed(instant)) / 7);
    const amount = cumulative(end) - cumulative(start);
    weeks.set(week, (weeks.get(week) || 0) + amount);
  }
  return [...weeks].map(([week, amountCents]) => ({week, amountCents}));
}

export function calculateTimePay(shifts, policy, { timeZone = "America/Los_Angeles", from = null, to = null } = {}) {
  const dailyHours = new Map(), weeklyRegularHours = new Map();
  const policies = Array.isArray(policy) ? policy.filter(Boolean).sort((a, b) => String(b.effectiveFrom).localeCompare(String(a.effectiveFrom))) : [policy].filter(Boolean);
  const rangeStart = from ? +new Date(from) : -Infinity, rangeEnd = to ? +new Date(to) : Infinity;
  const segments = shifts.filter(shift => shift.endedAt).flatMap(shift => paidSegments(shift).map(segment => ({ ...segment, shift }))).sort((a, b) => a.start - b.start);
  let regularHours = 0, overtimeHours = 0, travelHours = 0, salaryHours = 0, estimatedGrossCents = 0, hasHourlyRate = false, missingRate = false;
  const lines = [];
  let salaryNeedsReview = false;
  for (const segment of segments) {
    let cursor = segment.start;
    while (cursor < segment.end && cursor < rangeEnd) {
      const day = localDay(cursor, timeZone), week = weekKey(day);
      let end = Math.min(segment.end, nextLocalMidnight(cursor, timeZone), rangeEnd);
      if (cursor < rangeStart && rangeStart < end) end = rangeStart;
      const hours = (end - cursor) / 3_600_000 * segment.factor;
      const current = policies.find(item => String(item.effectiveFrom || "") <= day) || null;
      const previousDay = dailyHours.get(day) || 0, previousWeekRegular = weeklyRegularHours.get(week) || 0;
      const eligible = current?.overtimeEligible !== false;
      const dailyThreshold = Number(current?.overtimeDailyHours ?? 8), weeklyThreshold = Number(current?.overtimeWeeklyHours ?? 40);
      const dailyOvertime = eligible ? Math.max(0, previousDay + hours - dailyThreshold) - Math.max(0, previousDay - dailyThreshold) : 0;
      const nonDailyHours = hours - dailyOvertime;
      // Hours already paid as daily overtime never count a second time as weekly overtime.
      const weeklyOvertime = eligible ? Math.max(0, previousWeekRegular + nonDailyHours - weeklyThreshold) - Math.max(0, previousWeekRegular - weeklyThreshold) : 0;
      const overtime = Math.min(hours, dailyOvertime + weeklyOvertime), regular = hours - overtime;
      dailyHours.set(day, previousDay + hours);
      weeklyRegularHours.set(week, previousWeekRegular + nonDailyHours);
      if (cursor >= rangeStart) {
        regularHours += regular; overtimeHours += overtime;
        const timeType = segment.timeType;
        const rawRate = segment.shift.governmentRateCents ?? (timeType === "travel" ? current?.travelRateCents : current?.hourlyRateCents);
        const rateCents = rawRate == null ? null : Number(rawRate), multiplier = Number(current?.overtimeMultiplier ?? 1.5);
        const governmentRate = segment.shift.governmentRateCents != null;
        if (current?.payType === "salary" && (overtime > 0 || governmentRate)) salaryNeedsReview = true;
        const lineGrossCents = (governmentRate || current?.payType === "hourly") && rateCents != null ? Math.round(regular * rateCents + overtime * rateCents * multiplier) : null;
        if (lineGrossCents !== null) { hasHourlyRate = true; estimatedGrossCents += lineGrossCents; }
        else if (!current || current.payType === "hourly") missingRate = true;
        if (timeType === "travel") travelHours += hours;
        if (current?.payType === "salary" && !governmentRate) salaryHours += hours;
        const previousLine = lines.at(-1);
        if (previousLine?.shiftId === segment.shift.id && previousLine.day === day && previousLine.timeType === timeType && previousLine.policyId === (current?.id || null)) {
          previousLine.hours += hours; previousLine.regularHours += regular; previousLine.overtimeHours += overtime;
          if (lineGrossCents != null) previousLine.estimatedGrossCents += lineGrossCents;
        } else lines.push({ shiftId: segment.shift.id, governmentJobId: segment.shift.governmentJobId || null, day, week, timeType, rateCents, hours, regularHours: regular, overtimeHours: overtime, policyId: current?.id || null, estimatedGrossCents: lineGrossCents });
      }
      cursor = end;
    }
  }
  const salaryWeeks = salaryForRange(policies, rangeStart, rangeEnd, timeZone);
  const salaryBaseCents = salaryWeeks.reduce((total, week) => total + week.amountCents, 0);
  const canTotal = !missingRate && !salaryNeedsReview && (salaryWeeks.length > 0 || (hasHourlyRate && !salaryHours));
  return { salaryWeeks, salaryBaseCents, salaryNeedsReview, regularHours, overtimeHours, travelHours, salaryHours, totalHours: regularHours + overtimeHours, estimatedGrossCents: canTotal ? salaryBaseCents + estimatedGrossCents : null, missingRate, lines, payType: policies[0]?.payType || null };
}
