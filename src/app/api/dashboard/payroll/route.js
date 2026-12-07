import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { payrollHttp } from "@/lib/time/payroll-http";
export const GET = withPageAcl("/api/dashboard/payroll", "GET", request => payrollHttp(request));
export const POST = withPageAcl("/api/dashboard/payroll", "POST", request => payrollHttp(request, { write: true }));
