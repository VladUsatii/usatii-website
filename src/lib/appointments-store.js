import {portalDatabaseUrl} from '@/lib/portal/database';
import "server-only";
import { createHash } from "node:crypto";
import { neon } from "@/lib/database";
import { safeRecordDashboardEvent } from "@/lib/analytics-store";
import { timedSqlClient } from "@/lib/mobile/timing";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";
import { notifyActiveStaff } from "@/lib/staff-notifications";
import {
  APPOINTMENT_HELP_OPTIONS,
  APPOINTMENT_SERVICE_OPTIONS,
  APPOINTMENT_SLOT_OPTIONS,
  APPOINTMENT_TIMEZONE,
  getPacificTimeZoneLabel,
  isConfirmedSlotConflict,
  isWeekdayDateString,
  pacificDateTimeToUtc,
} from "@/lib/appointments-utils";

const APPOINTMENT_STATUS_SET = new Set(["pending", "confirmed", "cancelled", "declined"]);
const APPOINTMENT_SERVICE_SET = new Set(APPOINTMENT_SERVICE_OPTIONS);
const APPOINTMENT_HELP_SET = new Set(APPOINTMENT_HELP_OPTIONS);
const APPOINTMENT_SORT_SET = new Set(["submitted_desc", "scheduled_asc", "scheduled_desc"]);
// Bump whenever this function's DDL changes.
const APPOINTMENTS_SCHEMA_VERSION = 3;

let sqlClient = null;
let schemaReady = false;
let schemaReadyPromise = null;

function getSqlClient() {
  if (sqlClient) return sqlClient;

  const databaseUrl = portalDatabaseUrl();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
  }

  sqlClient = timedSqlClient(neon(databaseUrl));
  return sqlClient;
}

function toSafeObject(value) {
  if (!value || typeof value !== "object") {
    if (typeof value === "string") {
      try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch {
        return {};
      }
    }
    return {};
  }
  return value;
}

function normalizeTimestampValue(value) {
  if (!value) return null;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  const raw = String(value || "").trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }

  return raw;
}

function mapAppointment(row) {
  if (!row) return null;

  return {
    id: String(row.id),
    status: row.status,
    submittedAt: normalizeTimestampValue(row.submitted_at),
    updatedAt: normalizeTimestampValue(row.updated_at),
    confirmedAt: normalizeTimestampValue(row.confirmed_at),
    confirmedByUserId: row.confirmed_by_user_id ? String(row.confirmed_by_user_id) : null,
    declinedReason: row.declined_reason,
    internalNotes: row.internal_notes,
    firstName: row.first_name,
    lastName: row.last_name,
    mobilePhone: row.mobile_phone,
    email: row.email,
    serviceCategory: row.service_category,
    helpTopic: row.help_topic,
    locationInput: row.location_input,
    address1: row.address_1,
    address2: row.address_2,
    city: row.city,
    state: row.state,
    zipCode: row.zip_code,
    scheduledDateLocal: row.scheduled_date_local,
    scheduledTimeLabel: row.scheduled_time_label,
    scheduledStartAtUtc: normalizeTimestampValue(row.scheduled_start_at_utc),
    timezone: row.timezone,
    pagePath: row.page_path,
    source: row.source,
    visitorId: row.visitor_id,
    sessionId: row.session_id,
    submissionPayloadJson: toSafeObject(row.submission_payload_json),
  };
}

function createError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeStatus(value) {
  const status = String(value || "")
    .trim()
    .toLowerCase();
  return APPOINTMENT_STATUS_SET.has(status) ? status : "";
}

function appointmentSubmissionFingerprint(payload) {
  const submittedDay = new Date().toISOString().slice(0, 10);
  const normalized = (value) => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  const phone = String(payload.mobilePhone || "").replace(/\D/g, "").slice(-10);
  return createHash("sha256").update([
    "appointment-v1",
    submittedDay,
    normalized(payload.firstName),
    normalized(payload.lastName),
    phone,
    normalized(payload.emailAddress),
    normalized(payload.serviceCategory),
    normalized(payload.helpTopic),
    normalized(payload.address1),
    normalized(payload.city),
    normalized(payload.state),
    normalized(payload.zipCode),
    normalized(payload.scheduledDateLocal),
    normalized(payload.scheduledTimeKey),
  ].join("|")).digest("hex");
}

function formatTimeLabelWithZone(dateValue) {
  const date = dateValue instanceof Date ? dateValue : new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: APPOINTMENT_TIMEZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  }).format(date);
}

function normalizeSort(sort) {
  const normalized = String(sort || "")
    .trim()
    .toLowerCase();
  return APPOINTMENT_SORT_SET.has(normalized) ? normalized : "submitted_desc";
}

function parseDateOnly(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  return text;
}

function toEpoch(value) {
  const date = new Date(value);
  const epoch = date.getTime();
  return Number.isFinite(epoch) ? epoch : 0;
}

function compareBySubmittedDesc(a, b) {
  const delta = toEpoch(b?.submittedAt) - toEpoch(a?.submittedAt);
  if (delta !== 0) return delta;
  return Number(b?.id || 0) - Number(a?.id || 0);
}

function compareByScheduledAsc(a, b) {
  const delta = toEpoch(a?.scheduledStartAtUtc) - toEpoch(b?.scheduledStartAtUtc);
  if (delta !== 0) return delta;
  return Number(a?.id || 0) - Number(b?.id || 0);
}

function compareByScheduledDesc(a, b) {
  const delta = toEpoch(b?.scheduledStartAtUtc) - toEpoch(a?.scheduledStartAtUtc);
  if (delta !== 0) return delta;
  return Number(b?.id || 0) - Number(a?.id || 0);
}

function sortAppointments(appointments, sort) {
  const normalizedSort = normalizeSort(sort);
  const items = [...appointments];

  if (normalizedSort === "scheduled_asc") return items.sort(compareByScheduledAsc);
  if (normalizedSort === "scheduled_desc") return items.sort(compareByScheduledDesc);
  return items.sort(compareBySubmittedDesc);
}

function dedupeAppointmentsById(appointments) {
  const seen = new Set();
  return (appointments || []).filter((appointment) => {
    const id = String(appointment?.id || "").trim();
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function normalizeSearchQuery(query) {
  return String(query || "")
    .trim()
    .toLowerCase()
    .slice(0, 120);
}

async function listFilteredAppointments({
  status = "",
  serviceCategory = "",
  helpTopic = "",
  fromDate = "",
  toDate = "",
  q = "",
  allowSensitiveSearch = true,
} = {}) {
  await ensureAppointmentsSchema();
  const sql = getSqlClient();
  const normalizedStatus = normalizeStatus(status);
  const normalizedService = APPOINTMENT_SERVICE_SET.has(serviceCategory) ? serviceCategory : "";
  const normalizedHelp = APPOINTMENT_HELP_SET.has(helpTopic) ? helpTopic : "";
  const normalizedFromDate = parseDateOnly(fromDate);
  const normalizedToDate = parseDateOnly(toDate);
  const normalizedQuery = normalizeSearchQuery(q);
  const searchPattern = normalizedQuery ? `%${normalizedQuery}%` : null;
  const rows = await sql`
    SELECT
      id,
      status,
      submitted_at,
      updated_at,
      confirmed_at,
      confirmed_by_user_id,
      declined_reason,
      internal_notes,
      first_name,
      last_name,
      mobile_phone,
      email,
      service_category,
      help_topic,
      location_input,
      address_1,
      address_2,
      city,
      state,
      zip_code,
      scheduled_date_local,
      scheduled_time_label,
      scheduled_start_at_utc,
      timezone,
      page_path,
      source,
      visitor_id,
      session_id
    FROM appointments
    WHERE (${normalizedStatus || null}::text IS NULL OR status = ${normalizedStatus || null})
      AND (${normalizedService || null}::text IS NULL OR service_category = ${normalizedService || null})
      AND (${normalizedHelp || null}::text IS NULL OR help_topic = ${normalizedHelp || null})
      AND (${normalizedFromDate || null}::date IS NULL OR scheduled_date_local >= ${normalizedFromDate || null}::date)
      AND (${normalizedToDate || null}::date IS NULL OR scheduled_date_local <= ${normalizedToDate || null}::date)
      AND (
        ${searchPattern}::text IS NULL
        OR CONCAT_WS(' ', id::text, service_category, help_topic, city, state, zip_code,
          scheduled_date_local::text, scheduled_time_label, status) ILIKE ${searchPattern}
        OR (
          ${Boolean(allowSensitiveSearch)}::boolean
          AND CONCAT_WS(' ', first_name, last_name, mobile_phone, email, location_input, address_1, address_2)
            ILIKE ${searchPattern}
        )
      )
  `;
  return rows.map(mapAppointment).filter(Boolean);
}

export async function listDashboardAppointmentCandidates({
  status = "",
  serviceCategory = "",
  helpTopic = "",
  fromDate = "",
  toDate = "",
  q = "",
  sort = "submitted_desc",
  allowSensitiveSearch = true,
} = {}) {
  await ensureAppointmentsSchema();
  const sql = getSqlClient();
  const normalizedStatus = normalizeStatus(status);
  const normalizedService = APPOINTMENT_SERVICE_SET.has(serviceCategory) ? serviceCategory : "";
  const normalizedHelp = APPOINTMENT_HELP_SET.has(helpTopic) ? helpTopic : "";
  const normalizedFromDate = parseDateOnly(fromDate);
  const normalizedToDate = parseDateOnly(toDate);
  const normalizedQuery = normalizeSearchQuery(q);
  const normalizedSort = normalizeSort(sort);
  const searchPattern = normalizedQuery ? `%${normalizedQuery}%` : null;

  const [candidateRows, slotRows] = await Promise.all([
    sql`
      SELECT
        id,
        status,
        submitted_at,
        updated_at,
        service_category,
        help_topic,
        city,
        state,
        scheduled_date_local,
        scheduled_time_label,
        scheduled_start_at_utc
      FROM appointments
      WHERE (${normalizedStatus || null}::text IS NULL OR status = ${normalizedStatus || null})
        AND (${normalizedService || null}::text IS NULL OR service_category = ${normalizedService || null})
        AND (${normalizedHelp || null}::text IS NULL OR help_topic = ${normalizedHelp || null})
        AND (${normalizedFromDate || null}::date IS NULL OR scheduled_date_local >= ${normalizedFromDate || null}::date)
        AND (${normalizedToDate || null}::date IS NULL OR scheduled_date_local <= ${normalizedToDate || null}::date)
        AND (
          ${searchPattern}::text IS NULL
          OR CONCAT_WS(' ', id::text, service_category, help_topic, city, state, zip_code,
            scheduled_date_local::text, scheduled_time_label, status) ILIKE ${searchPattern}
          OR (
            ${Boolean(allowSensitiveSearch)}::boolean
            AND CONCAT_WS(' ', first_name, last_name, mobile_phone, email, location_input, address_1, address_2)
              ILIKE ${searchPattern}
          )
        )
    `,
    sql`
      SELECT scheduled_start_at_utc, COUNT(*)::integer AS count
      FROM appointments
      WHERE status IN ('pending', 'confirmed')
      GROUP BY scheduled_start_at_utc
    `,
  ]);
  const appointments = sortAppointments(
    dedupeAppointmentsById(candidateRows.map(mapAppointment).filter(Boolean)),
    normalizedSort,
  );
  return {
    appointments,
    slotLoadByStart: Object.fromEntries(slotRows.map((row) => [
      normalizeTimestampValue(row.scheduled_start_at_utc),
      Number(row.count || 0),
    ])),
    sort: normalizedSort,
  };
}

export async function getDashboardAppointmentsByIds(ids = []) {
  const normalizedIds = [...new Set((Array.isArray(ids) ? ids : [])
    .map((id) => String(id || "").trim())
    .filter((id) => /^\d+$/.test(id)))];
  if (normalizedIds.length === 0) return [];

  await ensureAppointmentsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id, status, submitted_at, updated_at, confirmed_at, confirmed_by_user_id,
      declined_reason, internal_notes, first_name, last_name, mobile_phone, email,
      service_category, help_topic, location_input, address_1, address_2, city, state,
      zip_code, scheduled_date_local, scheduled_time_label, scheduled_start_at_utc,
      timezone, page_path, source, visitor_id, session_id
    FROM appointments
    WHERE id = ANY(${normalizedIds}::bigint[])
  `;
  return rows.map(mapAppointment).filter(Boolean);
}

export async function getDashboardAppointmentSummary() {
  await ensureAppointmentsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      COUNT(*)::integer AS total,
      COUNT(*) FILTER (WHERE status = 'pending')::integer AS pending,
      COUNT(*) FILTER (WHERE status = 'confirmed')::integer AS confirmed,
      COUNT(*) FILTER (WHERE status = 'cancelled')::integer AS cancelled,
      COUNT(*) FILTER (WHERE status = 'declined')::integer AS declined
    FROM appointments
  `;
  return {
    total: Number(rows[0]?.total || 0),
    pending: Number(rows[0]?.pending || 0),
    confirmed: Number(rows[0]?.confirmed || 0),
    cancelled: Number(rows[0]?.cancelled || 0),
    declined: Number(rows[0]?.declined || 0),
  };
}

export async function getDashboardAppointmentsRevision() {
  await ensureAppointmentsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT id, updated_at
    FROM appointments
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
  `;
  const latest = rows[0];
  if (!latest) return "appointments-empty";
  return `appointments-${String(latest.id)}-${new Date(latest.updated_at).getTime()}`;
}

export async function ensureAppointmentsSchema() {
  if (schemaReady) return;
  if (schemaReadyPromise) {
    await schemaReadyPromise;
    return;
  }

  schemaReadyPromise = (async () => {
    const sql = getSqlClient();
    if (await isRuntimeSchemaCurrent(sql, "appointments", APPOINTMENTS_SCHEMA_VERSION)) {
      schemaReady = true;
      return;
    }

  await sql`
    CREATE TABLE IF NOT EXISTS appointments (
      id BIGSERIAL PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      confirmed_at TIMESTAMPTZ NULL,
      confirmed_by_user_id BIGINT NULL,
      declined_reason TEXT NULL,
      internal_notes TEXT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      mobile_phone TEXT NOT NULL,
      email TEXT NOT NULL,
      service_category TEXT NOT NULL,
      help_topic TEXT NOT NULL,
      location_input TEXT NULL,
      address_1 TEXT NOT NULL,
      address_2 TEXT NULL,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      zip_code TEXT NOT NULL,
      scheduled_date_local DATE NOT NULL,
      scheduled_time_label TEXT NOT NULL,
      scheduled_start_at_utc TIMESTAMPTZ NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
      page_path TEXT NOT NULL DEFAULT '/scheduling',
      source TEXT NULL,
      visitor_id TEXT NULL,
      session_id TEXT NULL,
      submission_fingerprint TEXT NULL,
      submission_payload_json JSONB NULL
    )
  `;
  await sql`ALTER TABLE appointments ADD COLUMN IF NOT EXISTS submission_fingerprint TEXT`;
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS appointments_submission_fingerprint_unique_idx
    ON appointments (submission_fingerprint)
    WHERE submission_fingerprint IS NOT NULL
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS appointments_submitted_idx
    ON appointments (submitted_at DESC)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS appointments_status_start_idx
    ON appointments (status, scheduled_start_at_utc)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS appointments_email_idx
    ON appointments (lower(email))
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS appointments_source_idx
    ON appointments (source)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS appointments_updated_idx
    ON appointments (updated_at DESC)
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS appointments_confirmed_slot_unique_idx
    ON appointments (scheduled_start_at_utc)
    WHERE status = 'confirmed'
  `;

    await markRuntimeSchemaCurrent(sql, "appointments", APPOINTMENTS_SCHEMA_VERSION);
    schemaReady = true;
  })().catch((error) => {
    schemaReadyPromise = null;
    throw error;
  });

  await schemaReadyPromise;
}

export async function getAppointmentAvailability({ dateLocal, now = new Date() } = {}) {
  if (!dateLocal || !isWeekdayDateString(dateLocal) && !/^\d{4}-\d{2}-\d{2}$/.test(String(dateLocal || ""))) {
    const error = createError("APPOINTMENT_INVALID_DATE", "A valid date is required.");
    throw error;
  }

  await ensureAppointmentsSchema();

  const isBusinessDay = isWeekdayDateString(dateLocal);
  const sql = getSqlClient();
  const rows = await sql`
    SELECT scheduled_start_at_utc
    FROM appointments
    WHERE status = 'confirmed'
      AND scheduled_date_local = ${dateLocal}
  `;

  const confirmedSet = new Set(rows.map((row) => new Date(row.scheduled_start_at_utc).toISOString()));
  const nowDate = now instanceof Date ? now : new Date(now);

  const slots = APPOINTMENT_SLOT_OPTIONS.map((slot) => {
    const startsAt = pacificDateTimeToUtc({ dateString: dateLocal, timeKey: slot.key });
    const slotIso = startsAt ? startsAt.toISOString() : "";
    const isPast = startsAt ? startsAt.getTime() <= nowDate.getTime() : true;
    const conflict = isConfirmedSlotConflict({ confirmedSlotSet: confirmedSet, slotIso });
    const available = Boolean(isBusinessDay && !isPast && !conflict);

    return {
      key: slot.key,
      label: slot.label,
      startsAtUtc: slotIso,
      available,
      conflict,
      isPast,
    };
  });

  const labelAnchor = pacificDateTimeToUtc({ dateString: dateLocal, timeKey: "12:00" });

  return {
    dateLocal,
    timezone: APPOINTMENT_TIMEZONE,
    timezoneLabel: getPacificTimeZoneLabel(labelAnchor || new Date()),
    isBusinessDay,
    slots,
  };
}

export async function createAppointment({
  pagePath,
  source,
  visitorId = null,
  sessionId = null,
  serviceCategory,
  helpTopic,
  locationInput,
  address1,
  address2 = "",
  city,
  state,
  zipCode,
  scheduledDateLocal,
  scheduledTimeKey,
  firstName,
  lastName,
  mobilePhone,
  emailAddress,
  submissionPayloadJson = null,
} = {}) {
  await ensureAppointmentsSchema();

  if (!isWeekdayDateString(scheduledDateLocal)) {
    throw createError("APPOINTMENT_WEEKDAY_REQUIRED", "Appointments are available Monday through Friday.");
  }

  const scheduledStartAtUtc = pacificDateTimeToUtc({ dateString: scheduledDateLocal, timeKey: scheduledTimeKey });
  if (!scheduledStartAtUtc || Number.isNaN(scheduledStartAtUtc.getTime())) {
    throw createError("APPOINTMENT_INVALID_SLOT", "A valid appointment slot is required.");
  }

  const slotIso = scheduledStartAtUtc.toISOString();
  const submissionFingerprint = appointmentSubmissionFingerprint({
    firstName, lastName, mobilePhone, emailAddress, serviceCategory, helpTopic,
    address1, city, state, zipCode, scheduledDateLocal, scheduledTimeKey,
  });
  const sql = getSqlClient();
  const conflictRows = await sql`
    SELECT id
    FROM appointments
    WHERE status = 'confirmed'
      AND scheduled_start_at_utc = ${slotIso}
    LIMIT 1
  `;

  if (conflictRows[0]) {
    throw createError("APPOINTMENT_SLOT_CONFLICT", "This appointment time is no longer available.");
  }

  const rows = await sql`
    INSERT INTO appointments (
      status,
      first_name,
      last_name,
      mobile_phone,
      email,
      service_category,
      help_topic,
      location_input,
      address_1,
      address_2,
      city,
      state,
      zip_code,
      scheduled_date_local,
      scheduled_time_label,
      scheduled_start_at_utc,
      timezone,
      page_path,
      source,
      visitor_id,
      session_id,
      submission_fingerprint,
      submission_payload_json
    )
    VALUES (
      'pending',
      ${firstName},
      ${lastName},
      ${mobilePhone},
      ${emailAddress},
      ${serviceCategory},
      ${helpTopic},
      ${locationInput},
      ${address1},
      ${address2 || null},
      ${city},
      ${state},
      ${zipCode},
      ${scheduledDateLocal},
      ${formatTimeLabelWithZone(scheduledStartAtUtc)},
      ${slotIso},
      ${APPOINTMENT_TIMEZONE},
      ${pagePath || "/scheduling"},
      ${source || "direct"},
      ${visitorId},
      ${sessionId},
      ${submissionFingerprint},
      ${submissionPayloadJson ? JSON.stringify(submissionPayloadJson) : null}::jsonb
    )
    ON CONFLICT (submission_fingerprint) WHERE submission_fingerprint IS NOT NULL
    DO UPDATE SET updated_at = appointments.updated_at
    RETURNING
      id,
      status,
      submitted_at,
      updated_at,
      confirmed_at,
      confirmed_by_user_id,
      declined_reason,
      internal_notes,
      first_name,
      last_name,
      mobile_phone,
      email,
      service_category,
      help_topic,
      location_input,
      address_1,
      address_2,
      city,
      state,
      zip_code,
      scheduled_date_local,
      scheduled_time_label,
      scheduled_start_at_utc,
      timezone,
      page_path,
      source,
      visitor_id,
      session_id,
      submission_payload_json,
      (xmax = 0) AS was_created
  `;

  const appointment = mapAppointment(rows[0]);
  if (!appointment) throw createError("APPOINTMENT_CREATE_FAILED", "Unable to create appointment.");
  appointment.wasCreated = Boolean(rows[0]?.was_created);

  if (appointment.wasCreated) await safeRecordDashboardEvent({
    eventType: "system",
    eventName: "appointment_submitted",
    path: appointment.pagePath,
    source: appointment.source,
    visitorId: appointment.visitorId,
    sessionId: appointment.sessionId,
    metadata: {
      appointmentId: appointment.id,
      serviceCategory: appointment.serviceCategory,
      helpTopic: appointment.helpTopic,
      scheduledDateLocal: appointment.scheduledDateLocal,
      scheduledTimeLabel: appointment.scheduledTimeLabel,
    },
  });

  if (appointment.wasCreated) await notifyActiveStaff({
    eventType: "appointment_contact_request",
    summary: `${appointment.firstName} ${appointment.lastName} requested an appointment for ${appointment.scheduledTimeLabel}.`,
    fieldDiff: { appointmentId: appointment.id, scheduledStartAt: appointment.scheduledStartAtUtc },
    dedupeKey: `appointment_contact_request:${appointment.id}`,
  });

  return appointment;
}

export async function updateAppointmentStatus({
  appointmentId,
  status,
  declinedReason = "",
  internalNotes = "",
  actorUserId = null,
  expectedStatus = null,
  preserveInternalNotes = false,
  preserveDeclinedReason = false,
} = {}) {
  const normalizedId = String(appointmentId || "").trim();
  const normalizedStatus = normalizeStatus(status);
  if (!/^\d+$/.test(normalizedId) || !normalizedStatus) {
    throw createError("APPOINTMENT_STATUS_INVALID", "Invalid appointment status payload.");
  }

  await ensureAppointmentsSchema();
  const sql = getSqlClient();

  const existingRows = await sql`
    SELECT
      id,
      scheduled_start_at_utc,
      status
    FROM appointments
    WHERE id = ${normalizedId}
    LIMIT 1
  `;

  const existing = existingRows[0];
  if (!existing) {
    throw createError("APPOINTMENT_NOT_FOUND", "Appointment not found.");
  }
  if (expectedStatus !== null && existing.status !== expectedStatus) {
    throw Object.assign(createError("APPOINTMENT_CHANGED", "The booking status changed. Read it again before updating."), { status: 409 });
  }

  if (normalizedStatus === "confirmed") {
    const conflicts = await sql`
      SELECT id
      FROM appointments
      WHERE status = 'confirmed'
        AND scheduled_start_at_utc = ${existing.scheduled_start_at_utc}
        AND id <> ${normalizedId}
      LIMIT 1
    `;
    if (conflicts[0]) {
      throw createError("APPOINTMENT_SLOT_CONFLICT", "This appointment time is already confirmed by another booking.");
    }
  }

  let rows;
  try {
    rows = await sql`
      UPDATE appointments
      SET status = ${normalizedStatus},
          confirmed_at = CASE
            WHEN ${normalizedStatus} = 'confirmed' THEN COALESCE(confirmed_at, NOW())
            ELSE confirmed_at
          END,
          confirmed_by_user_id = CASE
            WHEN ${normalizedStatus} = 'confirmed' THEN ${actorUserId ? String(actorUserId) : null}
            ELSE confirmed_by_user_id
          END,
          declined_reason = CASE
            WHEN ${preserveDeclinedReason} AND ${normalizedStatus} = 'declined' THEN declined_reason
            WHEN ${normalizedStatus} = 'declined' THEN ${declinedReason || null}
            ELSE NULL
          END,
          internal_notes = CASE WHEN ${preserveInternalNotes} THEN internal_notes ELSE ${internalNotes || null} END,
          updated_at = NOW()
      WHERE id = ${normalizedId} AND (${expectedStatus}::text IS NULL OR status = ${expectedStatus}::text)
      RETURNING
        id,
        status,
        submitted_at,
        updated_at,
        confirmed_at,
        confirmed_by_user_id,
        declined_reason,
        internal_notes,
        first_name,
        last_name,
        mobile_phone,
        email,
        service_category,
        help_topic,
        location_input,
        address_1,
        address_2,
        city,
        state,
        zip_code,
        scheduled_date_local,
        scheduled_time_label,
        scheduled_start_at_utc,
        timezone,
        page_path,
        source,
        visitor_id,
        session_id,
        submission_payload_json
    `;
  } catch (error) {
    if (String(error?.code || "") === "23505") {
      throw createError("APPOINTMENT_SLOT_CONFLICT", "This appointment time is already confirmed by another booking.");
    }
    throw error;
  }

  if (!rows[0]) throw Object.assign(createError("APPOINTMENT_CHANGED", "The booking changed or is unavailable. Read it again before updating."), { status: 409 });
  const appointment = mapAppointment(rows[0]);

  await safeRecordDashboardEvent({
    eventType: "admin_action",
    eventName: "appointment_status_updated",
    actorUserId,
    path: "/api/admin/appointments/[id]/status",
    metadata: {
      appointmentId: appointment.id,
      status: appointment.status,
      hasDeclinedReason: Boolean(appointment.declinedReason),
    },
  });

  return appointment;
}

export async function listDashboardAppointments({
  status = "",
  serviceCategory = "",
  helpTopic = "",
  fromDate = "",
  toDate = "",
  q = "",
  sort = "submitted_desc",
  allowSensitiveSearch = true,
} = {}) {
  const normalizedStatus = normalizeStatus(status);
  const normalizedService = APPOINTMENT_SERVICE_SET.has(serviceCategory) ? serviceCategory : "";
  const normalizedHelp = APPOINTMENT_HELP_SET.has(helpTopic) ? helpTopic : "";
  const normalizedFromDate = parseDateOnly(fromDate);
  const normalizedToDate = parseDateOnly(toDate);
  const normalizedQuery = normalizeSearchQuery(q);
  const normalizedSort = normalizeSort(sort);
  await ensureAppointmentsSchema();
  const sql = getSqlClient();
  const [filteredRows, slotRows] = await Promise.all([
    listFilteredAppointments({
      status: normalizedStatus,
      serviceCategory: normalizedService,
      helpTopic: normalizedHelp,
      fromDate: normalizedFromDate,
      toDate: normalizedToDate,
      q: normalizedQuery,
      allowSensitiveSearch,
    }),
    sql`
      SELECT scheduled_start_at_utc, COUNT(*)::integer AS count
      FROM appointments
      WHERE status IN ('pending', 'confirmed')
      GROUP BY scheduled_start_at_utc
    `,
  ]);
  const filtered = dedupeAppointmentsById(filteredRows);
  const slotLoadByStart = Object.fromEntries(slotRows.map((row) => [
    normalizeTimestampValue(row.scheduled_start_at_utc),
    Number(row.count || 0),
  ]));

  const sorted = sortAppointments(filtered, normalizedSort);

  return {
    appointments: sorted,
    slotLoadByStart,
    summary: {
      total: sorted.length,
      pending: sorted.filter((row) => row.status === "pending").length,
      confirmed: sorted.filter((row) => row.status === "confirmed").length,
    },
    sort: normalizedSort,
  };
}

export async function getDashboardAppointmentById({ appointmentId } = {}) {
  const normalizedId = String(appointmentId || "").trim();
  if (!/^\d+$/.test(normalizedId)) return null;

  await ensureAppointmentsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      status,
      submitted_at,
      updated_at,
      confirmed_at,
      confirmed_by_user_id,
      declined_reason,
      internal_notes,
      first_name,
      last_name,
      mobile_phone,
      email,
      service_category,
      help_topic,
      location_input,
      address_1,
      address_2,
      city,
      state,
      zip_code,
      scheduled_date_local,
      scheduled_time_label,
      scheduled_start_at_utc,
      timezone,
      page_path,
      source,
      visitor_id,
      session_id,
      submission_payload_json
    FROM appointments
    WHERE id = ${normalizedId}
    LIMIT 1
  `;

  return mapAppointment(rows[0]);
}

export async function getAppointmentSlotLoadCount({ scheduledStartAtUtc } = {}) {
  const slotIso = normalizeTimestampValue(scheduledStartAtUtc);
  if (!slotIso) return 0;

  await ensureAppointmentsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT COUNT(*)::INTEGER AS count
    FROM appointments
    WHERE scheduled_start_at_utc = ${slotIso}
      AND status IN ('pending', 'confirmed')
  `;

  return Number(rows[0]?.count || 0);
}
