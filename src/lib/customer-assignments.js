import "server-only";
import { neon } from "@/lib/database";
import { timedSqlClient } from "@/lib/mobile/timing";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { notifyActiveStaff } from "@/lib/staff-notifications";
import { sendEmailViaResend } from "@/lib/resend-email";

let client;
let ready;

function sql() {
  if (client) return client;
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
  client = timedSqlClient(neon(url));
  return client;
}

function normalizeIds(value) {
  return [...new Set((Array.isArray(value) ? value : []).map(String).filter((id) => /^\d+$/.test(id)))].slice(0, 50);
}

export async function ensureCustomerAssignmentsSchema() {
  if (!ready) {
    ready = (async () => {
      const query = sql();
      await query`
        CREATE TABLE IF NOT EXISTS customer_staff_assignments (
          customer_id BIGINT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
          staff_user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
          assigned_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
          assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (customer_id, staff_user_id)
        )
      `;
      await query`CREATE INDEX IF NOT EXISTS customer_staff_assignments_staff_idx ON customer_staff_assignments(staff_user_id, assigned_at DESC)`;
    })();
  }
  try {
    await ready;
  } catch (error) {
    ready = null;
    throw error;
  }
}

export async function listCustomerAssigneeIds(customerId) {
  await ensureCustomerAssignmentsSchema();
  const rows = await sql()`SELECT staff_user_id FROM customer_staff_assignments WHERE customer_id=${customerId} ORDER BY assigned_at`;
  return rows.map((row) => String(row.staff_user_id));
}

export async function hydrateCustomerAssignments(customers) {
  const items = (Array.isArray(customers) ? customers : [customers]).filter(Boolean);
  if (!items.length) return Array.isArray(customers) ? [] : customers;
  await ensureCustomerAssignmentsSchema();
  const ids = items.map((item) => String(item.id)).filter((id) => /^\d+$/.test(id));
  const rows = await sql()`SELECT customer_id,staff_user_id FROM customer_staff_assignments WHERE customer_id=ANY(${ids}::bigint[]) ORDER BY assigned_at`;
  const byCustomer = new Map();
  for (const row of rows) {
    const customerId = String(row.customer_id);
    byCustomer.set(customerId, [...(byCustomer.get(customerId) || []), String(row.staff_user_id)]);
  }
  const hydrated = items.map((item) => ({ ...item, assignedUserIds: byCustomer.get(String(item.id)) || [] }));
  return Array.isArray(customers) ? hydrated : hydrated[0];
}

export async function replaceCustomerAssignments({ customer, assignedUserIds, actorUserId }) {
  await ensureCustomerAssignmentsSchema();
  const activeStaff = await listActiveStaffUsers();
  const activeById = new Map(activeStaff.map((user) => [String(user.id), user]));
  const assignedByUserId = activeById.has(String(actorUserId)) ? actorUserId : null;
  const requested = normalizeIds(assignedUserIds).filter((id) => activeById.has(id));
  const previous = await listCustomerAssigneeIds(customer.id);
  const candidates = requested.filter((id) => !previous.includes(id));
  const query = sql();
  const results = await query.transaction((txn) => [
    txn`DELETE FROM customer_staff_assignments WHERE customer_id=${customer.id} AND NOT (staff_user_id=ANY(${requested}::bigint[]))`,
    ...candidates.map((staffUserId) => txn`
      INSERT INTO customer_staff_assignments(customer_id,staff_user_id,assigned_by_user_id)
      VALUES(${customer.id},${staffUserId},${assignedByUserId})
      ON CONFLICT (customer_id,staff_user_id) DO NOTHING
      RETURNING staff_user_id
    `),
  ]);
  const added = results.slice(1).flat().map((row) => String(row.staff_user_id));
  if (added.length) await deliverCustomerAssignmentNotifications({ customer, users: added.map((id) => activeById.get(id)) });
  return { assignedUserIds: requested, addedUserIds: added };
}

export async function deliverCustomerAssignmentNotifications({ customer, users }) {
  const customerName = String(customer?.name || "a customer");
  const jobName = String(customer?.jobName || "a new job");
  const customerId = String(customer?.id || "");
  const summary = `You were assigned to ${customerName} — ${jobName}.`;
  await Promise.allSettled([
    notifyActiveStaff({
      eventType: "customer_assigned",
      summary,
      userIds: users.map((user) => user.id),
      fieldDiff: { customerId, customerName, jobName },
      dedupeKey: `customer-assigned:${customerId}:${users.map((user) => user.id).sort().join(",")}:${Date.now()}`,
      excludeUserId: null,
    }),
    ...users.filter((user) => user.email).map((user) => sendEmailViaResend({
      to: user.email,
      subject: `New customer assignment: ${jobName}`,
      text: [`Hi ${user.name || "there"},`, "", summary, "", "Open USATII to review the customer and next steps."].join("\n"),
      html: `<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.5;color:#111;max-width:560px;margin:0 auto;padding:24px"><h2 style="margin:0 0 12px">New customer assignment</h2><p>Hi ${escapeHtml(user.name || "there")},</p><p>You were assigned to <strong>${escapeHtml(customerName)}</strong> — ${escapeHtml(jobName)}.</p><p>Open USATII to review the customer and next steps.</p></div>`,
    })),
  ]);
}

function escapeHtml(value) {
  return String(value || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}
