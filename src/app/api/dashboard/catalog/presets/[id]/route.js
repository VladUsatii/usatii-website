import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerActor,customerError } from "@/lib/customers-route";
import { canManageEstimatorCatalog,deleteEstimatorPreset,updateEstimatorPreset } from "@/lib/estimator-store";

async function manager(){const actor=await customerActor();if(!actor)return {response:NextResponse.json({error:"Unauthorized"},{status:401})};if(!await canManageEstimatorCatalog(actor))return {response:NextResponse.json({error:"Catalog preset management requires administrator access."},{status:403})};return {actor};}
async function aclOriginalPATCH(request,{params}){const access=await manager();if(access.response)return access.response;try{const {id}=await params,item=await updateEstimatorPreset(id,await request.json(),access.actor.id);return item?NextResponse.json({ok:true,item}):NextResponse.json({error:"Preset not found."},{status:404});}catch(error){return customerError(error);}}
async function aclOriginalDELETE(_request,{params}){const access=await manager();if(access.response)return access.response;try{const {id}=await params,item=await deleteEstimatorPreset(id);return item?NextResponse.json({ok:true,item}):NextResponse.json({error:"Preset not found."},{status:404});}catch(error){return customerError(error);}}

export const PATCH = withPageAcl("/api/dashboard/catalog/presets/[id]", "PATCH", aclOriginalPATCH);

export const DELETE = withPageAcl("/api/dashboard/catalog/presets/[id]", "DELETE", aclOriginalDELETE);
