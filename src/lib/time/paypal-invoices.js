import "server-only";
import { neon } from "@/lib/database";
import { getEmployeeTimeDetail } from "@/lib/employee-time/store";
import { withQueuedWorkerLease } from "@/lib/queued-worker-lease";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { createStaffAccountChangeLog } from "@/lib/staff-account-security";
import { paypalBillingEmail, paypalCheckoutUrl, paypalClient, paypalEmployeeEmail } from "./paypal-api";
import { randomUUID } from "node:crypto";
import { duePaypalPeriods, easternDay, isUnpaidPaypalInvoice, overlapsRange } from "./paypal-periods";

let schema;
async function database() {
  const sql = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
  schema ||= sql.transaction([sql`CREATE TABLE IF NOT EXISTS timecard_paypal_invoices (
    start_day date PRIMARY KEY, end_day date NOT NULL, payday date NOT NULL,
    amount_cents bigint NOT NULL, bill_to text NOT NULL, paypal_id text UNIQUE,
    status text NOT NULL DEFAULT 'CREATING', checkout_url text,
    payday_notified boolean NOT NULL DEFAULT false, paid_notified boolean NOT NULL DEFAULT false
  )`,
    sql`ALTER TABLE timecard_paypal_invoices ADD COLUMN IF NOT EXISTS invoice_number text`,
    sql`UPDATE timecard_paypal_invoices SET invoice_number='RIT-VLAD-' || to_char(start_day,'YYYYMMDD') WHERE invoice_number IS NULL`,
    sql`ALTER TABLE timecard_paypal_invoices ALTER COLUMN invoice_number SET NOT NULL`,
    sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='timecard_paypal_invoices'::regclass AND conname='timecard_paypal_number_pk') THEN
        ALTER TABLE timecard_paypal_invoices DROP CONSTRAINT timecard_paypal_invoices_pkey,
          ADD CONSTRAINT timecard_paypal_number_pk PRIMARY KEY (invoice_number);
      END IF;
    END $$`,
  ]).catch(error => { schema = null; throw error; });
  await schema;
  return sql;
}

const email = user => String(user.email || "").trim().toLowerCase();
const payable = new Set(["SENT", "UNPAID", "VIEWED", "PARTIALLY_PAID"]);
const amount = cents => (Number(cents) / 100).toFixed(2);
const invoicePath = id => `/v2/invoicing/invoices/${encodeURIComponent(id)}`;
const columns = "invoice_number, start_day::text, end_day::text, payday::text, amount_cents, bill_to, paypal_id, status, checkout_url, payday_notified, paid_notified";

export async function listTimecardPaypalInvoices() {
  const sql = await database();
  const rows = await sql.query(`SELECT ${columns} FROM timecard_paypal_invoices ORDER BY end_day DESC`);
  return rows.map(row => ({
    number: row.invoice_number, startDay: row.start_day, endDay: row.end_day, payday: row.payday,
    amount: amount(row.amount_cents), status: row.status,
    checkoutUrl: payable.has(row.status) ? paypalCheckoutUrl(row.checkout_url) : null,
  }));
}

async function refreshInvoice(sql, paypal, row, staff, sendDraft = false) {
  let id = row.paypal_id;
  if (!id) {
    const number = row.invoice_number;
    const found = await paypal("/v2/invoicing/search-invoices", { invoice_number: number });
    const matches = (found?.items || []).filter(item => item.detail?.invoice_number === number);
    if (matches.length > 1) throw new Error("Multiple PayPal invoices match the same timecard period.");
    if (matches.length) {
      id = matches[0].id;
    } else {
      const created = await paypal("/v2/invoicing/invoices", {
        detail: { invoice_number: number, currency_code: "USD", payment_term: { term_type: "DUE_ON_RECEIPT" } },
        primary_recipients: [{ billing_info: { email_address: row.bill_to } }],
        items: [{ name: "Software development", description: `Timecard: ${row.start_day} through ${row.end_day}`, quantity: "1",
          unit_amount: { currency_code: "USD", value: amount(row.amount_cents) } }],
        configuration: { allow_tip: false, partial_payment: { allow_partial_payment: false } },
      }, number);
      id = created?.id || created?.href?.match(/\/(INV2-[A-Z0-9-]+)$/)?.[1];
    }
    if (!/^INV2-[A-Z0-9-]+$/.test(id || "")) throw new Error("Missing PayPal invoice ID.");
    await sql`UPDATE timecard_paypal_invoices SET paypal_id=${id} WHERE invoice_number=${row.invoice_number}`;
  }

  const path = invoicePath(id);
  let invoice = await paypal(path);
  if (invoice.detail?.invoice_number !== row.invoice_number ||
      invoice.amount?.currency_code !== "USD" || Number(invoice.amount?.value) !== Number(amount(row.amount_cents)) ||
      email({ email: invoice.primary_recipients?.[0]?.billing_info?.email_address }) !== email({ email: row.bill_to })) {
    throw new Error("PayPal invoice differs from the Timecard record.");
  }
  if (sendDraft && invoice.status === "DRAFT") {
    await paypal(path + "/send", { send_to_invoicer: false, send_to_recipient: false }, row.invoice_number + "-send");
    invoice = await paypal(path);
  }
  const status = invoice.status === "PAID" && Number(invoice.due_amount?.value ?? 0) !== 0 ? "PAYMENT_PENDING" : invoice.status;
  const url = paypalCheckoutUrl(invoice.detail?.metadata?.recipient_view_url);
  await sql`UPDATE timecard_paypal_invoices SET status=${status}, checkout_url=${url} WHERE paypal_id=${id}`;

  const period = `${row.start_day} through ${row.end_day}`;
  if (payable.has(status) && url && !row.payday_notified) {
    const recipients = new Set((process.env.TIMECARD_PAYPAL_NOTIFY_EMAILS || "").toLowerCase().split(",").map(value => value.trim()));
    const payers = staff.filter(user => recipients.has(email(user)));
    if (payers.length) {
      await Promise.all(payers.map(user => createStaffAccountChangeLog({
        targetUserId: user.id, eventType: "timecard_paypal_due",
        fieldDiff: { personId: staff.find(person => email(person) === paypalEmployeeEmail)?.id },
        summary: `Vlad’s PayPal invoice for ${period} is ready. Open his Timecard to pay $${amount(row.amount_cents)}.`,
        dedupeKey: `timecard-paypal-due:${id}`,
      })));
      await sql`UPDATE timecard_paypal_invoices SET payday_notified=true WHERE paypal_id=${id}`;
    }
  }
  if (status === "PAID" && !row.paid_notified) {
    const vlad = staff.find(user => email(user) === paypalEmployeeEmail);
    if (vlad) {
      await createStaffAccountChangeLog({
        targetUserId: vlad.id, eventType: "timecard_paypal_paid",
        summary: `Your PayPal invoice for ${period} was paid in full ($${amount(row.amount_cents)}).`,
        dedupeKey: `timecard-paypal-paid:${id}`,
      });
      await sql`UPDATE timecard_paypal_invoices SET paid_notified=true WHERE paypal_id=${id}`;
    }
  }
  return invoice;
}

export async function externalPaypalCoverage(staffId) {
  const sql = await database();
  const [ledger] = await sql`SELECT to_regclass('employee_time_payouts') IS NOT NULL AS exists`;
  const ranges = ledger.exists ? await sql`SELECT
    (started_at AT TIME ZONE 'America/New_York')::date::text AS "startDay",
    ((ended_at - interval '1 microsecond') AT TIME ZONE 'America/New_York')::date::text AS "endDay"
    FROM employee_time_payouts WHERE environment='production' AND staff_user_id=${staffId}` : [];
  for (const value of (process.env.TIMECARD_PAYPAL_SKIP_PAYDAYS || "").split(",")) {
    const day = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const lag = day < "2026-11-20" ? 7 : 5;
    const end = Date.parse(day) - lag * 86400000;
    ranges.push({ startDay: new Date(end - 13 * 86400000).toISOString().slice(0,10),
      endDay: new Date(end).toISOString().slice(0,10) });
  }
  return ranges;
}

async function reserveInvoice(sql, staffId, period, external, custom) {
  if (overlapsRange(external, period.startDay, period.endDay)) return "These dates include a recorded payout.";
  const existing = await sql`SELECT 1 FROM timecard_paypal_invoices
    WHERE start_day<=${period.endDay} AND end_day>=${period.startDay}
      AND (NOT ${custom} OR status NOT IN ('CANCELLED','REFUNDED')) LIMIT 1`;
  if (existing.length) return "These dates overlap an existing invoice.";
  const detail = await getEmployeeTimeDetail(staffId, period);
  if (detail.pay.salaryWeeks?.length) return "Salary is included in Timecard payroll. Review it separately from shift invoices.";
  const pending = detail.corrections.some(row => row.status === "pending" &&
    (detail.pay.lines.some(line => String(line.shiftId) === String(row.shift_id)) ||
      (+new Date(row.proposed_start_at) < +new Date(period.to) && +new Date(row.proposed_end_at) > +new Date(period.from))));
  if (pending || detail.shifts.some(shift => shift.open)) return "Resolve open shifts and pending corrections first.";
  if (!Number.isSafeInteger(detail.pay.estimatedGrossCents) || detail.pay.estimatedGrossCents <= 0) return "No payable earnings in this range.";
  const number = custom ? `RIT-${randomUUID().replaceAll("-","").slice(0,20)}` : `RIT-VLAD-${period.startDay.replaceAll("-", "")}`;
  const [row] = await sql`INSERT INTO timecard_paypal_invoices(invoice_number,start_day,end_day,payday,amount_cents,bill_to)
    VALUES (${number},${period.startDay},${period.endDay},${period.payday},${detail.pay.estimatedGrossCents},${paypalBillingEmail()})
    RETURNING invoice_number,start_day::text,end_day::text,amount_cents,bill_to`;
  return row;
}

export async function cancelUnpaidPaypalInvoice(number, period) {
  return withQueuedWorkerLease("timecard-paypal", async () => {
    const sql = await database();
    const [row] = await sql.query(`SELECT ${columns} FROM timecard_paypal_invoices
      WHERE invoice_number=$1 AND start_day<=$2 AND end_day>=$3`, [number, period.endDay, period.startDay]);
    if (!row?.paypal_id || !isUnpaidPaypalInvoice(row.status)) return { error: "Only an overlapping unpaid invoice can be canceled." };
    const paypal = await paypalClient();
    const staff = await listActiveStaffUsers();
    const current = await refreshInvoice(sql, paypal, row, staff);
    if (!isUnpaidPaypalInvoice(current.status) || current.payments?.transactions?.length ||
        Number(current.due_amount?.value) !== Number(current.amount.value)) {
      return { error: "This invoice is no longer fully unpaid. Check its payment status." };
    }
    await paypal(invoicePath(row.paypal_id) + "/cancel", { send_to_invoicer: false, send_to_recipient: false }, number + "-cancel");
    const updated = await refreshInvoice(sql, paypal, row, staff);
    if (updated.status !== "CANCELLED") return { error: "PayPal has not confirmed cancellation yet." };
    return { canceled: true };
  });
}

export async function createCustomPaypalInvoice(staffId, period) {
  if (period.endDay > easternDay(new Date())) return { error: "Choose an end date of today or earlier." };
  return withQueuedWorkerLease("timecard-paypal", async () => {
    const sql = await database();
    const row = await reserveInvoice(sql, staffId, period, await externalPaypalCoverage(staffId), true);
    if (typeof row === "string") return { error: row };
    try {
      const invoice = await refreshInvoice(sql, await paypalClient(), row, await listActiveStaffUsers(), true);
      const checkoutUrl = payable.has(invoice.status) && paypalCheckoutUrl(invoice.detail?.metadata?.recipient_view_url);
      if (checkoutUrl) return { checkoutUrl };
    } catch (error) {
      console.error("Custom PayPal invoice preparation failed", { number: row.invoice_number, error: error.message });
    }
    return { error: "Invoice saved. PayPal checkout is not ready yet. The next sync will retry.", status: 503 };
  });
}

export async function syncTimecardPaypalInvoices(now = new Date()) {
  const sql = await database();
  const staff = await listActiveStaffUsers();
  const vlad = staff.find(user => email(user) === paypalEmployeeEmail);
  if (!vlad) throw new Error("The designated Timecard account is inactive or missing.");
  const external = await externalPaypalCoverage(vlad.id);
  for (const period of duePaypalPeriods(now)) {
    await reserveInvoice(sql, vlad.id, period, external, false);
  }
  const rows = await sql.query(`SELECT ${columns} FROM timecard_paypal_invoices
    WHERE status NOT IN ('CANCELLED','REFUNDED') AND (status <> 'PAID' OR NOT paid_notified)
    ORDER BY payday`);
  if (!rows.length) return { checked: 0 };
  const paypal = await paypalClient();
  let failed = 0;
  for (const row of rows) {
    try {
      await refreshInvoice(sql, paypal, row, staff, true);
    } catch (error) {
      failed++;
      console.error("Timecard PayPal invoice sync failed", { payday: row.payday, error: error.message });
    }
  }
  return { checked: rows.length, failed };
}

export async function receiveTimecardPaypalWebhook(request, event) {
  const signature = Object.fromEntries(["auth-algo", "cert-url", "transmission-id", "transmission-sig", "transmission-time"]
    .map(name => [name.replaceAll("-", "_"), request.headers.get("paypal-" + name)]));
  if (Object.values(signature).some(value => !value)) return false;
  const paypal = await paypalClient();
  const verified = await paypal("/v1/notifications/verify-webhook-signature", {
    ...signature, webhook_id: process.env.TIMECARD_PAYPAL_WEBHOOK_ID, webhook_event: event,
  });
  if (verified?.verification_status !== "SUCCESS") return false;
  if (!event.event_type.startsWith("INVOICING.INVOICE.")) return true;
  const id = [event.resource?.invoice?.id, event.resource?.id].find(value => /^INV2-[A-Z0-9-]+$/.test(value || ""));
  if (!id) return true;
  return withQueuedWorkerLease("timecard-paypal", async () => {
    const sql = await database();
    const [row] = await sql.query(`SELECT ${columns} FROM timecard_paypal_invoices WHERE paypal_id=$1`, [id]);
    if (row) await refreshInvoice(sql, paypal, row, await listActiveStaffUsers());
    return true;
  });
}
