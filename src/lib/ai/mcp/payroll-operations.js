import "server-only";
import { z } from "zod";
import { employeeTimeActionSchema } from "@/lib/employee-time/http";
import { timeManagementSchema } from "@/lib/time/management-http";
import { payPolicySchema } from "@/lib/time/payroll-http";
import { canPayOut } from "@/lib/time/payout-access";
import { payoutRangeSchema } from "@/lib/time/payout-http";

const kind = z.enum(["employee"]);
const personId = z.string().regex(/^\d{1,19}$/);
const timeRange = { from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) };
const admin = ({ user }) => user.role === "admin" && user.status === "active";
const manager = ({ pages }) => pages.time?.write === true;
const timecardUrl = "https://usatii.com/dashboard/?tab=time";
const employeeAction = (operation, args = employeeTimeActionSchema.options.find(schema => schema.shape.operation.value === operation).omit({ operation: true }).strict()) => ({
  page: "time",
  write: true,
  args,
  async run(_context, args) {
    const { runEmployeeTimeAction } = await import("@/lib/employee-time/http");
    return runEmployeeTimeAction({ ...args, operation });
  },
});
const manageAction = operation => ({
  page: "time",
  write: true,
  args: timeManagementSchema.options.find(schema => schema.shape.operation.value === operation).omit({ operation: true }).strict(),
  async run(_context, args) {
    const { runTimeManagement } = await import("@/lib/time/management-http");
    return runTimeManagement({ ...args, operation });
  },
});

async function resultFrom(response) {
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

export const payrollOperations = {
  list_payroll_people: {
    page: "payroll",
    description: "List the payroll roster for employees. Returns person IDs for period hours and payroll reads.",
    args: z.strictObject({}),
    async run() {
      const { readPayroll } = await import("@/lib/time/payroll-http");
      return readPayroll();
    },
  },
  read_person_payroll: {
    page: "payroll",
    description: "Read recorded hours, timesheet shifts, and payroll totals for one employee over an explicit date range. Get personId from list_payroll_people.",
    args: z.strictObject({ kind, personId, ...timeRange }),
    async run(_context, args) {
      const { readPayroll } = await import("@/lib/time/payroll-http");
      return readPayroll(args);
    },
  },
  save_payroll_policy: {
    page: "payroll", write: true,
    description: "Save an effective-dated employee pay policy with the exact rates and overtime settings supplied by the user. Rates are in cents.",
    args: payPolicySchema.strict(),
    async run(_context, args) {
      const { runPayrollPolicy } = await import("@/lib/time/payroll-http");
      return runPayrollPolicy(args);
    },
  },
  list_timecard_team: {
    page: "time", eligible: admin,
    description: "Read the administrator's employee timecard summaries and pending corrections for a date range.",
    args: z.strictObject(timeRange),
    async run(_context, args) {
      const { listEmployeeTimeAdmin } = await import("@/lib/employee-time/store");
      return { employees: await listEmployeeTimeAdmin(args) };
    },
  },
  read_employee_timecard: {
    page: "time", eligible: admin,
    description: "Read a selected employee's timecard, clock events, adjustments, corrections and audit trail.",
    args: z.strictObject({ staffUserId: personId, ...timeRange }),
    async run(_context, { staffUserId, ...range }) {
      const { getEmployeeTimeDetail } = await import("@/lib/employee-time/store");
      return getEmployeeTimeDetail(staffUserId, { ...range, includeAdmin: true });
    },
  },
  export_employee_timecard_shifts: {
    page: "time", eligible: admin,
    description: "Export a selected employee's shifts as CSV for a date range.",
    args: z.strictObject({ staffUserId: personId, ...timeRange }),
    async run(_context, { staffUserId, ...range }) {
      const { getEmployeeTimeDetail } = await import("@/lib/employee-time/store");
      const { shifts } = await getEmployeeTimeDetail(staffUserId, range);
      const rows = [
        ["Start", "End", "Lunch minutes", "Worked hours", "Corrected"],
        ...shifts.map(shift => [shift.startedAt, shift.endedAt, shift.mealMinutes, shift.workedHours.toFixed(2), shift.corrected ? "Yes" : "No"]),
      ];
      const csv = rows.map(row => row.map(cell => `"${String(cell ?? "").replaceAll('"', '""')}"`).join(",")).join("\n");
      return { filename: `employee-time-${staffUserId}.csv`, csv };
    },
  },
  read_managed_timecard: {
    page: "time", eligible: manager,
    description: "Read the manager's employee calendar and government jobs, or a selected person's shift revision, audit history and current on-clock location.",
    args: z.strictObject({ kind, personId: personId.optional(), ...timeRange }),
    async run(_context, args) {
      const { readManagedTime } = await import("@/lib/time/management-http");
      return readManagedTime(args);
    },
  },
  save_managed_timecard_shift: {
    ...manageAction("shift"),
    description: "Add, correct, or remove a completed timecard shift as a manager. Read the current revision and use the exact shift ID. Supply a reason.",
  },
  create_timecard_government_job: {
    ...manageAction("job"),
    description: "Add a government job and its hourly rate in cents to Timecard.",
  },
  review_employee_time_correction: {
    ...employeeAction("review_correction"), eligible: admin,
    description: "Record an administrator's decision for one pending employee time correction. Approval applies the requested adjustment.",
  },
  request_my_timecard_absence: {
    ...employeeAction("request_absence", z.strictObject({ fromDay: z.iso.date(), throughDay: z.iso.date(), absenceType: z.enum(["vacation", "sick", "personal", "unpaid"]), comment: z.string().trim().max(2000).default("") })),
    description: "Request vacation, sick, personal, or unpaid absence for your own account.",
  },
  cancel_my_timecard_absence: {
    ...employeeAction("cancel_absence"),
    description: "Cancel one of your own pending or approved absence requests.",
  },
  review_timecard_absence: {
    ...employeeAction("review_absence"), eligible: admin,
    description: "Record an administrator's approval or rejection of another employee's pending absence request.",
  },
  set_my_timecard_auto_travel: {
    ...employeeAction("set_auto_travel"),
    description: "Enable or disable automatic travel detection for your own Timecard.",
  },
  record_my_timecard_clock_action: {
    page: "time", write: true,
    description: "Start or end your meal break, or clock yourself out. Use only on the employee's explicit instruction. Reuse the request ID on retry. For clock-in or a location-based change, open Timecard.",
    args: z.strictObject({ action: z.enum(["meal_start", "meal_end", "clock_out"]), requestId: z.string().regex(/^[a-zA-Z0-9-]{8,100}$/), comment: z.string().max(2000).optional() }),
    async run(_context, args) {
      const { runEmployeeTimeAction } = await import("@/lib/employee-time/http");
      const { result } = await runEmployeeTimeAction({ ...args, operation: "clock" });
      return { state: result.state, event: result.event && { id: String(result.event.id), action: result.event.action, capturedAt: result.event.captured_at } };
    },
  },
  open_my_timecard_clock: {
    page: "time",
    description: "Open the employee's Timecard for location-verified clock-in or travel changes.",
    args: z.strictObject({}),
    async run() { return { timecardUrl }; },
  },
  list_timecard_payouts: {
    page: "time", eligible: ({ acl }) => canPayOut(acl),
    description: "List a selected employee's completed shifts, masked bank identifier, and ACH payout status.",
    args: payoutRangeSchema.strict(),
    async run(_context, args) {
      const { runTimecardPayout } = await import("@/lib/time/payout-http");
      return runTimecardPayout(args);
    },
  },
  list_timecard_payout_people: {
    page: "time", eligible: ({ acl }) => canPayOut(acl),
    description: "List active employees by name and ID for Timecard payout lookup.",
    args: z.strictObject({}),
    async run() {
      const { listActiveStaffUsers } = await import("@/lib/staff-users");
      const staff = await listActiveStaffUsers();
      return { employees: staff.map(({ id, name }) => ({ id: String(id), name })) };
    },
  },
  read_timecard_paypal_invoices: {
    page: "time",
    description: "Read eligible Timecard PayPal invoices. Authorized operators can open the existing PayPal checkout.",
    args: z.strictObject({ staffUserId: personId.optional() }),
    async run(_context, { staffUserId }) {
      const { getTimecardPaypal } = await import("@/lib/time/paypal-http");
      const url = new URL("https://usatii.com/api/dashboard/time/paypal/");
      if (staffUserId) url.searchParams.set("staffUserId", staffUserId);
      return resultFrom(await getTimecardPaypal(new Request(url)));
    },
  },
  read_my_payout_bank_status: {
    page: "time",
    description: "Read your masked bank setup status and get the secure Timecard link for bank linking.",
    args: z.strictObject({}),
    async run() {
      const { handlePayoutBank } = await import("@/lib/time/payout-bank-http");
      return { ...await resultFrom(await handlePayoutBank()), bankSetupUrl: timecardUrl };
    },
  },
};
