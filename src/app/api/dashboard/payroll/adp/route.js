import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { adpManagementGet, adpManagementPost } from "@/lib/adp/http";
export const runtime = "nodejs";
export const maxDuration = 300;
export const GET = withPageAcl("/api/dashboard/payroll/adp", "GET", () => adpManagementGet());
export const POST = withPageAcl("/api/dashboard/payroll/adp", "POST", request => adpManagementPost(request));
