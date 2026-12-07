import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { blockCommunicationNumber, listCommunicationBlocklist, unblockCommunicationNumber } from "@/lib/communications/store";

async function authorize({write=false}={}) {
  const session=await getActiveStaffSession();
  if(!session)return {response:NextResponse.json({error:"Unauthorized."},{status:401})};
  const permissions=getCommunicationsPermissions({user:session.user,capabilities:await getStaffDashboardCapabilities(session.user)});
  if(write?!permissions.canWrite:!permissions.canRead)return {response:NextResponse.json({error:"Forbidden."},{status:403})};
  return {session};
}

async function getHandler() {
  const auth=await authorize();
  if(auth.response)return auth.response;
  return NextResponse.json({ok:true,items:await listCommunicationBlocklist()});
}

async function postHandler(request) {
  const auth=await authorize({write:true});
  if(auth.response)return auth.response;
  const parsed=z.object({contactId:z.string().regex(/^\d+$/).optional(),phoneNumber:z.string().trim().max(60).optional(),reason:z.string().trim().max(500).optional()}).safeParse(await request.json().catch(()=>null));
  if(!parsed.success)return NextResponse.json({error:"A valid contact or phone number is required."},{status:400});
  try{const id=await blockCommunicationNumber({...parsed.data,actorUserId:auth.session.user.id});return NextResponse.json({ok:true,id,items:await listCommunicationBlocklist()});}
  catch(error){return NextResponse.json({error:String(error?.message||"Unable to block number.")},{status:400});}
}

async function deleteHandler(request) {
  const auth=await authorize({write:true});
  if(auth.response)return auth.response;
  const parsed=z.object({blockId:z.string().regex(/^\d+$/)}).safeParse(await request.json().catch(()=>null));
  if(!parsed.success)return NextResponse.json({error:"A valid block-list row is required."},{status:400});
  const item=await unblockCommunicationNumber({blockId:parsed.data.blockId,actorUserId:auth.session.user.id});
  if(!item)return NextResponse.json({error:"Blocked number not found."},{status:404});
  return NextResponse.json({ok:true,item,items:await listCommunicationBlocklist()});
}

const aclOriginalGET=withApiMetrics("dashboard_communications_blocklist_get",getHandler);
const aclOriginalPOST=withApiMetrics("dashboard_communications_blocklist_post",postHandler);
const aclOriginalDELETE=withApiMetrics("dashboard_communications_blocklist_delete",deleteHandler);

export const GET = withPageAcl("/api/dashboard/communications/blocklist", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/blocklist", "POST", aclOriginalPOST);

export const DELETE = withPageAcl("/api/dashboard/communications/blocklist", "DELETE", aclOriginalDELETE);
