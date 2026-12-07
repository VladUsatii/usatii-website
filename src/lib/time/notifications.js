import "server-only";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { hasFullStaffAccess } from "@/lib/staff-full-access";
import { getDashboardAcl } from "@/lib/dashboard-acl-store";
import { notifyActiveStaff } from "@/lib/staff-notifications";

// Clock alerts go only to active admins/PMs who can read the relevant page.
// Event IDs deduplicate notifications across retries; location is never pushed.
export async function notifyClockEvent({ kind, personId, name, eventId, action, timeType = "regular", customerId = null }) {
  if (!["clock_in", "clock_out"].includes(action)) return;
  const staff = (await listActiveStaffUsers()).filter(user => user.status === "active" && (hasFullStaffAccess(user) || (user.role === "employee" && /^project management$/i.test(String(user.department || "").trim()))));
  const recipients = await Promise.allSettled(staff.map(async (user) => {
    const acl = await getDashboardAcl(user.id);
    return acl.pages[kind === "installer" ? "installers" : "time"]?.view ? String(user.id) : null;
  }));
  return notifyActiveStaff({
    userIds: recipients.filter(result => result.status === "fulfilled" && result.value).map(result => result.value), excludeUserId: kind === "employee" ? personId : null,
    eventType: `${kind}_${action}`, summary: `${name} clocked ${action === "clock_in" ? "in" : "out"} (${timeType === "travel" ? "travel" : "regular"} time).`,
    fieldDiff: { eventId: String(eventId), personId: String(personId), kind, action, timeType, customerId, targetTab: kind === "installer" ? "installerScheduling" : "time" },
    dedupeKey: `clock:${kind}:${eventId}`,
  });
}
