import { resolveEstimateDiscounts } from "@/lib/estimate-discounts";
import { getEstimateSettings } from "@/lib/estimator-store";
import { applySavedEstimateSalesTax } from "@/lib/estimate-sales-tax";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { deleteEntry,updateEntry } from "@/lib/customers-store";
import { cancelAppointmentAndNotify,cancelAppointmentDeliveries,scheduleAppointmentDeliveries } from "@/lib/customer-appointment-delivery";
import { customerActor,customerError } from "@/lib/customers-route";
import { canAccessPrivateLibrary,isPrivateLibraryEntry } from "@/lib/library-store";
import { deleteCustomerObject } from "@/lib/customer-r2";
import { syncAppointmentToGoogle } from "@/lib/google-calendar-sync";
import { canDecideCalendarAppointment } from "@/lib/calendar-policy";
import { getCustomerForActor } from "@/lib/government-project-access";
function forbiddenPrivate(entry,actor){return isPrivateLibraryEntry(entry)&&!canAccessPrivateLibrary(actor)}
async function aclOriginalDELETE(_r,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const {id,entryId}=await params;const customer=await getCustomerForActor(id,actor);const existing=customer?.entries?.find((entry)=>entry.id===String(entryId));if(existing?.kind==="agreement" || existing?.metadata?.agreementSubmission || existing?.kind==="coc")return NextResponse.json({error:existing?.kind==="coc"?"Certificates are immutable. Use Completion & COC to issue a new revision.":"Use the Proposal and Agreement workflow to prepare a new Agreement. Signed packs are retained unchanged."},{status:409});if(forbiddenPrivate(existing,actor))return NextResponse.json({error:"Not found"},{status:404});const isJobNote=existing?.type==="note"&&!existing.metadata?.estimate&&!existing.metadata?.presentation;if(isJobNote&&String(existing.createdByUserId||"")!==String(actor.id))return NextResponse.json({error:"You can only delete notes you created."},{status:403});if(existing?.type==="appointment"&&!canDecideCalendarAppointment(actor,existing))return NextResponse.json({error:"Submit a change request for this event."},{status:403});if(existing?.type==="appointment"){await cancelAppointmentAndNotify({entry:existing,customer});await syncAppointmentToGoogle(existing,{deleted:true});}const deleted=await deleteEntry(id,entryId,actor.id);if(deleted?.type==="file"&&deleted.metadata?.source!=="library"){const keys=new Set([deleted.storageKey,...(deleted.metadata?.pdfVersions||[]).map(version=>version.storageKey)].filter(Boolean));await Promise.allSettled([...keys].map(key=>deleteCustomerObject(key)))}if(deleted)return deleted?NextResponse.json({ok:true}):NextResponse.json({error:"Not found"},{status:404});}catch(e){return customerError(e)}}
async function aclOriginalPATCH(request,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const {id,entryId}=await params;const customer=await getCustomerForActor(id,actor);const existing=customer?.entries?.find((item)=>item.id===String(entryId));if(existing?.kind==="agreement" || existing?.metadata?.agreementSubmission || existing?.kind==="coc")return NextResponse.json({error:existing?.kind==="coc"?"Certificates are immutable. Use Completion & COC to issue a new revision.":"Use the Proposal and Agreement workflow to prepare a new Agreement. Signed packs are retained unchanged."},{status:409});if(forbiddenPrivate(existing,actor))return NextResponse.json({error:"Not found"},{status:404});if(existing?.type==="appointment"&&!canDecideCalendarAppointment(actor,existing))return NextResponse.json({error:"Submit a change request for this event."},{status:403});const payload=await request.json();
    if(Object.hasOwn(payload,'handoffMarkdown')){
      if(existing?.type!=='file'||existing.kind!=='job_document'||!existing.metadata?.salesRecordingId)return NextResponse.json({error:'Handoff not found.'},{status:404});
      if(typeof payload.handoffMarkdown!=='string'||payload.handoffMarkdown.length>50000)return NextResponse.json({error:'Invalid handoff content.'},{status:400});
      const entry=await updateEntry(id,entryId,{metadata:{...existing.metadata,handoffMarkdown:payload.handoffMarkdown}},actor.id);
      return NextResponse.json({ok:true,entry});
    }
    if(existing?.type==="appointment"&&["department","company"].includes(payload.metadata?.visibility)&&actor.role!=="admin")return NextResponse.json({error:"Only admins can change department or company events."},{status:403});if (existing?.metadata?.estimate && payload.metadata) {
      const saved = existing.metadata;
      const metadata = { ...saved, ...payload.metadata };
      if (Array.isArray(payload.metadata.discountOptions)) {
        const settings = await getEstimateSettings();
        metadata.discountOptions = resolveEstimateDiscounts(metadata.discountOptions, settings, saved.discountOptions);
        metadata.maximumDiscountRate = saved.maximumDiscountRate ?? settings.maximumDiscountRate;
      }
      if (saved.salesTax || Array.isArray(metadata.discountOptions)) {
        payload.metadata = applySavedEstimateSalesTax(metadata, saved.salesTax);
      }
    }
    let entry=await updateEntry(id,entryId,payload,actor.id);if(entry?.type==="appointment"){if(existing?.type==="appointment")await cancelAppointmentDeliveries(existing.metadata);const delivery=await scheduleAppointmentDeliveries({entry,customer,update:true});entry=await updateEntry(id,entryId,{metadata:{...entry.metadata,...delivery}},actor.id);await syncAppointmentToGoogle(entry);}if(entry)return entry?NextResponse.json({ok:true,entry}):NextResponse.json({error:"Not found"},{status:404});}catch(e){return customerError(e)}}

export const DELETE = withPageAcl("/api/dashboard/customers/[id]/entries/[entryId]", "DELETE", aclOriginalDELETE);

export const PATCH = withPageAcl("/api/dashboard/customers/[id]/entries/[entryId]", "PATCH", aclOriginalPATCH);
