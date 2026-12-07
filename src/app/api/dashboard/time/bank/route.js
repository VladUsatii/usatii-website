import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { handlePayoutBank } from "@/lib/time/payout-bank-http";

const path = "/api/dashboard/time/bank";
export const GET = withPageAcl(path, "GET", request => handlePayoutBank(request));
export const POST = withPageAcl(path, "POST", request => handlePayoutBank(request, { write: true }));
