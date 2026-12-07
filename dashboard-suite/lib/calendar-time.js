const wallClockFormatters = new Map();

// Wall-clock values used by the editor and recurring events, independent of the browser zone.
export function zonedDateTime(value, timeZone = 'UTC') {
  let formatter = wallClockFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
    wallClockFormatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(new Date(value)).map(p => [p.type,p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
export function fromZonedDateTime(value, timeZone = 'UTC', originalInstant) {
  const minute = typeof value === "string" ? value.slice(0, 16) : "";
  const seconds = value?.length === 19 ? Number(value.slice(17)) : 0;
  const target = Date.parse(`${minute}:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::[0-5]\d)?$/.test(value)
    || !Number.isFinite(target) || new Date(target).toISOString().slice(0, 16) !== minute) {
    throw new Error('Enter a valid date and time.');
  }
  if (originalInstant && zonedDateTime(originalInstant, timeZone) === minute
    && (value.length === 16 || new Date(originalInstant).getUTCSeconds() === seconds)) {
    return new Date(originalInstant).toISOString();
  }
  let result = target;
  for (let i=0;i<4;i++) {
    const represented = Date.parse(`${zonedDateTime(result,timeZone)}:00Z`);
    const delta = target - represented;
    if (!delta) return new Date(result + seconds * 1000).toISOString();
    result += delta;
  }
  throw new Error('This time does not exist in the selected time zone because of daylight saving time. Choose another time.');
}

export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const commonZones = new Map([
  ["America/Los_Angeles", "Pacific Time"],
  ["America/Denver", "Mountain Time"],
  ["America/Phoenix", "Arizona Time"],
  ["America/Chicago", "Central Time"],
  ["America/New_York", "Eastern Time"],
  ["America/Anchorage", "Alaska Time"],
  ["Pacific/Honolulu", "Hawaii Time"],
  ["UTC", "UTC"],
]);

export function zoneLabel(zone) {
  return commonZones.get(zone) || (zone || "UTC").replaceAll("_", " ").replaceAll("/", " / ");
}

export function zoneOptions(selected) {
  const deviceZone = deviceTimeZone();
  const zones = new Set([...commonZones.keys(), selected, deviceZone, ...(Intl.supportedValuesOf?.("timeZone") || [])]);
  return [...zones].filter(Boolean).map(value => ({
    value,
    label: `${zoneLabel(value)}${commonZones.has(value) && value !== "UTC" ? ` (${value.replaceAll("_", " ")})` : ""}${value === deviceZone ? " · This device" : ""}`,
  }));
}

export function shiftDateKey(day, days) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
