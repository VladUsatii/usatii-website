import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { accountingClaims } from "@/lib/reimbursements/http";
export const GET = withPageAcl(
  "/api/dashboard/accounting/reimbursements",
  "GET",
  accountingClaims,
);
export const PATCH = withPageAcl(
  "/api/dashboard/accounting/reimbursements",
  "PATCH",
  accountingClaims,
);
export const DELETE = withPageAcl(
  "/api/dashboard/accounting/reimbursements",
  "DELETE",
  accountingClaims,
);
