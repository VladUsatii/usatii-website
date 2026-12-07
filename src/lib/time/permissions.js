import "server-only";
import { getDashboardAcl } from "@/lib/dashboard-acl-store";

export async function requirePayrollAccess(userId) {
  const acl = await getDashboardAcl(userId);
  if (!acl.pages.payroll?.write) throw Object.assign(new Error("Payroll access required."), { status: 403, code: "TIME_FORBIDDEN" });
  return acl.user;
}
