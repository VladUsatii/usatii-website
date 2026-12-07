import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getActiveStaffSession } from "@/lib/staff-session";
import { NextResponse } from "next/server";
import { createGoogleCalendarAuthorization, googleConnectionForUser } from "@/lib/google-calendar-sync";

async function aclOriginalGET(){const session=await getActiveStaffSession();if(!session?.user?.id)return NextResponse.json({error:"Unauthorized"},{status:401});return NextResponse.json({ok:true,connection:await googleConnectionForUser(session.user.id)});}
async function aclOriginalPOST(){const session=await getActiveStaffSession();if(!session?.user?.id)return NextResponse.json({error:"Unauthorized"},{status:401});try{return NextResponse.json({ok:true,url:await createGoogleCalendarAuthorization({userId:session.user.id,email:session.user.email})});}catch(error){return NextResponse.json({error:String(error.message||error)},{status:error.status===403?403:error.code==="VALIDATION"?400:500})}}

export const GET = withPageAcl("/api/google-calendar/connect", "GET", aclOriginalGET);
export const POST = withPageAcl("/api/google-calendar/connect", "POST", aclOriginalPOST);
