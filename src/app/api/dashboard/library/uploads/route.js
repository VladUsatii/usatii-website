import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { createLibraryFile } from "@/lib/library-store";
import { presignLibraryUpload, verifyLibraryUpload } from "@/lib/customer-r2";
import { customerActor, customerError } from "@/lib/customers-route";

async function aclOriginalPOST(request){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const body=await request.json();if(body.action==="presign")return NextResponse.json({ok:true,...await presignLibraryUpload({fileName:body.fileName,contentType:body.contentType,sizeBytes:Number(body.sizeBytes)})});if(body.action!=="complete")return NextResponse.json({error:"Invalid action"},{status:400});await verifyLibraryUpload({pathname:body.pathname,contentType:body.contentType,sizeBytes:body.sizeBytes});const file=await createLibraryFile({folderId:body.folderId||null,name:body.fileName,mimeType:body.contentType,sizeBytes:body.sizeBytes,storageKey:body.pathname,actorUserId:actor.id,actor});return NextResponse.json({ok:true,file},{status:201});}catch(error){return customerError(error);}}

export const POST = withPageAcl("/api/dashboard/library/uploads", "POST", aclOriginalPOST);
