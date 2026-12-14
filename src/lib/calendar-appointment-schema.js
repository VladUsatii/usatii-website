import { z } from "zod";
import { BUSINESS_HOURS } from "./business-hours.js";

const id = z.union([z.string().trim().regex(/^\d+$/), z.number().int().positive()]).transform(String);
const optionalIdList = z.array(id).max(100).default([]);
const email = z.string().trim().email().max(320).transform((value) => value.toLowerCase());

export const CALENDAR_VISIBILITIES = ["personal", "team", "department", "company"];
export const CALENDAR_CATEGORIES = ["meeting", "deadline", "job"];
export const CALENDAR_RSVP_STATUSES = ["accepted", "tentative", "declined"];

const reminderSchema = z.object({
  method: z.enum(["email", "sms"]).default("email"),
  amount: z.coerce.number().int().min(0).max(525600),
  unit: z.enum(["minutes", "hours", "days"]),
}).strict();

export const calendarAppointmentMetadataSchema = z.object({
  allDay: z.boolean().optional().default(false),
  timezone: z.string().trim().min(1).max(100).optional().default("America/New_York"),
  recurrence: z.enum(["none", "daily", "weekly", "monthly", "yearly"]).optional().default("none"),
  recurrenceEnd: z.string().trim().max(10).optional().default(""),
  hardwareInstallation: z.boolean().optional(),
  meetingType: z.enum(["customer_site", "phone_call", "in_office", "custom_location", "google_meet"]).optional().default("custom_location"),
  phoneNumber: z.string().trim().max(60).optional().default(""),
  location: z.string().trim().max(500).optional().default(""),
  reminders: z.array(reminderSchema).max(20).optional().default([]),
  smsNotifications: z.boolean().optional().default(false),
  smsEmployeeIds: optionalIdList,
  smsPhoneNumber: z.string().trim().max(60).optional().default(""),
  availability: z.enum(["busy", "free", "tentative"]).optional().default("busy"),
  visibility: z.enum([...CALENDAR_VISIBILITIES, "default", "public", "private"]).optional().default("personal").transform((value) => value === "public" ? "team" : value === "default" || value === "private" ? "personal" : value),
  category: z.enum(CALENDAR_CATEGORIES).optional().default("meeting"),
  department: z.string().trim().max(120).optional().default(""),
  decisionMakerIds: optionalIdList,
  ownerIds: optionalIdList,
  participantIds: optionalIdList,
  principalIds: optionalIdList,
  ownerPrincipalIds: optionalIdList,
  participantPrincipalIds: optionalIdList,
  guests: z.array(email).max(100).optional().default([]),
  calendarColor: z.string().trim().max(40).optional().default("gold"),
}).passthrough();

const calendarAppointmentBaseSchema = z.object({
  type: z.literal("appointment").default("appointment"),
  title: z.string().trim().min(1).max(240),
  body: z.string().trim().max(10000).optional().default(""),
  status: z.string().trim().max(60).optional().default("Scheduled"),
  startsAt: z.coerce.date().transform((value) => value.toISOString()),
  endsAt: z.coerce.date().transform((value) => value.toISOString()),
  assignee: z.string().trim().max(180).optional().default(""),
  metadata: calendarAppointmentMetadataSchema.optional().default({}),
}).strict();

function zonedParts(value, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(value));
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekdays = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { weekday: weekdays[map.weekday], date: `${map.year}-${map.month}-${map.day}`, minute: Number(map.hour) * 60 + Number(map.minute) };
}

function validateAppointment(value, context) {
  if (new Date(value.endsAt) <= new Date(value.startsAt)) context.addIssue({ code: "custom", path: ["endsAt"], message: "The appointment end must be after its start." });
  if (value.metadata.visibility === "department" && !value.metadata.department) context.addIssue({ code: "custom", path: ["metadata", "department"], message: "Department visibility requires a department." });
  const timezone = value.metadata.timezone || "America/New_York";
  let start, end;
  try { start = zonedParts(value.startsAt, timezone); end = zonedParts(value.endsAt, timezone); }
  catch { context.addIssue({ code: "custom", path: ["metadata", "timezone"], message: "Choose a valid appointment time zone." }); }
  if (start && end && !value.metadata.allDay && value.metadata.visibility !== "personal") {
    const businessStart = zonedParts(value.startsAt, "America/Los_Angeles");
    const businessEnd = zonedParts(value.endsAt, "America/Los_Angeles");
    const hours = BUSINESS_HOURS[businessStart.weekday];
    if (!hours || hours.closed || businessStart.date !== businessEnd.date || businessStart.minute < hours.openMinute || businessEnd.minute > hours.closeMinute) {
      context.addIssue({ code: "custom", path: ["endsAt"], message: hours?.closed ? "Appointments cannot be scheduled on a closed day." : "The full appointment must fit within business hours." });
    }
  }
  if (value.metadata.recurrence !== "none") {
    const recurrenceEnd = value.metadata.recurrenceEnd;
    const parsedRecurrenceEnd = new Date(`${recurrenceEnd}T00:00:00Z`);
    const canonicalRecurrenceEnd = Number.isNaN(parsedRecurrenceEnd.getTime()) ? "" : parsedRecurrenceEnd.toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(recurrenceEnd) || canonicalRecurrenceEnd !== recurrenceEnd) context.addIssue({ code: "custom", path: ["metadata", "recurrenceEnd"], message: "Choose a valid repeat-until date." });
    else if (start) {
      const startDay = Date.parse(`${start.date}T00:00:00Z`), endDay = Date.parse(`${recurrenceEnd}T00:00:00Z`);
      if (!Number.isFinite(endDay) || endDay < startDay || endDay > startDay + 3660 * 86400000) context.addIssue({ code: "custom", path: ["metadata", "recurrenceEnd"], message: "Repeat-until must be on or after the appointment and within 10 years." });
    }
  }
  const smsReminders = value.metadata.reminders.some((reminder) => reminder.method === "sms");
  if (smsReminders && !value.metadata.smsNotifications) context.addIssue({ code: "custom", path: ["metadata", "reminders"], message: "Enable SMS lifecycle updates before adding SMS reminders." });
  if (value.metadata.smsNotifications && !value.metadata.smsEmployeeIds.length && !value.metadata.principalIds.length && !value.metadata.ownerPrincipalIds.length && !value.metadata.participantPrincipalIds.length && String(value.metadata.smsPhoneNumber || "").replace(/\D/g, "").length < 10) context.addIssue({ code: "custom", path: ["metadata", "smsPhoneNumber"], message: "Enter a valid mobile number for SMS updates." });
}

export const calendarAppointmentCreateSchema = calendarAppointmentBaseSchema.superRefine(validateAppointment);

export const calendarAppointmentUpdateSchema = calendarAppointmentBaseSchema.partial().omit({ type: true });

export function parseCalendarAppointment(payload, { partial = false } = {}) {
  const parsed = (partial ? calendarAppointmentUpdateSchema : calendarAppointmentCreateSchema).safeParse(payload);
  if (parsed.success) return parsed.data;
  const error = new Error(parsed.error.issues[0]?.message || "Invalid appointment.");
  error.code = "VALIDATION";
  error.issues = parsed.error.issues;
  throw error;
}
