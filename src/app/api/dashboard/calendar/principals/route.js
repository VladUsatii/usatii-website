import { calendarActor as customerActor } from "@/lib/calendar-actor";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { listCalendarPrincipals } from "@/lib/customers-store";

async function aclOriginalGET(){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});return NextResponse.json({ok:true,items:await listCalendarPrincipals()});}

export const GET = withPageAcl("/api/dashboard/calendar/principals", "GET", aclOriginalGET);
