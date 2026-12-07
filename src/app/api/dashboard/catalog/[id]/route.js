import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerActor,customerError } from "@/lib/customers-route";
import { canManageEstimatorCatalog,deleteCatalogProduct,getCatalogProduct,updateCatalogProduct } from "@/lib/estimator-store";

async function manager(){const actor=await customerActor();if(!actor)return {response:NextResponse.json({error:"Unauthorized"},{status:401})};if(!await canManageEstimatorCatalog(actor))return {response:NextResponse.json({error:"Catalog management requires administrator access."},{status:403})};return {actor};}
async function aclOriginalGET(_request,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const {id}=await params;const item=await getCatalogProduct(id);return item?NextResponse.json({ok:true,item}):NextResponse.json({error:"Product not found."},{status:404});}catch(error){return customerError(error);}}
async function aclOriginalPATCH(request,{params}){const access=await manager();if(access.response)return access.response;try{const {id}=await params,body=await request.json();delete body.metadata;const item=await updateCatalogProduct(id,body,access.actor.id);return item?NextResponse.json({ok:true,item}):NextResponse.json({error:"Product not found."},{status:404});}catch(error){return customerError(error);}}
async function aclOriginalDELETE(_request,{params}){const access=await manager();if(access.response)return access.response;try{const {id}=await params;const item=await deleteCatalogProduct(id);return item?NextResponse.json({ok:true,item}):NextResponse.json({error:"Product not found."},{status:404});}catch(error){return customerError(error);}}

export const GET = withPageAcl("/api/dashboard/catalog/[id]", "GET", aclOriginalGET);

export const PATCH = withPageAcl("/api/dashboard/catalog/[id]", "PATCH", aclOriginalPATCH);

export const DELETE = withPageAcl("/api/dashboard/catalog/[id]", "DELETE", aclOriginalDELETE);
