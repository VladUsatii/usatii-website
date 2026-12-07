const stamp = value => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

export function shiftStatus(shift) {
  if (!shift.open) return shift.corrected ? "Corrected" : "Recorded";
  if (shift.onMeal) return "On lunch · unpaid";
  return shift.mealPeriods?.length ? "Back on the clock · recording worked time" : "Clocked in · recording worked time";
}

export default function ShiftLunch({ shift, formatTime = stamp }) {
  return <div className="space-y-1 text-sm">
    <div>{Math.round(shift.mealMinutes || 0)} min unpaid</div>
    {(shift.mealPeriods || []).map((meal, index) => <div key={`${meal.startedAt}:${index}`}>
      <div>Lunch start · {formatTime(meal.startedAt)}</div>
      <div>Back on the clock · {formatTime(meal.endedAt)}</div>
    </div>)}
    {shift.openMealStartedAt && <div><div>Lunch start · {formatTime(shift.openMealStartedAt)}</div><div>Lunch in progress · work time paused</div></div>}
    {shift.correctionSummary && <p>{shift.correctionSummary}</p>}
    {shift.corrected && !shift.correctedMealPunches && <div>{shift.mealPeriods?.length ? "Approved lunch total; timestamps show original punches." : "Approved lunch total; timestamps unavailable."}</div>}
    {!shift.corrected && shift.mealMinutes > 0 && !shift.mealPeriods?.length && !shift.openMealStartedAt && <div>Lunch timestamps unavailable</div>}
  </div>;
}
