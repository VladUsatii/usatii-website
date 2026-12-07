import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getMarketingRouteContext } from "@/lib/marketing-route";
import { listAppLeads } from "@/lib/app-leads-store";
async function aclOriginalGET(request){const { actor, response } = await getMarketingRouteContext({ write: false });if(response)return response;const params=new URL(request.url).searchParams;return NextResponse.json({ok:true,items:await listAppLeads({status:params.get("status")||"",limit:params.get("limit")})});}

export const GET = withPageAcl("/api/dashboard/app-leads", "GET", aclOriginalGET);
