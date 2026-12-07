import { calendarActor as customerActor } from "@/lib/calendar-actor";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerError } from "@/lib/customers-route";
import { getCalendarAppointment, setCalendarRsvp } from "@/lib/customers-store";
import { syncAppointmentToGoogle } from "@/lib/google-calendar-sync";

async function aclOriginalPATCH(request,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const {id}=await params,appointment=await getCalendarAppointment(id);if(!appointment)return NextResponse.json({error:"Not found"},{status:404});const participants=new Set((appointment.metadata?.participantIds||[]).map(String));if(!participants.has(String(actor.id)))return NextResponse.json({error:"Only participants can RSVP."},{status:403});const {status}=await request.json();const rsvp=await setCalendarRsvp(id,actor.id,status);await syncAppointmentToGoogle(appointment);return NextResponse.json({ok:true,rsvp});}catch(error){return customerError(error)}}

export const PATCH = withPageAcl("/api/dashboard/calendar/[id]/rsvp", "PATCH", aclOriginalPATCH);
