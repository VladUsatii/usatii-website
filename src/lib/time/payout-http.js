import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { neon } from "@/lib/database";
import { getEmployeeTimeDetail } from "@/lib/employee-time/store";
import { canPayOut } from "@/lib/time/payout-access";
import { paypalEnabled, paypalEmployeeEmail } from "@/lib/time/paypal-api";
import { findStaffUserById } from "@/lib/staff-users";
import { linkedPayoutBank } from "@/lib/time/payout-bank-store";
import { plaid, plaidEnvironment, payoutBank } from "@/lib/time/plaid-payout";

export const payoutRangeSchema = z.object({
  staffUserId: z.string().regex(/^\d{1,19}$/),
  from: z.iso.datetime().nullable(), to: z.iso.datetime().nullable(),
});
export const payoutPaymentSchema = payoutRangeSchema.extend({
  shiftId: z.string().min(1).max(100),
  amount: z.string().regex(/^(?:0|[1-9]\d{0,5})\.\d{2}$/).refine(value => value !== "0.00"),
  startedAt: z.iso.datetime({ offset: true }), endedAt: z.iso.datetime({ offset: true }),
  workedHours: z.number().positive(),
  last4: z.string().regex(/^\d{2,4}$/),
  method: z.literal("plaid_ach"),
});
const reply = (error, status) => Response.json({ error }, { status });
const bankRevision = bank => bank && createHash("sha256").update(JSON.stringify([bank.accountId, bank.accessToken])).digest("hex");

async function database() {
  const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  await sql`CREATE TABLE IF NOT EXISTS employee_time_payouts (
    environment TEXT NOT NULL, staff_user_id BIGINT NOT NULL, shift_id TEXT NOT NULL,
    payout_id UUID NOT NULL UNIQUE, actor_user_id BIGINT NOT NULL, method TEXT NOT NULL,
    amount NUMERIC(8,2) NOT NULL CHECK (amount > 0), account_last4 TEXT NOT NULL,
    started_at TIMESTAMPTZ NOT NULL, ended_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), authorization_id TEXT, transfer_id TEXT,
    status TEXT NOT NULL DEFAULT 'submitting',
    PRIMARY KEY (environment, staff_user_id, shift_id)
  )`;
  return sql;
}

export async function handleTimecardPayout(request, write, { expectedEnvironment, expectedBank, includeBankRevision = false } = {}) {
  const acl = currentDashboardAcl();
  if (!canPayOut(acl)) return reply("You do not have permission to pay out timecards.", 403);
  if (write && !/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) return reply("Send payout requests as JSON.", 415);
  try {
    const params = new URL(request.url).searchParams;
    const input = write ? payoutPaymentSchema.parse(await request.json()) : payoutRangeSchema.parse({
      staffUserId: params.get("staffUserId"), from: params.get("from"), to: params.get("to"),
    });
    const environment = plaidEnvironment();
    if (expectedEnvironment && environment !== expectedEnvironment) return reply("The payout environment changed. Review the payout again.", 409);
    const bank = environment ? (payoutBank(input.staffUserId) || await linkedPayoutBank(environment, input.staffUserId)) : null;
    if (expectedBank && bankRevision(bank) !== expectedBank) return reply("The payout bank changed. Review the payout again.", 409);
    const detail = await getEmployeeTimeDetail(input.staffUserId, input);
    if (detail.employee.status !== "active") return reply("Active employee not found.", 404);
    const shifts = detail.shifts.filter(shift => shift.id && !shift.open && shift.endedAt &&
      +new Date(shift.endedAt) <= Date.now() && shift.workedHours > 0);
    if (!write) {
      const sql = await database();
      const ledgerEnvironment = environment || (process.env.VERCEL_ENV === "production" ? "production" : "sandbox");
      const rows = await sql`SELECT shift_id, amount::text, status, authorization_id, transfer_id
        FROM employee_time_payouts WHERE environment=${ledgerEnvironment} AND staff_user_id=${input.staffUserId}
        AND shift_id=ANY(${shifts.map(shift => String(shift.id))}::text[])`;
      const payouts = new Map();
      for (let start = 0; start < rows.length; start += 10) {
        await Promise.all(rows.slice(start, start + 10).map(async row => {
          let status = row.status;
          if (row.authorization_id && environment) {
            try {
              // Plaid supports lookup by authorization ID even if create timed out.
              const { transfer } = await plaid(environment, "transfer/get", { transfer_id: row.transfer_id || row.authorization_id });
              status = transfer.status;
            } catch {
              status = "review";
            }
          } else if (row.authorization_id) status = "review";
          payouts.set(row.shift_id, { status, amount: row.amount });
        }));
      }
      return Response.json({
        employeeName: detail.employee.name, last4: bank?.last4 ?? null, available: Boolean(environment),
        sandbox: environment === "sandbox",
        ...(includeBankRevision ? { bankRevision: bankRevision(bank) } : {}),
        shifts: shifts.map(({ id, startedAt, endedAt, workedHours }) => ({
          id: String(id), startedAt, endedAt, workedHours, payout: payouts.get(String(id)) ?? null,
        })),
      });
    }

    if (paypalEnabled()) {
      const employee = await findStaffUserById(input.staffUserId);
      if (employee?.email?.trim().toLowerCase() === paypalEmployeeEmail) {
        return reply("Use the employee’s PayPal invoices for this Timecard.", 409);
      }
    }
    if (!bank || bank.last4 !== input.last4) return reply("The employee’s bank is unavailable or has changed. Refresh before paying.", 409);
    const shift = shifts.find(row => String(row.id) === input.shiftId);
    if (!shift) return reply("Select a completed shift for this employee.", 404);
    if (+new Date(shift.startedAt) !== +new Date(input.startedAt) || +new Date(shift.endedAt) !== +new Date(input.endedAt) || shift.workedHours !== input.workedHours) {
      return reply("This shift changed. Review it again before paying.", 409);
    }
    if (detail.corrections.some(item => item.status === "pending" && String(item.shift_id) === input.shiftId)) {
      return reply("Resolve the pending timecard correction before paying this shift.", 409);
    }
    const sql = await database(), payoutId = randomUUID();
    const [claim] = await sql`INSERT INTO employee_time_payouts
      (environment,staff_user_id,shift_id,payout_id,actor_user_id,method,amount,account_last4,started_at,ended_at)
      VALUES (${environment},${input.staffUserId},${input.shiftId},${payoutId},${acl.user.id},${input.method},${input.amount},${bank.last4},${shift.startedAt},${shift.endedAt})
      ON CONFLICT (environment,staff_user_id,shift_id) DO NOTHING RETURNING payout_id`;
    if (!claim) return reply("This shift already has a payout record. Refresh to see its status.", 409);

    const account = { access_token: bank.accessToken, account_id: bank.accountId };
    try {
      const { authorization } = await plaid(environment, "transfer/authorization/create", {
        ...account, type: "credit", network: "ach", ach_class: "ppd",
        amount: input.amount, user: { legal_name: bank.legalName }, idempotency_key: payoutId,
      });
      if (authorization.decision !== "approved" || authorization.decision_rationale) {
        await sql`UPDATE employee_time_payouts SET status='review' WHERE payout_id=${payoutId}`;
        return reply("Plaid did not clear this payout. Review it before taking further action.", 409);
      }
      // Save the authorization before sending money so an interrupted response can be reconciled.
      await sql`UPDATE employee_time_payouts SET authorization_id=${authorization.id} WHERE payout_id=${payoutId}`;
      const { transfer } = await plaid(environment, "transfer/create", {
        ...account, authorization_id: authorization.id, amount: input.amount, description: "PAYROLL",
        metadata: { payout_id: payoutId },
      });
      await sql`UPDATE employee_time_payouts SET transfer_id=${transfer.id},status=${transfer.status} WHERE payout_id=${payoutId}`;
      return Response.json({ ok: true });
    } catch {
      await sql`UPDATE employee_time_payouts SET status='review' WHERE payout_id=${payoutId}`;
      return reply("The payout could not be confirmed. Refresh its status before taking further action.", 502);
    }
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) return reply("Check the payout fields and date range.", 400);
    if (error.status === 400 || error.status === 404) return reply(error.message, error.status);
    return reply("Timecard payouts are temporarily unavailable.", 503);
  }
}

export async function runTimecardPayout(input, write = false, options) {
  const url = new URL("https://www.usatii.com/api/dashboard/time/payouts/");
  if (!write) for (const [key, value] of Object.entries(input)) if (value != null) url.searchParams.set(key, value);
  const response = await handleTimecardPayout(new Request(url, write ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  } : undefined), write, options);
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}


export async function prepareTimecardPayout(input) {
  const range = payoutRangeSchema.parse({ staffUserId: input.staffUserId, from: input.from ?? null, to: input.to ?? null });
  const data = await runTimecardPayout(range, false, { includeBankRevision: true });
  const shift = data.shifts.find(item => item.id === input.shiftId);
  if (!data.available || !data.last4 || !shift || shift.payout) {
    throw Object.assign(new Error("Select an unpaid completed shift with an available payout bank."), { status: 409 });
  }
  const payment = payoutPaymentSchema.parse({ ...range, shiftId: shift.id, amount: input.amount, startedAt: shift.startedAt,
    endedAt: shift.endedAt, workedHours: shift.workedHours, last4: data.last4, method: "plaid_ach" });
  return { payment, employeeName: data.employeeName, bankRevision: data.bankRevision, environment: data.sandbox ? "sandbox" : "production" };
}
