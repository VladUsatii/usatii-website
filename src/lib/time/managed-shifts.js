const format = value => new Date(value).toLocaleString("en-US", {timeZone:"America/Los_Angeles", month:"short", day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
export function shiftChangeSummary(before, after, reason) {
  const describe = s => [format(s.startedAt) + " – " + format(s.endedAt), Number(s.mealMinutes || 0).toFixed(0) + " min unpaid", s.timeType, s.governmentJobName, ...(s.mealPeriods || []).map(m => "Lunch " + format(m.startedAt) + " – " + format(m.endedAt))].filter(Boolean).join(" · ");
  const change = before && after ? describe(before) + " → " + describe(after) : after ? "Added " + describe(after) : "Removed " + describe(before);
  return change + ". Reason: " + reason;
}
// Corrections replace a complete shift while preserving the raw clock evidence.
export function applyManagedShifts(shifts, revisions = []) {
  const latest = new Map();
  for (const row of revisions) latest.set(row.shift_key, row);
  const result = shifts.filter(shift => !latest.has(String(shift.id)));
  for (const row of latest.values()) {
    if (row.removed) continue;
    const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
    const original = shifts.find(shift => String(shift.id) === String(row.shift_key));
    result.push({ clockInComment: original?.clockInComment, clockOutComment: original?.clockOutComment, ...data, correctionSummary:data.correctionSummary || row.reason, id: row.shift_key, corrected: true, managed: true });
  }
  return result.sort((a,b) => new Date(b.startedAt) - new Date(a.startedAt));
}

export function validateManagedShift(data, shifts, shiftId, now = new Date()) {
  const start = +new Date(data.startedAt), end = +new Date(data.endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end > +now || end-start > 86400000 || data.mealMinutes * 60000 >= end-start) throw Object.assign(new Error('Enter a completed shift up to 24 hours with valid unpaid meal time.'), {status:400});
  if (shifts.some(shift => String(shift.id) !== shiftId && start < +new Date(shift.endedAt || now) && end > +new Date(shift.startedAt))) throw Object.assign(new Error('This time overlaps another shift. Correct that shift first.'), {status:409});
  const workedHours = (end-start)/3600000-data.mealMinutes/60;
  let timePeriods=[{startedAt:data.startedAt,endedAt:data.endedAt,timeType:data.timeType}];
  if(data.timeType==='mixed') {
    if(!data.timePeriods?.length) throw Object.assign(new Error('Mixed time requires recorded time-type boundaries.'),{status:400});
    timePeriods=data.timePeriods.map((p,i,all)=>({...p,startedAt:i===0?data.startedAt:p.startedAt,endedAt:i===all.length-1?data.endedAt:p.endedAt}));
    if(timePeriods.some(p=>+new Date(p.endedAt)<=+new Date(p.startedAt))) throw Object.assign(new Error('The corrected times cross a recorded time-type boundary. Select a single time type or keep those boundaries within the shift.'),{status:400});
  }
  return { ...data, workedHours, open:false, corrected:true, timePeriods };
}
