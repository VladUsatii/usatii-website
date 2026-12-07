import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerActor,customerError } from "@/lib/customers-route";
import { canManageEstimatorCatalog,createEstimatorPreset,getEstimateSettings,listEstimatorPresets } from "@/lib/estimator-store";

async function aclOriginalGET(request){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const canManage=await canManageEstimatorCatalog(actor),includeInactive=canManage&&new URL(request.url).searchParams.get("inactive")==="1";return NextResponse.json({ok:true,items:await listEstimatorPresets({includeInactive}),settings:await getEstimateSettings(),canManage});}catch(error){return customerError(error);}}
async function aclOriginalPOST(request){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});if(!await canManageEstimatorCatalog(actor))return NextResponse.json({error:"Catalog preset management requires administrator access."},{status:403});try{return NextResponse.json({ok:true,item:await createEstimatorPreset(await request.json(),actor.id)},{status:201});}catch(error){return customerError(error);}}

export const GET = withPageAcl("/api/dashboard/catalog/presets", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/catalog/presets", "POST", aclOriginalPOST);
