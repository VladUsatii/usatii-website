import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { createLibraryFolder, deleteLibraryFolder, listLibrary, listLibraryFolders, moveLibraryFile, renameLibraryFile, renameLibraryFolder } from "@/lib/library-store";
import { customerActor, customerError } from "@/lib/customers-route";

async function aclOriginalGET(request) {
  const actor = await customerActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    if (request?.url && new URL(request.url).searchParams.get("view") === "folders") {
      return NextResponse.json({ ok: true, folders: await listLibraryFolders({ actor }) });
    }
    return NextResponse.json({ ok: true, ...await listLibrary({ actor }) });
  } catch (error) {
    return customerError(error);
  }
}
async function aclOriginalPOST(request){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const body=await request.json();if(body.action==="createFolder")return NextResponse.json({ok:true,folder:await createLibraryFolder({name:body.name,parentId:body.parentId||null,actorUserId:actor.id,actor})},{status:201});if(body.action==="moveFile"){const file=await moveLibraryFile({fileId:body.fileId,folderId:body.folderId||null,actor});return file?NextResponse.json({ok:true,file}):NextResponse.json({error:"Not found"},{status:404});}if(body.action==="renameFile"){const file=await renameLibraryFile({fileId:body.fileId,name:body.name,actor});return file?NextResponse.json({ok:true,file}):NextResponse.json({error:"Not found"},{status:404});}if(body.action==="renameFolder"){const folder=await renameLibraryFolder({folderId:body.folderId,name:body.name,actor});return folder?NextResponse.json({ok:true,folder}):NextResponse.json({error:"System folders cannot be renamed."},{status:409});}if(body.action==="deleteFolder"){const folder=await deleteLibraryFolder(body.folderId,{actor});return folder?NextResponse.json({ok:true,folder}):NextResponse.json({error:"System folders cannot be deleted."},{status:409});}return NextResponse.json({error:"Invalid action"},{status:400});}catch(error){return customerError(error);}}

export const GET = withPageAcl("/api/dashboard/library", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/library", "POST", aclOriginalPOST);
