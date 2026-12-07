import { withPageAcl } from "@/lib/dashboard-acl-guard";
import {NextResponse} from "next/server";
import {withApiMetrics} from "@/lib/api-metrics";
import {getAiRouteContext} from "@/lib/ai/routeContext";
import {revokeAiConversationShare} from "@/lib/ai/store";

async function deleteHandler(request,context){
  const {session}=await getAiRouteContext(request);if(!session)return NextResponse.json({error:"Unauthorized."},{status:401});
  const params=await context?.params;
  const share=await revokeAiConversationShare({user:session.user,conversationId:String(params?.conversationId||""),shareId:String(params?.shareId||"")});
  return share?NextResponse.json({ok:true,share}):NextResponse.json({error:"Share not found or forbidden."},{status:404});
}
const aclOriginalDELETE=withApiMetrics("ai_conversation_share_delete",deleteHandler);

export const DELETE = withPageAcl("/api/ai/conversations/[conversationId]/shares/[shareId]", "DELETE", aclOriginalDELETE);
