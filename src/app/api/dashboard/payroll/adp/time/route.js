import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { adpManagedTimeGet } from "@/lib/adp/http";
export const runtime = "nodejs";
export const GET = withPageAcl("/api/dashboard/payroll/adp/time", "GET", request => adpManagedTimeGet(request));
