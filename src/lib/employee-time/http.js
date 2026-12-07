import "server-only";

import { after } from "next/server";
import { notifyClockEvent } from "@/lib/time/notifications";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { mobileData, mobileError } from "@/lib/mobile/response";
import { getEmployeeTimeDetail, listEmployeeTimeAdmin, recordEmployeeClockAction, requestEmployeeTimeCorrection, reviewEmployeeTimeCorrection, saveEmployeePayPolicy, setEmployeeAutoTravel } from "@/lib/employee-time/store";

import { canPayOut } from "@/lib/time/payout-access";
import { listActiveStaffUsers } from "@/lib/staff-users";

import { getWorkWindows, saveAbsence } from "./absence";

export const employeeTimeActionSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("request_absence"), fromDay: z.iso.date(), throughDay: z.iso.date(), absenceType: z.enum(["vacation","sick","personal","unpaid"]), comment: z.string().trim().max(2000).default("") }).refine(b=>b.throughDay>=b.fromDay&&((Date.parse(b.throughDay)-Date.parse(b.fromDay))/86400000)<=365,"Choose a valid range up to one year."),
  z.object({ operation: z.literal("cancel_absence"), requestId: z.string().regex(/^\d+$/) }),
  z.object({ operation: z.literal("review_absence"), requestId: z.string().regex(/^\d+$/), decision: z.enum(["approved","rejected"]) }),
  z.object({ operation: z.literal("set_auto_travel"), enabled: z.boolean() }),
  z.object({ operation: z.literal("clock"), timeTypeSource: z.enum(["manual","auto"]).default("manual"), comment: z.string().trim().max(2000).default(""), action: z.enum(["clock_in", "meal_start", "meal_end", "clock_out", "time_type_change"]), timeType: z.enum(["regular", "travel"]).default("regular"), location: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), capturedAt:z.number().finite().optional(),accuracyMeters: z.number().nonnegative().nullable().optional() }).optional(), requestId: z.string().min(8).max(100).optional() }),
  z.object({ operation: z.literal("request_correction"), shiftId: z.string().regex(/^\d+$/).nullable().optional(), startedAt: z.iso.datetime({ offset: true }), endedAt: z.iso.datetime({ offset: true }), mealMinutes: z.number().int().min(0).max(360), reason: z.string().trim().min(5).max(2000) }),
  z.object({ operation: z.literal("review_correction"), correctionId: z.string().regex(/^\d+$/), decision: z.enum(["approved", "rejected"]), reviewNote: z.string().max(2000).optional() }),
  z.object({ operation: z.literal("save_pay_policy"), staffUserId: z.string().regex(/^\d+$/), effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), payType: z.enum(["hourly", "salary"]), hourlyRateCents: z.number().int().min(0).max(10_000_000).default(0), travelRateCents: z.number().int().min(0).max(10_000_000).nullable().optional(), workerClassification: z.enum(["unknown","employee","contractor"]).optional(), agreementNote: z.string().trim().max(1000).optional(), clockRequired: z.boolean().optional(), annualSalaryCents: z.number().int().min(0).max(10_000_000_000).default(0), overtimeEligible: z.boolean().default(true), overtimeMultiplier: z.number().min(1).max(3).default(1.5), overtimeDailyHours: z.number().min(0).max(24).default(8), overtimeWeeklyHours: z.number().min(0).max(168).default(40), payPeriod: z.enum(["weekly", "biweekly", "semimonthly"]).default("biweekly"), timeZone: z.string().min(1).max(100).default("America/Los_Angeles") }),
]);

function respond(request, mobile, data, status = 200) {
  return mobile ? mobileData(request, data, { status }) : Response.json(data, { status });
}
function errorResponse(request, mobile, error) {
  const status = Number(error?.status) || (error instanceof z.ZodError ? 400 : 503);
  const message = status === 503 ? "Employee time is temporarily unavailable." : error instanceof z.ZodError ? "Check the time information and try again." : error.message;
  return mobile ? mobileError(request, error?.code || "TIME_ERROR", message, { status }) : Response.json({ error: message, code: error?.code || "TIME_ERROR" }, { status });
}
function actor() {
  return currentDashboardAcl()?.user;
}
function isAdmin(user) {
  return user?.role === "admin" && user?.status === "active";
}

export async function getEmployeeTimeHttp(request, { mobile = false } = {}) {
  try {
    const user = actor();
    if (!user) throw Object.assign(new Error("Employee access required."), { status: 403, code: "TIME_FORBIDDEN" });
    const url = new URL(request.url), staffUserId = url.searchParams.get("staffUserId"), summary = url.searchParams.get("summary") === "1";
    const payoutAccess = canPayOut(currentDashboardAcl());
    if (summary && payoutAccess && !isAdmin(user)) {
      const staff = await listActiveStaffUsers();
      return respond(request, mobile, { employees: staff.map(({ id, name }) => ({ employee: { id: String(id), name } })) });
    }
    if ((staffUserId && String(staffUserId) !== String(user.id)) || summary) {
      if (!isAdmin(user)) throw Object.assign(new Error("Administrator access required."), { status: 403, code: "TIME_FORBIDDEN" });
    }
    if (staffUserId && !/^\d+$/.test(staffUserId)) throw Object.assign(new Error("Invalid employee ID."), { status: 400, code: "TIME_INVALID" });
    if (url.searchParams.get("windows") === "1") return respond(request,mobile,await getWorkWindows(user));
    const range = { from: url.searchParams.get("from"), to: url.searchParams.get("to") };
    const data = summary ? { employees: await listEmployeeTimeAdmin(range) } : { ...await getEmployeeTimeDetail(staffUserId || user.id, { ...range, includeAdmin: isAdmin(user) }), isAdmin: isAdmin(user), canPayOut: payoutAccess, canViewReimbursements: currentDashboardAcl()?.pages?.accounting?.view === true, canManagePay: currentDashboardAcl()?.pages?.payroll?.write === true, canWrite: currentDashboardAcl()?.pages?.time?.write === true };
    return respond(request, mobile, data);
  } catch (error) { return errorResponse(request, mobile, error); }
}

export async function runEmployeeTimeAction(input, { mobile = false } = {}) {
  const user = actor();
  if (!user) throw Object.assign(new Error("Employee access required."), { status: 403, code: "TIME_FORBIDDEN" });
  const body = employeeTimeActionSchema.parse(input);
  let result;
  if (["request_absence","cancel_absence","review_absence"].includes(body.operation)) result = await saveAbsence(user,body);
  else if (body.operation === "clock") result = await recordEmployeeClockAction({ staffUserId: user.id, action: body.action, timeType: body.timeType, timeTypeSource: body.timeTypeSource, location: body.location, comment: body.comment, requestId: body.requestId || randomUUID(), source: mobile ? "mobile" : "web" });
  else if (body.operation === "set_auto_travel") result = await setEmployeeAutoTravel(user.id, body.enabled);
  else if (body.operation === "request_correction") result = await requestEmployeeTimeCorrection({ staffUserId: user.id, ...body });
  else {
    if (!isAdmin(user)) throw Object.assign(new Error("Administrator access required."), { status: 403, code: "TIME_FORBIDDEN" });
    if (body.operation === "review_correction") result = await reviewEmployeeTimeCorrection({ correctionId: body.correctionId, reviewerUserId: user.id, decision: body.decision, reviewNote: body.reviewNote });
    else result = await saveEmployeePayPolicy({ ...body, actorUserId: user.id });
  }
  if (body.operation === "clock" && result?.event && ["clock_in","clock_out"].includes(result.event.action)) {
    const event = result.event;
    after(() => notifyClockEvent({kind:"employee",personId:user.id,name:user.name || "Employee",eventId:event.id,action:event.action,timeType:event.time_type || "regular"}).catch(() => console.error("Employee clock notification failed")));
  }
  return { ok: true, result };
}

export async function postEmployeeTimeHttp(request, { mobile = false } = {}) {
  try { return respond(request, mobile, await runEmployeeTimeAction(await request.json(), { mobile })); }
  catch (error) { return errorResponse(request, mobile, error); }
}
