import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { createCommunicationReportSchedule, deleteCommunicationReportSchedule, listCommunicationReportSchedules } from "@/lib/communications/store";
const schema = z.discriminatedUnion("action", [z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(140), cadence: z.enum(["daily","weekly","monthly"]), recipients: z.array(z.string().email()).min(1).max(20), filters: z.record(z.string(), z.unknown()).optional() }), z.object({ action: z.literal("delete"), id: z.string().regex(/^\d+$/) })]);
async function auth() { const session=await getActiveStaffSession(); if(!session)return {response:NextResponse.json({error:"Unauthorized."},{status:401})}; const permissions=getCommunicationsPermissions({user:session.user,capabilities:await getStaffDashboardCapabilities(session.user)}); if(!permissions.canManageInboxSettings)return {response:NextResponse.json({error:"Only admins can schedule reports."},{status:403})}; return {session}; }
async function aclOriginalGET(){const result=await auth();if(result.response)return result.response;return NextResponse.json({ok:true,schedules:await listCommunicationReportSchedules()});}
async function aclOriginalPOST(request){const result=await auth();if(result.response)return result.response;const parsed=schema.safeParse(await request.json().catch(()=>null));if(!parsed.success)return NextResponse.json({error:parsed.error.issues[0]?.message||"Invalid report request."},{status:400});if(parsed.data.action==="delete")await deleteCommunicationReportSchedule(parsed.data.id);else await createCommunicationReportSchedule({...parsed.data,actorUserId:result.session.user.id});return NextResponse.json({ok:true,schedules:await listCommunicationReportSchedules()});}

export const GET = withPageAcl("/api/dashboard/communications/analytics/reports", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/analytics/reports", "POST", aclOriginalPOST);
