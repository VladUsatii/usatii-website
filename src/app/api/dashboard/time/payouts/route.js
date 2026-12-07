import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { timeMobileResponse } from "@/lib/time/mobile-response";
import { handleTimecardPayout } from "@/lib/time/payout-http";

const path = "/api/dashboard/time/payouts";
const mobilePath = "/api/mobile/v1/time/payouts";
function payoutHandler(method, write) {
  const web = withPageAcl(path, method, request => handleTimecardPayout(request, write));
  const mobile = withPageAcl(mobilePath, method, request => timeMobileResponse(request, handleTimecardPayout(request, write)));
  return request => new URL(request.url).pathname.replace(/\/$/, "") === mobilePath ? mobile(request) : web(request);
}
export const GET = payoutHandler("GET", false);
export const POST = payoutHandler("POST", true);
