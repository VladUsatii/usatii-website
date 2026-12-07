import "server-only";
import { createStaffAccountChangeLog } from "@/lib/staff-account-security";
import { isMobilePushMuted } from "@/lib/mobile/push-preferences";
import { listActiveStaffUsers } from "@/lib/staff-users";

export async function notifyActiveStaff({ eventType, summary, fieldDiff = null, dedupeKey = null, excludeUserId = null, userIds = null, skipMobilePush = false } = {}) {
  const requested = Array.isArray(userIds) ? userIds.map(String) : null;
  const staff = requested || (await listActiveStaffUsers()).map((user) => String(user.id));
  const targets = [...new Set(staff)].filter((id) => /^\d+$/.test(id) && id !== String(excludeUserId || ""));
  const results = await Promise.allSettled(targets.map(async (targetUserId) => {
    // Library uploads are opt-in for the feed as well as push delivery.
    if (eventType === "library_file_added" && await isMobilePushMuted(
      { kind: "staff", id: targetUserId }, ["library", "library_updates"],
    )) return null;
    return createStaffAccountChangeLog({ targetUserId, eventType, summary, fieldDiff, dedupeKey, skipMobilePush });
  }));
  return results.filter((result) => result.status === "fulfilled" && result.value).map((result) => result.value);
}
