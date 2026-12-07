import { calendarActor as customerActor } from "@/lib/calendar-actor";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerError } from "@/lib/customers-route";
import { getCalendarAppointment, getCalendarPrivateNote, saveCalendarPrivateNote } from "@/lib/customers-store";

async function allowed(id,actor){const appointment=await getCalendarAppointment(id);if(!appointment)return false;const metadata=appointment.metadata||{};return [metadata.decisionMakerIds,metadata.ownerIds,metadata.participantIds].some((values)=>(values||[]).map(String).includes(String(actor.id)))||appointment.createdByUserId===String(actor.id)}
async function aclOriginalGET(_request,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});const {id}=await params;if(!await allowed(id,actor))return NextResponse.json({error:"Not found"},{status:404});return NextResponse.json({ok:true,note:await getCalendarPrivateNote(id,actor.id)});}
async function aclOriginalPUT(request,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const {id}=await params;if(!await allowed(id,actor))return NextResponse.json({error:"Not found"},{status:404});const payload=await request.json();return NextResponse.json({ok:true,note:await saveCalendarPrivateNote(id,actor.id,payload.note)});}catch(error){return customerError(error)}}

export const GET = withPageAcl("/api/dashboard/calendar/[id]/private-note", "GET", aclOriginalGET);

export const PUT = withPageAcl("/api/dashboard/calendar/[id]/private-note", "PUT", aclOriginalPUT);
