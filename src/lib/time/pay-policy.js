import { z } from 'zod';
export const payPolicySchema = z.object({
  kind: z.literal("employee"), personId: z.string().regex(/^\d+$/),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value),
  payType: z.enum(["hourly", "salary"]).default("hourly"), hourlyRateCents: z.number().int().min(0).max(10_000_000),
  travelRateCents: z.number().int().min(0).max(10_000_000).nullable().default(null), workerClassification: z.enum(["unknown","employee","contractor"]).optional(), agreementNote: z.string().trim().max(1000).optional(), clockRequired: z.boolean().optional(), annualSalaryCents: z.number().int().min(0).max(10_000_000_000).default(0),
  overtimeEligible: z.boolean().default(true), overtimeMultiplier: z.number().min(1).max(3).default(1.5),
  overtimeDailyHours: z.number().min(0).max(24).default(8), overtimeWeeklyHours: z.number().min(0).max(168).default(40),
  payPeriod: z.enum(["weekly", "biweekly", "semimonthly"]).default("weekly"),
  timeZone: z.string().refine(value => { try { new Intl.DateTimeFormat("en-US", { timeZone: value }); return true; } catch { return false; } }).default("America/New_York"),
}).refine(value => (value.kind !== "installer" || value.payType === "hourly") && (value.payType === "hourly" ? value.hourlyRateCents > 0 : value.annualSalaryCents > 0));

