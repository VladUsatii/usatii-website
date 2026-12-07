import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getMarketingRouteContext } from "@/lib/marketing-route";
import { updateAppLeadStatus } from "@/lib/app-leads-store";
async function aclOriginalPATCH(request,{params}){const { actor, response } = await getMarketingRouteContext({ write: true });if(response)return response;try{const lead=await updateAppLeadStatus(String((await params).id),String((await request.json()).status||""));return lead?NextResponse.json({ok:true,lead}):NextResponse.json({error:"Lead not found."},{status:404});}catch(error){return NextResponse.json({error:error.message},{status:error.code==="VALIDATION"?400:500});}}

export const PATCH = withPageAcl("/api/dashboard/app-leads/[id]", "PATCH", aclOriginalPATCH);
