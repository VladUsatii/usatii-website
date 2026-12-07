import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { adpOwnTimeGet } from "@/lib/adp/http";
export const runtime = "nodejs";
export const GET = withPageAcl("/api/dashboard/time/adp", "GET", request => adpOwnTimeGet(request));
