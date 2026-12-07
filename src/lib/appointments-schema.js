import { z } from "zod";
import {
  APPOINTMENT_HELP_OPTIONS,
  APPOINTMENT_SERVICE_OPTIONS,
  isAppointmentSlotKey,
  isValidIsoDateString,
  isValidZipCode,
  normalizePhone,
  normalizeStateCode,
  normalizeText,
} from "@/lib/appointments-utils";

const serviceOptionSet = new Set(APPOINTMENT_SERVICE_OPTIONS);
const helpOptionSet = new Set(APPOINTMENT_HELP_OPTIONS);

function maxTrim(value, maxLength) {
  return normalizeText(value, maxLength);
}

export const appointmentSubmissionSchema = z.object({
  pagePath: z.string().trim().max(1200).optional().default("/scheduling"),
  source: z.string().trim().max(128).optional().default(""),
  visitorId: z.string().trim().max(256).optional().nullable(),
  sessionId: z.string().trim().max(256).optional().nullable(),
  serviceCategory: z
    .string()
    .trim()
    .min(1, "Please choose a service.")
    .refine((value) => serviceOptionSet.has(value), "Please choose a valid service."),
  helpTopic: z
    .string()
    .trim()
    .min(1, "Please choose how we can help.")
    .refine((value) => helpOptionSet.has(value), "Please choose a valid help topic."),
  locationInput: z.string().trim().min(2, "Please enter a location.").max(240),
  address1: z.string().trim().min(2, "Address 1 is required.").max(240),
  address2: z.string().trim().max(240).optional().default(""),
  city: z.string().trim().min(2, "City is required.").max(120),
  state: z
    .string()
    .trim()
    .min(2, "State is required.")
    .max(40)
    .transform((value) => normalizeStateCode(value)),
  zipCode: z
    .string()
    .trim()
    .min(5, "Zip code is required.")
    .max(12)
    .refine((value) => isValidZipCode(value), "Please enter a valid zip code."),
  scheduledDateLocal: z
    .string()
    .trim()
    .refine((value) => isValidIsoDateString(value), "Please choose a valid date."),
  scheduledTimeKey: z
    .string()
    .trim()
    .refine((value) => isAppointmentSlotKey(value), "Please choose a valid time."),
  firstName: z.string().trim().min(2, "First name is required.").max(120),
  lastName: z.string().trim().min(2, "Last name is required.").max(120),
  mobilePhone: z
    .string()
    .trim()
    .min(10, "Mobile phone is required.")
    .max(40)
    .transform((value) => normalizePhone(value)),
  emailAddress: z.string().trim().email("Please enter a valid email.").max(320).transform((value) => value.toLowerCase()),
});

export function normalizeAppointmentSubmission(input) {
  const parsed = appointmentSubmissionSchema.parse(input);

  return {
    pagePath: maxTrim(parsed.pagePath, 1200),
    source: maxTrim(parsed.source, 128),
    visitorId: parsed.visitorId ? maxTrim(parsed.visitorId, 256) : null,
    sessionId: parsed.sessionId ? maxTrim(parsed.sessionId, 256) : null,
    serviceCategory: parsed.serviceCategory,
    helpTopic: parsed.helpTopic,
    locationInput: maxTrim(parsed.locationInput, 240),
    address1: maxTrim(parsed.address1, 240),
    address2: maxTrim(parsed.address2, 240),
    city: maxTrim(parsed.city, 120),
    state: normalizeStateCode(parsed.state),
    zipCode: parsed.zipCode,
    scheduledDateLocal: parsed.scheduledDateLocal,
    scheduledTimeKey: parsed.scheduledTimeKey,
    firstName: maxTrim(parsed.firstName, 120),
    lastName: maxTrim(parsed.lastName, 120),
    mobilePhone: normalizePhone(parsed.mobilePhone),
    emailAddress: maxTrim(parsed.emailAddress.toLowerCase(), 320),
  };
}

export const appointmentStatusPatchSchema = z.object({
  status: z.enum(["pending", "confirmed", "cancelled", "declined"]),
  declinedReason: z.string().trim().max(2000).optional().default(""),
  internalNotes: z.string().trim().max(2000).optional().default(""),
});

