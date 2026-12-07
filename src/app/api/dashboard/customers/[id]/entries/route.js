import { resolveEstimateDiscounts } from "@/lib/estimate-discounts";
import { applySavedEstimateSalesTax } from "@/lib/estimate-sales-tax";
import { getEstimateSettings } from "@/lib/estimator-store";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { createEntry,updateEntry } from "@/lib/customers-store";
import { scheduleAppointmentDeliveries } from "@/lib/customer-appointment-delivery";
import { customerActor,customerError } from "@/lib/customers-route";
import { filterPrivateLibraryEntries } from "@/lib/library-store";
import { syncAppointmentToGoogle } from "@/lib/google-calendar-sync";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { redactCustomerCalendarEntries } from "@/lib/calendar-policy";
import { getCustomerForActor } from "@/lib/government-project-access";
async function aclOriginalGET(_r,{params}){const actor=await customerActor();if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});try{const {id}=await params,people=await listActiveStaffUsers(),viewer=people.find((person)=>String(person.id)===String(actor.id))||actor;const customer=redactCustomerCalendarEntries(filterPrivateLibraryEntries(await getCustomerForActor(id,actor),actor),viewer,people);return customer?NextResponse.json({ok:true,items:customer.entries,history:customer.history}):NextResponse.json({error:"Not found"},{status:404});}catch(e){return customerError(e)}}
async function aclOriginalPOST(request,{params}){
  const actor=await customerActor();
  if(!actor)return NextResponse.json({error:"Unauthorized"},{status:401});
  try{
    const {id}=await params;
    const customer=await getCustomerForActor(id,actor);
    if(!customer)return NextResponse.json({error:"Not found"},{status:404});
    let payload=await request.json();
    if (payload.metadata?.estimate) {
      let metadata = { ...payload.metadata, taxRate: 0, tax: 0 };
      const sourceId = String(metadata.sourceEstimateId ?? "");
      const source = customer.entries?.find((entry) => entry.id === sourceId && entry.metadata?.estimate)?.metadata;
      if (metadata.salesTax || Array.isArray(metadata.discountOptions)) {
        const settings = await getEstimateSettings();
        if (Array.isArray(metadata.discountOptions)) {
          metadata.discountOptions = resolveEstimateDiscounts(metadata.discountOptions, settings, source?.discountOptions);
          metadata.maximumDiscountRate = source?.maximumDiscountRate ?? settings.maximumDiscountRate;
        }
        metadata = applySavedEstimateSalesTax(metadata, source ? source.salesTax : settings.salesTax);
      }
      payload = { ...payload, metadata };
    }
    if(payload.type==="appointment"&&["department","company"].includes(payload.metadata?.visibility)&&actor.role!=="admin")return NextResponse.json({error:"Only admins can create department or company events."},{status:403});

    let entry=await createEntry(id,payload,actor.id);
    if(entry.type==="appointment"){
      const delivery=await scheduleAppointmentDeliveries({entry,customer});
      entry=await updateEntry(id,entry.id,{metadata:{...entry.metadata,...delivery}},actor.id);
      await syncAppointmentToGoogle(entry);
    }
    
    return NextResponse.json({ok:true,entry},{status:201});
  }catch(e){return customerError(e)}
}

export const GET = withPageAcl("/api/dashboard/customers/[id]/entries", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/customers/[id]/entries", "POST", aclOriginalPOST);
