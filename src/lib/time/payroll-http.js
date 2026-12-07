import "server-only";
import { z } from "zod";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { getEmployeeTimeDetail, saveEmployeePayPolicy } from "@/lib/employee-time/store";
import { earnedReviewBonusCents } from "@/lib/review-bonuses/store";
import { mobileData, mobileError } from "@/lib/mobile/response";

export const payPolicySchema = z.object({
  kind: z.literal("employee"), personId: z.string().regex(/^\d+$/),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value),
  payType: z.enum(["hourly", "salary"]).default("hourly"), hourlyRateCents: z.number().int().min(0).max(10_000_000),
  travelRateCents: z.number().int().min(0).max(10_000_000).nullable().default(null), workerClassification: z.enum(["unknown","employee","contractor"]).optional(), agreementNote: z.string().trim().max(1000).optional(), clockRequired: z.boolean().optional(), annualSalaryCents: z.number().int().min(0).max(10_000_000_000).default(0),
  overtimeEligible: z.boolean().default(true), overtimeMultiplier: z.number().min(1).max(3).default(1.5),
  overtimeDailyHours: z.number().min(0).max(24).default(8), overtimeWeeklyHours: z.number().min(0).max(168).default(40),
  payPeriod: z.enum(["weekly", "biweekly", "semimonthly"]).default("weekly"),
  timeZone: z.string().refine(value => { try { new Intl.DateTimeFormat("en-US", { timeZone: value }); return true; } catch { return false; } }).default("America/Los_Angeles"),
}).refine(value => (value.kind !== "installer" || value.payType === "hourly") && (value.payType === "hourly" ? value.hourlyRateCents > 0 : value.annualSalaryCents > 0));

export async function readPayroll({ personId, kind, from, to } = {}) {
  const acl = currentDashboardAcl();
  if (!acl?.pages?.payroll?.view) throw Object.assign(new Error("Payroll access required."), { status: 403 });
  if (personId) {
    z.object({ personId: z.string().regex(/^\d+$/), kind: z.literal("employee") }).parse({ personId, kind });
    const detail = await getEmployeeTimeDetail(personId, { from, to, includeAdmin:true });
    const period = detail.period || detail;
    const reviewBonusCents = await earnedReviewBonusCents(kind + ":" + personId, period.from, period.to);
    const { quickBooksWorkerClassification } = await import("./worker-classification");
    const linkedClassification = await quickBooksWorkerClassification(kind, personId);
    return { ...detail, linkedClassification, reviewBonusCents };
  }
  const employees = await listActiveStaffUsers();
  return { people: employees.map(person => ({id:String(person.id),name:person.name,kind:"employee"})),
    canWrite: acl.pages.payroll.write === true };
}

export async function runPayrollPolicy(input) {
  const acl = currentDashboardAcl();
  if (!acl?.pages?.payroll?.write) throw Object.assign(new Error("Payroll access required."), { status: 403 });
  const body = payPolicySchema.parse(input);
  const policy = await saveEmployeePayPolicy({ ...body, staffUserId: body.personId, actorUserId: acl.user.id });
  return { ok: true, policy };
}

export async function payrollHttp(request, { mobile = false, write = false } = {}) {
  try {
    const params = new URL(request.url).searchParams;
    const result = write ? await runPayrollPolicy(await request.json()) : await readPayroll({
      personId: params.get("personId"), kind: params.get("kind"), from: params.get("from"), to: params.get("to"),
    });
    return mobile ? mobileData(request, result) : Response.json(result);
  } catch (error) {
    const status = error instanceof z.ZodError ? 400 : error.status || 503, message = status === 400 ? "Check the pay policy fields." : status === 503 ? "Payroll is temporarily unavailable." : error.message;
    return mobile ? mobileError(request, "PAYROLL_ERROR", message, { status }) : Response.json({ error: message }, { status });
  }
}
