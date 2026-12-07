import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { createClaim } from "@/lib/reimbursements/http";
export const POST = withPageAcl(
  "/api/dashboard/time/reimbursements",
  "POST",
  (request) => createClaim(request, "employee", false),
);
