import { managedTimeDetail } from "@/lib/time/management-store";
import { clockLocationError } from "@/lib/time/clock-location";
import "server-only";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";

import { neon } from "@/lib/database";
import { ensureStaffSchema, findStaffUserById, listActiveStaffUsers } from "@/lib/staff-users";
import { allowedClockActions, summarizeClockEvents } from "@/lib/time/clock-engine";
import { applyTimeAdjustments, calculateTimePay } from "@/lib/time/pay";

import { requirePayrollAccess } from "@/lib/time/permissions";

let ready;
const sqlClient = () => neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
const id = (value) => /^\d+$/.test(String(value || "")) ? String(value) : "";
const fail = (message, code = "TIME_INVALID", status = 400) => Object.assign(new Error(message), { code, status });

export async function ensureEmployeeTimeSchema() {
  if (!ready) ready = (async () => {
    await ensureStaffSchema();
    const sql = sqlClient();
    // Bump this version whenever the schema below changes.
    if (await isRuntimeSchemaCurrent(sql, "employee_time", 2)) return;
    await sql.transaction((tx) => [
      tx`SELECT pg_advisory_xact_lock(7341029)`,
      tx`CREATE TABLE IF NOT EXISTS employee_time_state (
        staff_user_id BIGINT PRIMARY KEY REFERENCES portal_users(id) ON DELETE CASCADE,
        last_action TEXT, last_event_at TIMESTAMPTZ, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      tx`CREATE TABLE IF NOT EXISTS employee_time_events (
        id BIGSERIAL PRIMARY KEY, staff_user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        action TEXT NOT NULL CHECK (action IN ('clock_in','meal_start','meal_end','clock_out')),
        captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), source TEXT NOT NULL CHECK (source IN ('web','mobile')),
        request_id TEXT NOT NULL, actor_user_id BIGINT NOT NULL REFERENCES portal_users(id),
        UNIQUE(staff_user_id,request_id)
      )`,
      tx`ALTER TABLE employee_time_events ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION`,
      tx`ALTER TABLE employee_time_events ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION`,
      tx`ALTER TABLE employee_time_events ADD COLUMN IF NOT EXISTS accuracy_meters DOUBLE PRECISION`,
      tx`ALTER TABLE employee_time_events ADD COLUMN IF NOT EXISTS time_type TEXT NOT NULL DEFAULT 'regular' CHECK (time_type IN ('regular','travel'))`,
      tx`ALTER TABLE employee_time_state ADD COLUMN IF NOT EXISTS auto_travel_enabled BOOLEAN NOT NULL DEFAULT FALSE`,
      tx`ALTER TABLE employee_time_state ADD COLUMN IF NOT EXISTS manual_type_until TIMESTAMPTZ`,
      tx`ALTER TABLE employee_time_events ADD COLUMN IF NOT EXISTS time_type_source TEXT NOT NULL DEFAULT 'manual' CHECK (time_type_source IN ('manual','auto'))`,
      tx`ALTER TABLE employee_time_state ADD COLUMN IF NOT EXISTS time_type TEXT NOT NULL DEFAULT 'regular' CHECK (time_type IN ('regular','travel'))`,
      tx`ALTER TABLE employee_time_events DROP CONSTRAINT IF EXISTS employee_time_events_action_check`,
      tx`ALTER TABLE employee_time_events ADD CONSTRAINT employee_time_events_action_check CHECK (action IN ('clock_in','meal_start','meal_end','clock_out','time_type_change'))`,
      tx`CREATE INDEX IF NOT EXISTS employee_time_events_staff_date_idx ON employee_time_events(staff_user_id,captured_at DESC,id DESC)`,
      tx`ALTER TABLE employee_time_events ADD COLUMN IF NOT EXISTS comment TEXT NOT NULL DEFAULT ''`,
      tx`CREATE TABLE IF NOT EXISTS employee_time_corrections (
        id BIGSERIAL PRIMARY KEY, staff_user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        shift_id BIGINT REFERENCES employee_time_events(id) ON DELETE SET NULL,
        proposed_start_at TIMESTAMPTZ NOT NULL, proposed_end_at TIMESTAMPTZ NOT NULL,
        proposed_meal_minutes INTEGER NOT NULL CHECK (proposed_meal_minutes BETWEEN 0 AND 360),
        reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
        reviewed_by_user_id BIGINT REFERENCES portal_users(id), reviewed_at TIMESTAMPTZ,
        review_note TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      tx`CREATE INDEX IF NOT EXISTS employee_time_corrections_staff_idx ON employee_time_corrections(staff_user_id,created_at DESC)`,
      tx`CREATE TABLE IF NOT EXISTS employee_time_adjustments (
        id BIGSERIAL PRIMARY KEY, correction_id BIGINT NOT NULL UNIQUE REFERENCES employee_time_corrections(id),
        staff_user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        shift_id BIGINT REFERENCES employee_time_events(id) ON DELETE SET NULL,
        started_at TIMESTAMPTZ NOT NULL, ended_at TIMESTAMPTZ NOT NULL, meal_minutes INTEGER NOT NULL,
        approved_by_user_id BIGINT NOT NULL REFERENCES portal_users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      tx`CREATE INDEX IF NOT EXISTS employee_time_adjustments_staff_idx ON employee_time_adjustments(staff_user_id,started_at DESC)`,
      tx`CREATE TABLE IF NOT EXISTS employee_pay_policies (
        id BIGSERIAL PRIMARY KEY, staff_user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        effective_from DATE NOT NULL, pay_type TEXT NOT NULL CHECK (pay_type IN ('hourly','salary')),
        hourly_rate_cents INTEGER NOT NULL DEFAULT 0 CHECK (hourly_rate_cents >= 0),
        annual_salary_cents BIGINT NOT NULL DEFAULT 0 CHECK (annual_salary_cents >= 0),
        overtime_eligible BOOLEAN NOT NULL DEFAULT TRUE,
        overtime_multiplier NUMERIC(4,2) NOT NULL DEFAULT 1.5,
        overtime_daily_hours NUMERIC(5,2) NOT NULL DEFAULT 8,
        overtime_weekly_hours NUMERIC(5,2) NOT NULL DEFAULT 40,
        pay_period TEXT NOT NULL DEFAULT 'biweekly' CHECK (pay_period IN ('weekly','biweekly','semimonthly')),
        time_zone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
        created_by_user_id BIGINT NOT NULL REFERENCES portal_users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      tx`ALTER TABLE employee_pay_policies
        ADD COLUMN IF NOT EXISTS clock_required BOOLEAN NOT NULL DEFAULT TRUE,
        ADD COLUMN IF NOT EXISTS worker_classification TEXT NOT NULL DEFAULT 'unknown',
        ADD COLUMN IF NOT EXISTS agreement_note TEXT NOT NULL DEFAULT ''`,
      tx`ALTER TABLE employee_pay_policies ADD COLUMN IF NOT EXISTS travel_rate_cents INTEGER CHECK (travel_rate_cents >= 0)`,
      tx`CREATE INDEX IF NOT EXISTS employee_pay_policies_staff_idx ON employee_pay_policies(staff_user_id,effective_from DESC)`,
      tx`CREATE TABLE IF NOT EXISTS employee_time_audit (
        id BIGSERIAL PRIMARY KEY, staff_user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        actor_user_id BIGINT NOT NULL REFERENCES portal_users(id), action TEXT NOT NULL,
        details JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      tx`CREATE INDEX IF NOT EXISTS employee_time_audit_staff_idx ON employee_time_audit(staff_user_id,created_at DESC)`,
    ]);
    await markRuntimeSchemaCurrent(sql, "employee_time", 2);
  })().catch((error) => { ready = null; throw error; });
  return ready;
}

function mapPolicy(row) {
  if (!row) return null;
  return { id: String(row.id), staffUserId: String(row.staff_user_id), effectiveFrom: row.effective_from instanceof Date ? row.effective_from.toISOString().slice(0, 10) : String(row.effective_from).slice(0, 10), payType: row.pay_type,
    clockRequired: row.clock_required !== false, workerClassification: row.worker_classification || "unknown", agreementNote: row.agreement_note || "",
    hourlyRateCents: Number(row.hourly_rate_cents), travelRateCents: row.travel_rate_cents == null ? null : Number(row.travel_rate_cents), annualSalaryCents: Number(row.annual_salary_cents), overtimeEligible: row.overtime_eligible,
    overtimeMultiplier: Number(row.overtime_multiplier), overtimeDailyHours: Number(row.overtime_daily_hours), overtimeWeeklyHours: Number(row.overtime_weekly_hours),
    payPeriod: row.pay_period, timeZone: row.time_zone, createdAt: row.created_at, createdByUserId: String(row.created_by_user_id) };
}

export async function getEmployeeClockState(staffUserId) {
  await ensureEmployeeTimeSchema();
  const [row] = await sqlClient()`SELECT last_action,last_event_at,time_type,auto_travel_enabled,manual_type_until FROM employee_time_state WHERE staff_user_id=${id(staffUserId)}`;
  const lastAction = row?.last_action || null;
  return { lastAction, autoTravelEnabled: true, manualTypeUntil: null, timeType: row?.time_type || "regular", lastEventAt: row?.last_event_at || null, onClock: Boolean(lastAction && lastAction !== "clock_out"), onMeal: lastAction === "meal_start", allowedActions: allowedClockActions(lastAction) };
}

export async function recordEmployeeClockAction({ staffUserId, action, requestId, source = "web", timeType = "regular", location = null, timeTypeSource = "manual", comment = "" }) {
  await ensureEmployeeTimeSchema();
  const staffId = id(staffUserId);
  if (!staffId || !["web", "mobile"].includes(source) || !/^[a-zA-Z0-9-]{8,100}$/.test(String(requestId || ""))) throw fail("Invalid clock request.");
  const actor = await findStaffUserById(staffId);
  if (!actor || actor.status !== "active" || !["admin", "employee"].includes(actor.role)) throw fail("Active employee access required.", "TIME_FORBIDDEN", 403);
  if (!["manual", "auto"].includes(timeTypeSource)) throw fail("Invalid time type source.");
  if (!["regular", "travel"].includes(timeType)) throw fail("Choose regular or travel time.");
  if (action === "time_type_change" && timeTypeSource !== "auto") throw fail("Travel time is managed automatically.", "TIME_FORBIDDEN", 403);
  if (action === "clock_in") { timeType = "regular"; timeTypeSource = "auto"; }
  if (action === "time_type_change" && (!location || !Number.isFinite(location.latitude) || Math.abs(location.latitude) > 90 || !Number.isFinite(location.longitude) || Math.abs(location.longitude) > 180 || !Number.isFinite(location.accuracyMeters) || location.accuracyMeters < 0 || location.accuracyMeters > 75)) throw fail("Accurate location is required for automatic travel detection.");
  // Desktop location capture must not keep an employee on the clock.
  // Keep precise-location requirements for check-in and mobile clock actions.
  const locationError = ["clock_in", "clock_out"].includes(action) ? clockLocationError(location) : null;
  if (locationError) {
    if (actor.role === "admin" || (source === "web" && action === "clock_out")) location = null;
    else throw fail(locationError);
  }
  const sql = sqlClient();
  const [existing] = await sql`SELECT * FROM employee_time_events WHERE staff_user_id=${staffId} AND request_id=${requestId}`;
  if (existing) return { event: existing, state: await getEmployeeClockState(staffId), reused: true };
  if (!["clock_in", "meal_start", "meal_end", "clock_out", "time_type_change"].includes(action)) throw fail("Invalid clock action.");
  if (!["clock_in", "time_type_change"].includes(action)) {
    const [start] = await sql`SELECT time_type FROM employee_time_state WHERE staff_user_id=${staffId}`;
    timeType = start?.time_type || "regular";
  }
  await sql`INSERT INTO employee_time_state(staff_user_id) VALUES(${staffId}) ON CONFLICT DO NOTHING`;
  const rows = await sql`WITH updated AS (
      UPDATE employee_time_state SET last_action=CASE WHEN ${action}='time_type_change' THEN last_action ELSE ${action} END,
      last_event_at=CASE WHEN ${action}='time_type_change' THEN last_event_at ELSE NOW() END,time_type=CASE WHEN ${action} IN ('clock_in','time_type_change') THEN ${timeType} ELSE time_type END,auto_travel_enabled=TRUE,manual_type_until=NULL,updated_at=NOW()
      WHERE staff_user_id=${staffId} AND (
        (${action}='clock_in' AND (last_action IS NULL OR last_action='clock_out')) OR
        (${action}='meal_start' AND last_action IN ('clock_in','meal_end')) OR
        (${action}='meal_end' AND last_action='meal_start' AND last_event_at <= NOW() - INTERVAL '31 minutes') OR
        (${action}='clock_out' AND last_action IN ('clock_in','meal_end')) OR
        (${action}='time_type_change' AND last_action IN ('clock_in','meal_end') AND time_type<>${timeType} AND ${timeTypeSource}='auto')
      )
      RETURNING staff_user_id,NOW() AS captured_at,time_type
    ) INSERT INTO employee_time_events(staff_user_id,action,captured_at,source,request_id,actor_user_id,time_type,latitude,longitude,accuracy_meters,time_type_source,comment)
      SELECT staff_user_id,${action},captured_at,${source},${requestId},${staffId},time_type,${location?.latitude ?? null},${location?.longitude ?? null},${location?.accuracyMeters ?? null},${timeTypeSource},${String(comment).slice(0,2000)} FROM updated
      ON CONFLICT(staff_user_id,request_id) DO NOTHING RETURNING *`;
  if (!rows.length) {
    const [reused] = await sql`SELECT * FROM employee_time_events WHERE staff_user_id=${staffId} AND request_id=${requestId}`;
    if (reused) return { event: reused, state: await getEmployeeClockState(staffId), reused: true };
    if (action === "meal_end") throw fail("Lunch must last at least 31 minutes before returning to work.", "TIME_CONFLICT", 409);
    throw fail("That clock action is not available right now. Refresh the current status.", "TIME_CONFLICT", 409);
  }
  await sql`INSERT INTO employee_time_audit(staff_user_id,actor_user_id,action,details) VALUES(${staffId},${staffId},${`clock.${action}`},${JSON.stringify({ eventId: String(rows[0].id), source, ...(action === "clock_out" ? { locationStatus: location ? "captured" : "unavailable", ...(locationError ? { locationError } : {}) } : {}) })}::jsonb)`;
  return { event: rows[0], state: await getEmployeeClockState(staffId), reused: false };
}

export async function setEmployeeAutoTravel(staffUserId, enabled) {
  if (!enabled) throw fail("Travel detection is automatic and cannot be disabled.", "TIME_FORBIDDEN", 403);
  await ensureEmployeeTimeSchema();
  const actor = await findStaffUserById(staffUserId);
  if (!actor || actor.status !== "active" || !["admin", "employee"].includes(actor.role)) throw fail("Active employee access required.", "TIME_FORBIDDEN", 403);
  await sqlClient()`INSERT INTO employee_time_state(staff_user_id,auto_travel_enabled) VALUES(${id(staffUserId)},${Boolean(enabled)})
    ON CONFLICT(staff_user_id) DO UPDATE SET auto_travel_enabled=EXCLUDED.auto_travel_enabled,updated_at=NOW()`;
  return getEmployeeClockState(staffUserId);
}

export async function requestEmployeeTimeCorrection({ staffUserId, shiftId = null, startedAt, endedAt, mealMinutes = 0, reason }) {
  await ensureEmployeeTimeSchema();
  const staffId = id(staffUserId), start = new Date(startedAt), end = new Date(endedAt), meal = Number(mealMinutes), note = String(reason || "").trim();
  if (!staffId || !Number.isFinite(+start) || !Number.isFinite(+end) || end <= start || end - start > 24 * 3_600_000 || end > new Date() || !Number.isInteger(meal) || meal < 0 || meal > 360 || meal * 60000 >= end - start || note.length < 5 || note.length > 2000) throw fail("Enter a valid shift, meal duration, and reason.");
  const normalizedShiftId = shiftId ? id(shiftId) : null;
  if (shiftId && !normalizedShiftId) throw fail("Invalid shift ID.");
  const sql = sqlClient();
  if (normalizedShiftId) {
    const [owned] = await sql`SELECT id FROM employee_time_events WHERE id=${normalizedShiftId} AND staff_user_id=${staffId} AND action='clock_in'`;
    if (!owned) throw fail("Shift not found.", "TIME_NOT_FOUND", 404);
  }
  const [row] = await sql`INSERT INTO employee_time_corrections(staff_user_id,shift_id,proposed_start_at,proposed_end_at,proposed_meal_minutes,reason)
    VALUES(${staffId},${normalizedShiftId},${start.toISOString()},${end.toISOString()},${meal},${note}) RETURNING *`;
  await sql`INSERT INTO employee_time_audit(staff_user_id,actor_user_id,action,details) VALUES(${staffId},${staffId},'correction.requested',${JSON.stringify({ correctionId: String(row.id), shiftId: normalizedShiftId })}::jsonb)`;
  return row;
}

export async function reviewEmployeeTimeCorrection({ correctionId, reviewerUserId, decision, reviewNote = "" }) {
  await ensureEmployeeTimeSchema();
  const reviewer = await findStaffUserById(reviewerUserId);
  if (reviewer?.role !== "admin" || reviewer.status !== "active") throw fail("Administrator access required.", "TIME_FORBIDDEN", 403);
  if (!["approved", "rejected"].includes(decision)) throw fail("Choose approve or reject.");
  const sql = sqlClient();
  const [row] = await sql`WITH reviewed AS (
      UPDATE employee_time_corrections SET status=${decision},reviewed_by_user_id=${id(reviewerUserId)},reviewed_at=NOW(),review_note=${String(reviewNote || "").slice(0, 2000)}
      WHERE id=${id(correctionId)} AND status='pending' RETURNING *
    ), adjusted AS (
      INSERT INTO employee_time_adjustments(correction_id,staff_user_id,shift_id,started_at,ended_at,meal_minutes,approved_by_user_id)
      SELECT id,staff_user_id,shift_id,proposed_start_at,proposed_end_at,proposed_meal_minutes,${id(reviewerUserId)}
      FROM reviewed WHERE ${decision}='approved' RETURNING id
    ) SELECT reviewed.*, (SELECT id FROM adjusted) AS adjustment_id FROM reviewed`;
  if (!row) throw fail("Correction is no longer pending.", "TIME_CONFLICT", 409);
  await sql`INSERT INTO employee_time_audit(staff_user_id,actor_user_id,action,details) VALUES(${String(row.staff_user_id)},${id(reviewerUserId)},${`correction.${decision}`},${JSON.stringify({ correctionId: String(row.id), adjustmentId: row.adjustment_id ? String(row.adjustment_id) : null })}::jsonb)`;
  return row;
}

export async function saveEmployeePayPolicy({ staffUserId, actorUserId, effectiveFrom, payType, clockRequired, workerClassification, agreementNote, hourlyRateCents = 0, travelRateCents, annualSalaryCents = 0, overtimeEligible = true, overtimeMultiplier = 1.5, overtimeDailyHours = 8, overtimeWeeklyHours = 40, payPeriod = "biweekly", timeZone = "America/Los_Angeles" }) {
  await ensureEmployeeTimeSchema();
  const employee = await findStaffUserById(staffUserId);
  await requirePayrollAccess(actorUserId);
  if (!employee || !["admin", "employee"].includes(employee.role)) throw fail("Employee not found.", "TIME_NOT_FOUND", 404);
  if (travelRateCents != null && (!Number.isSafeInteger(travelRateCents) || travelRateCents < 0 || travelRateCents > 10_000_000)) throw fail("Check the travel rate.");
  const date = String(effectiveFrom || ""), hourly = Number(hourlyRateCents), annual = Number(annualSalaryCents), multiplier = Number(overtimeMultiplier), daily = Number(overtimeDailyHours), weekly = Number(overtimeWeeklyHours);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date || !["hourly", "salary"].includes(payType) || !Number.isSafeInteger(hourly) || hourly < 0 || !Number.isSafeInteger(annual) || annual < 0 || (payType === "hourly" && !hourly) || (payType === "salary" && !annual) || !Number.isFinite(multiplier) || multiplier < 1 || multiplier > 3 || !Number.isFinite(daily) || daily < 0 || daily > 24 || !Number.isFinite(weekly) || weekly < 0 || weekly > 168 || !["weekly", "biweekly", "semimonthly"].includes(payPeriod)) throw fail("Check pay policy fields.");
  try { new Intl.DateTimeFormat("en-US", { timeZone }); } catch { throw fail("Invalid time zone."); }
  const sql = sqlClient();
  {
    const [previous] = await sql`SELECT travel_rate_cents,clock_required,worker_classification,agreement_note FROM employee_pay_policies WHERE staff_user_id=${id(staffUserId)} AND effective_from<=${date} ORDER BY effective_from DESC,id DESC LIMIT 1`;
    if (travelRateCents === undefined) travelRateCents = previous?.travel_rate_cents ?? null;
    clockRequired = payType !== "salary" || (clockRequired ?? previous?.clock_required ?? true);
    workerClassification ??= previous?.worker_classification || "unknown";
    agreementNote ??= previous?.agreement_note || "";
    if (!["employee","contractor","unknown"].includes(workerClassification) || agreementNote.length > 1000) throw fail("Check the worker classification and agreement note.");
  }
  const [row] = await sql`INSERT INTO employee_pay_policies(staff_user_id,effective_from,pay_type,hourly_rate_cents,travel_rate_cents,annual_salary_cents,overtime_eligible,overtime_multiplier,overtime_daily_hours,overtime_weekly_hours,pay_period,time_zone,created_by_user_id,clock_required,worker_classification,agreement_note)
    VALUES(${id(staffUserId)},${date},${payType},${hourly},${travelRateCents},${annual},${Boolean(overtimeEligible)},${multiplier},${daily},${weekly},${payPeriod},${timeZone},${id(actorUserId)},${clockRequired},${workerClassification},${agreementNote}) RETURNING *`;
  await sql`INSERT INTO employee_time_audit(staff_user_id,actor_user_id,action,details) VALUES(${id(staffUserId)},${id(actorUserId)},'pay_policy.created',${JSON.stringify({ policyId: String(row.id), effectiveFrom: date })}::jsonb)`;
  return mapPolicy(row);
}

export async function getEmployeeTimeDetail(staffUserId, { from = null, to = null, includeAdmin = false } = {}) {
  await ensureEmployeeTimeSchema();
  const staffId = id(staffUserId), employee = await findStaffUserById(staffId);
  if (!employee) throw fail("Employee not found.", "TIME_NOT_FOUND", 404);
  const end = to ? new Date(to) : new Date(), start = from ? new Date(from) : new Date(end.getTime() - 30 * 86400000);
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start || end - start > 366 * 86400000) throw fail("Choose a valid date range of up to one year.");
  const sql = sqlClient();
  const [state, events, corrections, adjustments, policies] = await Promise.all([
    getEmployeeClockState(staffId),
    sql`SELECT * FROM employee_time_events WHERE staff_user_id=${staffId} AND captured_at>=${new Date(start.getTime() - 8 * 86400000).toISOString()} AND captured_at<=COALESCE((SELECT MIN(captured_at) FROM employee_time_events WHERE staff_user_id=${staffId} AND action='clock_out' AND captured_at>=${end.toISOString()}),${end.toISOString()}::timestamptz) ORDER BY captured_at ASC,id ASC`,
    sql`SELECT * FROM employee_time_corrections WHERE staff_user_id=${staffId} AND (status='pending' OR (proposed_start_at>=${start.toISOString()} AND proposed_start_at<${end.toISOString()})) ORDER BY created_at DESC LIMIT 500`,
    sql`SELECT (SELECT reason FROM employee_time_corrections c WHERE c.id=employee_time_adjustments.correction_id) AS reason,id,correction_id AS "correctionId",shift_id AS "shiftId",started_at AS "startedAt",ended_at AS "endedAt",meal_minutes AS "mealMinutes" FROM employee_time_adjustments WHERE staff_user_id=${staffId} AND started_at>=${new Date(start.getTime() - 8 * 86400000).toISOString()} AND started_at<${end.toISOString()} ORDER BY created_at ASC`,
    sql`SELECT * FROM employee_pay_policies WHERE staff_user_id=${staffId} ORDER BY effective_from DESC,id DESC`,
  ]);
  const {shifts:allShifts,notices} = await managedTimeDetail("employee", staffId, applyTimeAdjustments(summarizeClockEvents(events), adjustments),start,end);
  const shifts = allShifts.filter((shift) => new Date(shift.startedAt) >= start && new Date(shift.startedAt) < end);
  const mappedPolicies = policies.map(mapPolicy);
  const policyAt = instant => mappedPolicies.find(p => p.effectiveFrom <= new Intl.DateTimeFormat("en-CA", {timeZone:"America/Los_Angeles"}).format(instant)) || null;
  const currentPolicy = policyAt(new Date(+end - 1));
  const pay = calculateTimePay(allShifts, mappedPolicies, { timeZone: "America/Los_Angeles", from: start, to: end });
  const activePolicy = policyAt(new Date());
  const result = { clockRequired: activePolicy?.clockRequired !== false, adjustmentNotices:notices, employee: { id: String(employee.id), name: employee.name, department: employee.department || "", status: employee.status }, state, shifts, corrections, pay, policy: currentPolicy, from: start.toISOString(), to: end.toISOString(), truncated: false };
  if (includeAdmin) {
    result.events = events.filter(event => new Date(event.captured_at) < end);
    result.adjustments = adjustments;
    result.policyHistory = mappedPolicies;
    result.audit = await sql`SELECT * FROM employee_time_audit WHERE staff_user_id=${staffId} AND created_at>=${start.toISOString()} ORDER BY created_at DESC LIMIT 1000`;
  }
  return result;
}

export async function listEmployeeTimeAdmin({ from = null, to = null } = {}) {
  await ensureEmployeeTimeSchema();
  const employees = await listActiveStaffUsers();
  const results = await Promise.all(employees.map((employee) => getEmployeeTimeDetail(employee.id, { from, to })));
  return results.map(({ employee, state, shifts, pay, corrections, policy }) => ({ employee, state, hours: pay.totalHours, regularHours: pay.regularHours, overtimeHours: pay.overtimeHours, estimatedGrossCents: pay.estimatedGrossCents, shiftCount: shifts.length, pendingCorrections: corrections.filter((item) => item.status === "pending").length, policy }));
}
