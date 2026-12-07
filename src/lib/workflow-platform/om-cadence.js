import {
  zonedDateTime,
  fromZonedDateTime,
  shiftDateKey,
} from "@/lib/calendar-time";

export const OM_ZONE = "America/Los_Angeles";
export const OM_RULES = {
  dailyAttemptLimit: 3,
  openHour: 9,
  closeHour: 17,
  attemptLimit: 7,
  businessDays: 5,
  rehashDays: 30,
};
const weekend = (day) => [0, 6].includes(new Date(day + "T12:00Z").getUTCDay());
function nextWorkday(day) {
  do {
    day = shiftDateKey(day, 1);
  } while (weekend(day));
  return day;
}
function wall(day, minutes) {
  return fromZonedDateTime(
    day +
      "T" +
      String(Math.floor(minutes / 60)).padStart(2, "0") +
      ":" +
      String(minutes % 60).padStart(2, "0"),
    OM_ZONE,
  );
}
export function firstCallWindow(received) {
  const instant = new Date(received).getTime();
  if (!Number.isFinite(instant)) return null;
  const local = zonedDateTime(instant, OM_ZONE);
  const day = local.slice(0, 10);
  const hour = Number(local.slice(11, 13));
  let opens = instant;
  if (weekend(day) || hour >= OM_RULES.closeHour)
    opens = Date.parse(wall(nextWorkday(day), OM_RULES.openHour * 60));
  else if (hour < OM_RULES.openHour)
    opens = Date.parse(wall(day, OM_RULES.openHour * 60));
  return { opens, deadline: opens + 60000 };
}
export function nextRetry(now, attemptsToday = 1) {
  const earliest = new Date(new Date(now).getTime() + 2 * 3600000);
  const local = zonedDateTime(earliest, OM_ZONE);
  const day = local.slice(0, 10);
  const today = zonedDateTime(now, OM_ZONE).slice(0, 10);
  const hour = Number(local.slice(11, 13));
  if (attemptsToday >= OM_RULES.dailyAttemptLimit && day === today)
    return wall(nextWorkday(today), OM_RULES.openHour * 60);
  if (weekend(day) || hour >= OM_RULES.closeHour)
    return wall(nextWorkday(day), OM_RULES.openHour * 60);
  if (hour < OM_RULES.openHour) return wall(day, OM_RULES.openHour * 60);
  return earliest.toISOString();
}
export function cutoffFor(day) {
  while (weekend(day)) day = nextWorkday(day);
  for (let i = 1; i < OM_RULES.businessDays; i++) day = nextWorkday(day);
  return wall(day, OM_RULES.closeHour * 60);
}
export function confirmationPlan(appointment, bookedAt) {
  const visit = Date.parse(appointment);
  const hour = 3600000;
  const hoursOut = (visit - bookedAt) / hour;
  if (hoursOut < 24) return [];
  const at24 = new Date(visit - 24 * hour).toISOString();
  if (hoursOut < 48) return [{ action: "Confirmation call", at: at24 }];
  return [
    { action: "Confirmation call", at: new Date(visit - 48 * hour).toISOString() },
    { action: "Text reminder if confirmed (no reply needed); otherwise call", at: at24 },
  ];
}
export function dispositionSchedule(
  outcome,
  { now = Date.now(), when = "", prior = null, firstDay, attempts = 0, attemptsToday = 1 } = {},
) {
  const today = zonedDateTime(now, OM_ZONE).slice(0, 10);
  let due = null,
    cutoff = null,
    count = 0;
  if (outcome === "callback" || outcome === "scheduled") {
    due = fromZonedDateTime(when, OM_ZONE);
    if (Date.parse(due) <= now)
      throw Error(
        "Choose a future time for the " +
          (outcome === "callback" ? "callback." : "appointment."),
      );
  } else if (outcome === "rehash") {
    due = fromZonedDateTime(
      shiftDateKey(today, OM_RULES.rehashDays) +
        zonedDateTime(now, OM_ZONE).slice(10),
      OM_ZONE,
    );
  } else if (outcome === "missed") {
    due = nextRetry(now, attemptsToday);
    cutoff = prior?.cutoff_at || cutoffFor(firstDay || today);
    count =
      (prior?.outcome === "missed" ? Number(prior.miss_count) : attempts) + 1;
    if (count >= OM_RULES.attemptLimit) {
      due = Date.parse(cutoff) > now ? cutoff : dispositionSchedule("rehash", { now }).due;
    }
  }
  return {
    due,
    cutoff,
    count,
    date: due ? zonedDateTime(due, OM_ZONE).slice(0, 10) : "",
  };
}
