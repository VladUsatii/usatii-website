// Round cumulative allocations, so a 50/50 split of $35.01 pays exactly $35.01.
export function paymentScheduleAmounts(total, schedule) {
  const cents = Math.round(Number(total) * 100);
  let allocated = 0;
  let percentageCents = 0;
  return (schedule?.milestones || []).map(row => {
    const cap = Math.round(Number(row.maxAmount || 0) * 100);
    let amount;
    if (row.remainingBalance) amount = Math.max(0, cents - allocated);
    else if (row.paymentType === "fixed" || Number(row.amount) > 0) {
      amount = Math.round(Number(row.amount || 0) * 100);
    } else {
      const previous = Math.round(percentageCents);
      percentageCents += cents * Number(row.percent || 0) / 100;
      amount = Math.round(percentageCents) - previous;
    }
    if (cap > 0) amount = Math.min(cap, amount);
    allocated += amount;
    return { ...row, calculatedAmount: amount / 100 };
  });
}

export function scheduleError(total, schedule) {
  if (!schedule) return "";
  const rows = schedule.milestones;
  if (!Array.isArray(rows) || !rows.length || rows.length > 30) return "Enter 1 to 30 payments.";
  for (const [i, row] of rows.entries()) {
    if (!row?.label?.trim()) return "Name each payment milestone.";
    if (row.remainingBalance && i !== rows.length - 1) return "Put the remaining balance last.";
    if ([row.amount, row.percent, row.maxAmount].some(n => n != null && (!Number.isFinite(Number(n)) || Number(n) < 0)) || Number(row.percent) > 100)
      return "Enter positive amounts and percentages up to 100%.";
  }
  const payments = paymentScheduleAmounts(total, schedule);
  const delta = Math.round(total * 100) - payments.reduce((sum, row) => sum + Math.round(row.calculatedAmount * 100), 0);
  if (delta) return `Payments are $${(Math.abs(delta) / 100).toFixed(2)} ${delta > 0 ? "short of" : "over"} the estimate total.`;
  return "";
}

export function canMergeStart(schedule) {
  const [deposit, start] = schedule?.milestones || [];
  return /^deposit$/i.test(deposit?.label?.trim()) && /^project start$/i.test(start?.label?.trim()) &&
    [deposit, start].every(row => !row.remainingBalance && !Number(row.amount) &&
      !Number(row.maxAmount) && row.paymentType !== "fixed" && Number(row.percent) > 0) &&
    Number(deposit.percent) + Number(start.percent) <= 100;
}

// Keep the original percentages so opting out works even after saving and reopening.
export function mergeStart(schedule, enabled = true) {
  if (schedule?.startPayments) {
    if (enabled) return schedule;
    const {startPayments, ...rest} = schedule;
    return {...rest, separateStart:true, milestones:[...startPayments, ...rest.milestones.slice(1)]};
  }
  if (!enabled || !canMergeStart(schedule)) return schedule;
  const [deposit, start, ...later] = schedule.milestones;
  return {...schedule, separateStart:false, startPayments:[deposit,start], milestones:[
    {label:"Deposit + project start",percent:Number(deposit.percent) + Number(start.percent)}, ...later
  ]};
}

export function defaultStartSchedule(schedule) {
  return schedule?.id === "standard" && !schedule.separateStart ? mergeStart(schedule) : schedule;
}
