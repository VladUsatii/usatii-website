import { withPageAcl } from "@/lib/dashboard-acl-guard";
import {NextResponse} from "next/server";
import {withApiMetrics} from "@/lib/api-metrics";
import {getAiRouteContext} from "@/lib/ai/routeContext";
import {listAiConversationAuditEvents} from "@/lib/ai/store";

async function getHandler(request,context){
  const {session}=await getAiRouteContext(request);if(!session)return NextResponse.json({error:"Unauthorized."},{status:401});
  const params=await context?.params,auditEvents=await listAiConversationAuditEvents({user:session.user,conversationId:String(params?.conversationId||""),limit:200});
  return auditEvents?NextResponse.json({ok:true,auditEvents}):NextResponse.json({error:"Not found."},{status:404});
}
const aclOriginalGET=withApiMetrics("ai_conversation_audit_get",getHandler);

export const GET = withPageAcl("/api/ai/conversations/[conversationId]/audit", "GET", aclOriginalGET);
