import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { assertLibraryFileEditable, deleteLibraryFile, getLibraryFile } from "@/lib/library-store";
import { customerDownloadURL, deleteCustomerObject } from "@/lib/customer-r2";
import { customerActor, customerError } from "@/lib/customers-route";

async function aclOriginalGET(request,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const {id}=await params;const file=await getLibraryFile(id,{actor});if(!file)return NextResponse.json({error:"Not found"},{status:404});return NextResponse.redirect(await customerDownloadURL(file.storageKey,{download:new URL(request.url).searchParams.get("download")==="1",fileName:file.name}));}catch(error){return customerError(error);}}
async function aclOriginalDELETE(_request,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const {id}=await params;const existing=await getLibraryFile(id,{actor});if(!existing)return NextResponse.json({error:"Not found"},{status:404});if(existing.profilePhoto)assertLibraryFileEditable(existing);await deleteCustomerObject(existing.storageKey,{excludeLibraryId:id});const file=await deleteLibraryFile(id,{actor});return NextResponse.json({ok:true,file: file||existing});}catch(error){return customerError(error);}}

export const GET = withPageAcl("/api/dashboard/library/files/[id]", "GET", aclOriginalGET);

export const DELETE = withPageAcl("/api/dashboard/library/files/[id]", "DELETE", aclOriginalDELETE);
