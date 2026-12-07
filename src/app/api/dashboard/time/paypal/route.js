import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getTimecardPaypal, postTimecardPaypal } from "@/lib/time/paypal-http";

export const GET = withPageAcl("/api/dashboard/time/paypal", "GET", request => getTimecardPaypal(request));
export const POST = withPageAcl("/api/dashboard/time/paypal", "POST", postTimecardPaypal);
