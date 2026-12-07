export const CLOCK_ACTIONS = ["clock_in", "meal_start", "meal_end", "clock_out", "time_type_change"];

export function allowedClockActions(lastAction) {
  if (!lastAction || lastAction === "clock_out") return ["clock_in"];
  if (lastAction === "clock_in" || lastAction === "meal_end") return ["meal_start", "clock_out"];
  if (lastAction === "meal_start") return ["meal_end"];
  return [];
}

export function distanceMeters(aLat, aLng, bLat, bLng) {
  if ([aLat, aLng, bLat, bLng].some(value => value == null)) return null;
  const values = [aLat, aLng, bLat, bLng].map(Number);
  if (values.some((value) => !Number.isFinite(value))) return null;
  const [lat1, lng1, lat2, lng2] = values.map((value) => value * Math.PI / 180);
  const dLat = lat2 - lat1, dLng = lng2 - lng1;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function summarizeClockEvents(events = [], locations = [], now = new Date()) {
  const ordered = [...events].sort((left, right) => new Date(left.captured_at || left.capturedAt) - new Date(right.captured_at || right.capturedAt));
  const shifts = [];
  let shift = null;
  let mealStartedAt = null;
  for (const event of ordered) {
    const at = new Date(event.captured_at || event.capturedAt);
    if (!Number.isFinite(at.getTime())) continue;
    if (event.action === "clock_in") {
      if (shift) shifts.push(shift);
      shift = { clockInComment: event.comment ?? event.metadata?.comment ?? "", id: event.id ? String(event.id) : null, timeType: event.time_type || event.timeType || "regular", clockInLocation: event.latitude != null && event.longitude != null ? { latitude: Number(event.latitude), longitude: Number(event.longitude), accuracyMeters: event.accuracy_meters == null ? null : Number(event.accuracy_meters) } : null, dispatchId: event.dispatch_id || event.dispatchId || null, scheduleTitle: event.metadata?.scheduleTitle || null, scheduleAddress: event.metadata?.scheduleAddress || null, customerId: event.customer_id ? String(event.customer_id) : event.customerId || null, workflowItemId: event.workflow_item_id || event.workflowItemId || null, startedAt: at, endedAt: null, mealMilliseconds: 0, mealPeriods: [], timePeriods: [{ startedAt: at.toISOString(), endedAt: null, timeType: event.time_type || event.timeType || "regular" }], open: true };
      mealStartedAt = null;
    } else if (shift && event.action === "time_type_change") {
      const timeType = event.time_type || event.timeType || "regular";
      if (shift.timePeriods.at(-1).timeType !== timeType) {
        shift.timePeriods.at(-1).endedAt = at.toISOString();
        shift.timePeriods.push({ startedAt: at.toISOString(), endedAt: null, timeType });
      }
    } else if (shift && event.action === "meal_start" && !mealStartedAt) mealStartedAt = at;
    else if (shift && event.action === "meal_end" && mealStartedAt) {
      shift.mealMilliseconds += Math.max(0, at - mealStartedAt);
      shift.mealPeriods.push({ startedAt: mealStartedAt.toISOString(), endedAt: at.toISOString() });
      mealStartedAt = null;
    } else if (shift && event.action === "clock_out") {
      if (mealStartedAt) { shift.mealMilliseconds += Math.max(0, at - mealStartedAt); shift.mealPeriods.push({ startedAt: mealStartedAt.toISOString(), endedAt: at.toISOString() }); }
      shift.endedAt = at;
      shift.clockOutComment = event.comment ?? event.metadata?.comment ?? "";
      shift.timePeriods.at(-1).endedAt = at.toISOString();
      shift.clockOutLocation = event.latitude != null && event.longitude != null ? { latitude: Number(event.latitude), longitude: Number(event.longitude), accuracyMeters: event.accuracy_meters == null ? null : Number(event.accuracy_meters) } : null;
      shift.open = false;
      shifts.push(shift);
      shift = null;
      mealStartedAt = null;
    }
  }
  if (shift) {
    shift.openMealStartedAt = mealStartedAt;
    shifts.push(shift);
  }
  return shifts.map((item) => {
    const end = item.endedAt || now;
    const samples = locations.filter((sample) => {
      const at = new Date(sample.captured_at || sample.capturedAt);
      return at >= item.startedAt && at <= end;
    }).sort((left, right) => new Date(left.captured_at || left.capturedAt) - new Date(right.captured_at || right.capturedAt));
    let traveledMeters = 0;
    for (let index = 1; index < samples.length; index += 1) {
      traveledMeters += distanceMeters(samples[index - 1].latitude, samples[index - 1].longitude, samples[index].latitude, samples[index].longitude) || 0;
    }
    const mealMilliseconds = item.mealMilliseconds + (item.openMealStartedAt ? Math.max(0, end - item.openMealStartedAt) : 0);
    const workedMilliseconds = Math.max(0, end - item.startedAt - mealMilliseconds);
    const meals=[...item.mealPeriods,...(item.openMealStartedAt?[{startedAt:item.openMealStartedAt,endedAt:end}]:[])];
    const hoursByType={regular:0,travel:0};
    for(const period of item.timePeriods){
      const start=new Date(period.startedAt),finish=new Date(period.endedAt||end);
      const mealOverlap=meals.reduce((total,meal)=>total+Math.max(0,Math.min(+finish,+new Date(meal.endedAt))-Math.max(+start,+new Date(meal.startedAt))),0);
      hoursByType[period.timeType==='travel'?'travel':'regular']+=Math.max(0,finish-start-mealOverlap)/3600000;
    }
    const { openMealStartedAt, ...safe } = item;
    return { ...safe, onMeal: Boolean(openMealStartedAt), openMealStartedAt: openMealStartedAt?.toISOString() || null, timeType: new Set(item.timePeriods.map(period => period.timeType)).size > 1 ? "mixed" : item.timeType, startedAt: item.startedAt.toISOString(), endedAt: item.endedAt?.toISOString() || null, workedHours: workedMilliseconds / 3_600_000,regularHours:hoursByType.regular,travelHours:hoursByType.travel, mealMinutes: mealMilliseconds / 60_000, traveledMeters, offSiteSamples: samples.filter((sample) => sample.off_site || sample.offSite).length, sampleCount: samples.length };
  }).reverse();
}
