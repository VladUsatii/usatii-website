import { fromZonedDateTime } from "./calendar-time";

export const APPOINTMENT_TIMEZONE = "America/Los_Angeles";

export const APPOINTMENT_SERVICE_OPTIONS = ['Software development','Integrations','Support'];
export const APPOINTMENT_HELP_OPTIONS = ['New project','Existing platform','Technical support','Other'];

export const APPOINTMENT_SLOT_OPTIONS = [
  { key: "08:00", label: "8:00 AM", hour: 8, minute: 0 },
  { key: "09:00", label: "9:00 AM", hour: 9, minute: 0 },
  { key: "10:00", label: "10:00 AM", hour: 10, minute: 0 },
  { key: "11:00", label: "11:00 AM", hour: 11, minute: 0 },
  { key: "12:00", label: "12:00 PM", hour: 12, minute: 0 },
  { key: "13:00", label: "1:00 PM", hour: 13, minute: 0 },
  { key: "14:00", label: "2:00 PM", hour: 14, minute: 0 },
  { key: "15:00", label: "3:00 PM", hour: 15, minute: 0 },
  { key: "16:00", label: "4:00 PM", hour: 16, minute: 0 },
  { key: "17:00", label: "5:00 PM", hour: 17, minute: 0 },
];

const SLOT_BY_KEY = new Map(APPOINTMENT_SLOT_OPTIONS.map((slot) => [slot.key, slot]));

function parseDateString(dateString) {
  const raw = String(dateString || "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;

  const testDate = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    testDate.getUTCFullYear() !== year ||
    testDate.getUTCMonth() + 1 !== month ||
    testDate.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

function parseTimeKey(timeKey) {
  const raw = String(timeKey || "").trim();
  const match = /^(\d{2}):(\d{2})$/.exec(raw);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

export function getAppointmentSlotByKey(slotKey) {
  return SLOT_BY_KEY.get(String(slotKey || "").trim()) || null;
}

export function isAppointmentSlotKey(slotKey) {
  return Boolean(getAppointmentSlotByKey(slotKey));
}

export function isValidIsoDateString(dateString) {
  return Boolean(parseDateString(dateString));
}

export function isWeekdayDateString(dateString) {
  const parsed = parseDateString(dateString);
  if (!parsed) return false;
  const testDate = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0));
  const dayOfWeek = testDate.getUTCDay();
  return dayOfWeek >= 1 && dayOfWeek <= 5;
}

export function pacificDateTimeToUtc({ dateString, timeKey, timeZone = APPOINTMENT_TIMEZONE }) {
  const parsedDate = parseDateString(dateString);
  const parsedTime = parseTimeKey(timeKey);
  if (!parsedDate || !parsedTime) return null;

  try {
    return new Date(fromZonedDateTime(`${String(dateString).trim()}T${String(timeKey).trim()}`, timeZone));
  } catch {
    return null;
  }
}

export function zonedDateTimeToUtc({ dateString, timeKey, timeZone = "UTC" }) {
  return pacificDateTimeToUtc({ dateString, timeKey, timeZone });
}

export function getPacificTimeZoneLabel(dateValue) {
  const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "PT";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: APPOINTMENT_TIMEZONE,
    timeZoneName: "short",
  }).formatToParts(date);
  return parts.find((part) => part.type === "timeZoneName")?.value || "PT";
}

export function formatPacificDateTimeLong(dateValue) {
  const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "";

  return new Intl.DateTimeFormat("en-US", {
    timeZone: APPOINTMENT_TIMEZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function normalizeStateCode(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .slice(0, 2);
}

export function isValidZipCode(value) {
  const raw = String(value || "").trim();
  return /^\d{5}(?:-\d{4})?$/.test(raw);
}

export function normalizePhone(value) {
  return String(value || "")
    .trim()
    .slice(0, 40);
}

export function normalizeText(value, maxLength) {
  return String(value || "")
    .trim()
    .slice(0, maxLength);
}

export function getNextBusinessDateString(fromDate = new Date()) {
  const date = new Date(fromDate);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  for (let index = 0; index < 14; index += 1) {
    const candidate = new Date(date);
    candidate.setDate(date.getDate() + index);
    const year = candidate.getFullYear();
    const month = `${candidate.getMonth() + 1}`.padStart(2, "0");
    const day = `${candidate.getDate()}`.padStart(2, "0");
    const key = `${year}-${month}-${day}`;
    if (isWeekdayDateString(key)) return key;
  }

  return "";
}

export function isConfirmedSlotConflict({ confirmedSlotSet, slotIso }) {
  if (!confirmedSlotSet || typeof confirmedSlotSet.has !== "function") return false;
  return confirmedSlotSet.has(String(slotIso || ""));
}
