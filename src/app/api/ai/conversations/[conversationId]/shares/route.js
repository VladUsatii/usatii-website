import { withPageAcl } from "@/lib/dashboard-acl-guard";
import {NextResponse} from "next/server";
import {withApiMetrics} from "@/lib/api-metrics";
import {getAiRouteContext} from "@/lib/ai/routeContext";
import {listAiConversationAuditEvents,listAiConversationShares,upsertAiConversationShare,updateAiConversationShareDelivery} from "@/lib/ai/store";
import {buildAiConversationInviteEmail,sendEmailViaResend} from "@/lib/resend-email";

async function id(context){const params=await context?.params;return String(params?.conversationId||"").trim();}

async function getHandler(request,context){
  const {session}=await getAiRouteContext(request);if(!session)return NextResponse.json({error:"Unauthorized."},{status:401});
  const conversationId=await id(context),shares=await listAiConversationShares({user:session.user,conversationId});
  if(!shares)return NextResponse.json({error:"Only the chat owner can manage sharing."},{status:403});
  const auditEvents=await listAiConversationAuditEvents({user:session.user,conversationId,limit:100});
  return NextResponse.json({ok:true,shares,auditEvents});
}

async function postHandler(request,context){
  const {session}=await getAiRouteContext(request);if(!session)return NextResponse.json({error:"Unauthorized."},{status:401});
  const conversationId=await id(context),payload=await request.json().catch(()=>({}));
  try{
    const share=await upsertAiConversationShare({user:session.user,conversationId,email:payload.email,permission:payload.permission});
    if(!share)return NextResponse.json({error:"Only the chat owner can manage sharing."},{status:403});
    const origin=String(process.env.NEXT_PUBLIC_SITE_URL||new URL(request.url).origin).replace(/\/$/,"");
    const permissionLabel={read:"view",read_write:"view and contribute to"}[share.permission];
    const email=buildAiConversationInviteEmail({inviterName:session.user.name||session.user.email,conversationTitle:String(payload.conversationTitle||"USATII AI chat"),permissionLabel,chatUrl:`${origin}/dashboard?tab=ai&aiConversationId=${encodeURIComponent(conversationId)}`});
    const delivery=await sendEmailViaResend({to:share.email,...email});
    const persisted=await updateAiConversationShareDelivery({shareId:share.id,deliveryId:delivery.ok?delivery.id:null,error:delivery.ok?null:delivery.error});
    return NextResponse.json({ok:true,share:persisted,emailSent:delivery.ok,emailError:delivery.ok?null:delivery.error});
  }catch(error){return NextResponse.json({error:String(error?.message||"Unable to share chat.")},{status:error?.status||(error?.code==="VALIDATION"?400:500)});}
}

const aclOriginalGET=withApiMetrics("ai_conversation_shares_get",getHandler);
const aclOriginalPOST=withApiMetrics("ai_conversation_shares_post",postHandler);

export const GET = withPageAcl("/api/ai/conversations/[conversationId]/shares", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/ai/conversations/[conversationId]/shares", "POST", aclOriginalPOST);
