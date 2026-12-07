import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { getAnalyticsSnapshot } from "@/lib/communications/store";
function csv(value){const text=String(value??"");return /[",\n]/.test(text)?`"${text.replaceAll('"','""')}"`:text;}
async function aclOriginalGET(request){const session=await getActiveStaffSession();if(!session)return new Response("Unauthorized",{status:401});const permissions=getCommunicationsPermissions({user:session.user,capabilities:await getStaffDashboardCapabilities(session.user)});if(!permissions.canRead)return new Response("Forbidden",{status:403});const p=request.nextUrl.searchParams;const snapshot=await getAnalyticsSnapshot({startAt:p.get("startAt"),endAt:p.get("endAt"),inboxId:p.get("inboxId"),userId:p.get("userId"),direction:p.get("direction"),tag:p.get("tag"),outcome:p.get("outcome"),team:p.get("team"),contactPropertyKey:p.get("contactPropertyKey"),contactPropertyValue:p.get("contactPropertyValue")});const lines=[["Date","Contact","Number","Staff","Direction","Status","Duration seconds","Callback","Tags","Outcome"],...snapshot.drilldown.map((row)=>[row.createdAt,row.contactName,row.inboxName,row.staffName,row.direction,row.status,row.durationSeconds,row.callbackStatus,row.tags.join(" | "),row.outcome])].map((row)=>row.map(csv).join(","));return new Response(lines.join("\n"),{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="calls-${new Date().toISOString().slice(0,10)}.csv"`}});}

export const GET = withPageAcl("/api/dashboard/communications/analytics/export", "GET", aclOriginalGET);
