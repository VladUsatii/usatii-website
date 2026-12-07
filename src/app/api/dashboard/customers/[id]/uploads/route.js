import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { createEntry } from "@/lib/customers-store";
import { customerActor,customerError } from "@/lib/customers-route";
import { presignCustomerUpload,validateCustomerFileType,verifyCustomerUpload } from "@/lib/customer-r2";
import { getCustomerForActor } from "@/lib/government-project-access";
async function aclOriginalPOST(request,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const {id}=await params;if(!await getCustomerForActor(id,actor))return NextResponse.json({error:"Not found"},{status:404});const body=await request.json();if(body.action==="presign")return NextResponse.json({ok:true,...await presignCustomerUpload({customerId:id,fileName:body.fileName,contentType:body.contentType,sizeBytes:Number(body.sizeBytes)})});if(body.action!=="complete")return NextResponse.json({error:"Invalid action"},{status:400});validateCustomerFileType({fileName:body.fileName,contentType:body.contentType,kind:body.kind});await verifyCustomerUpload({pathname:body.pathname,contentType:body.contentType,sizeBytes:body.sizeBytes,customerId:id});const entry=await createEntry(id,{type:"file",name:body.fileName,title:body.fileName,kind:body.kind,mimeType:body.contentType,sizeBytes:body.sizeBytes,storageKey:body.pathname,folderId:body.folderId,metadata:{storage:"cloudflare_r2",...(body.metadata&&typeof body.metadata==="object"?body.metadata:{})}},actor.id);return NextResponse.json({ok:true,entry},{status:201});}catch(e){return customerError(e)}}

export const POST = withPageAcl("/api/dashboard/customers/[id]/uploads", "POST", aclOriginalPOST);
