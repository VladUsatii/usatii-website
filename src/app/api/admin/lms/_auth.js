import { getStaffDashboardCapabilities } from "@/lib/staff-users";

export function isActiveAdminSession(session) {
  return session?.user?.role === "admin" && session?.user?.status === "active";
}

export function isActiveStaffSession(session) {
  const role = String(session?.user?.role || "").toLowerCase();
  const status = String(session?.user?.status || "").toLowerCase();
  return (role === "admin" || role === "employee") && status === "active";
}

export async function canAuthorLmsCourses(session, { readOnly = false } = {}) {
  if (!isActiveStaffSession(session)) return false;
  const capabilities = await getStaffDashboardCapabilities(session.user);
  if (capabilities.pages) return Boolean(capabilities.pages["course-builder"]?.[readOnly ? "view" : "write"]);
  return isActiveAdminSession(session) || Boolean(capabilities?.canWriteLmsCourses);
}
