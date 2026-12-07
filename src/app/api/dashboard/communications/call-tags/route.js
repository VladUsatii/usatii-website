import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { createCallTagDefinition, listCallTagDefinitions, updateCallTagDefinition } from "@/lib/communications/store";
const createSchema=z.object({name:z.string().trim().min(1).max(80),color:z.string().trim().max(30).optional(),description:z.string().trim().max(300).optional(),detectionPrompt:z.string().trim().max(500).optional()});
const updateSchema=z.object({id:z.string().regex(/^\d+$/),name:z.string().trim().min(1).max(80).optional(),description:z.string().trim().max(300).optional(),detectionPrompt:z.string().trim().max(500).optional(),isActive:z.boolean().optional()});
async function auth(manage=false){const session=await getActiveStaffSession();if(!session)return{response:NextResponse.json({error:"Unauthorized."},{status:401})};const permissions=getCommunicationsPermissions({user:session.user,capabilities:await getStaffDashboardCapabilities(session.user)});if(!(manage?permissions.canManageInboxSettings:permissions.canRead))return{response:NextResponse.json({error:"Forbidden."},{status:403})};return{session};}
async function aclOriginalGET(){const result=await auth();if(result.response)return result.response;return NextResponse.json({ok:true,tags:await listCallTagDefinitions()});}
async function aclOriginalPOST(request){const result=await auth(true);if(result.response)return result.response;const parsed=createSchema.safeParse(await request.json().catch(()=>null));if(!parsed.success)return NextResponse.json({error:parsed.error.issues[0]?.message||"Invalid tag."},{status:400});return NextResponse.json({ok:true,tags:await createCallTagDefinition({...parsed.data,actorUserId:result.session.user.id})},{status:201});}
async function aclOriginalPATCH(request){const result=await auth(true);if(result.response)return result.response;const parsed=updateSchema.safeParse(await request.json().catch(()=>null));if(!parsed.success)return NextResponse.json({error:parsed.error.issues[0]?.message||"Invalid tag."},{status:400});await updateCallTagDefinition(parsed.data);return NextResponse.json({ok:true,tags:await listCallTagDefinitions()});}

export const GET = withPageAcl("/api/dashboard/communications/call-tags", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/call-tags", "POST", aclOriginalPOST);

export const PATCH = withPageAcl("/api/dashboard/communications/call-tags", "PATCH", aclOriginalPATCH);
