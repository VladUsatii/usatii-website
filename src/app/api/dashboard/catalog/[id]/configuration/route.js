import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerActor,customerError } from "@/lib/customers-route";
import { canManageEstimatorCatalog,updateCatalogProductConfiguration } from "@/lib/estimator-store";

async function aclOriginalPUT(request,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});if(!await canManageEstimatorCatalog(actor))return NextResponse.json({error:"Catalog management requires administrator access."},{status:403});try{const {id}=await params,{metadata}=await request.json(),item=await updateCatalogProductConfiguration(id,metadata,actor.id);return item?NextResponse.json({ok:true,item}):NextResponse.json({error:"Product not found."},{status:404});}catch(error){return customerError(error);}}

export const PUT = withPageAcl("/api/dashboard/catalog/[id]/configuration", "PUT", aclOriginalPUT);
