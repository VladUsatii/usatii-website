import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { deleteCustomer, ensureCustomerLabelsSchema, setCustomerLabels, updateCustomer } from "@/lib/customers-store";
import { customerActor, customerError } from "@/lib/customers-route";
import { filterPrivateLibraryEntries } from "@/lib/library-store";
import { hydrateCustomerAssignments, replaceCustomerAssignments } from "@/lib/customer-assignments";
import { listActiveStaffUsers } from "@/lib/staff-users";
import { redactCustomerCalendarEntries } from "@/lib/calendar-policy";
import { getCustomerForActor } from "@/lib/government-project-access";

async function aclOriginalGET(request, { params }) {
  const actor = await customerActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    await ensureCustomerLabelsSchema();
    const { id } = await params;
    const query=new URL(request.url).searchParams.get('addressSearch')?.trim();
    if(query){
      if(query.length<6 || query.length>200)return NextResponse.json({items:[]});
      if(!await getCustomerForActor(id,actor,{write:true}))return NextResponse.json({error:'Not found'},{status:404});
      const {searchCustomerAddresses}=await import('@/lib/customer-address-search');
      return NextResponse.json({items:await searchCustomerAddresses(query)});
    }
    const media = new URL(request.url).searchParams.get('salesMeeting');
    if (media) {
      if (!await getCustomerForActor(id, actor)) return NextResponse.json({ error: "Not found" }, { status: 404 });
      const { getSalesRecord } = await import('@/lib/sales/store');
      const record = /^[0-9a-f-]{36}$/i.test(media) && await getSalesRecord(media);
      if (!record || String(record.handoff_customer_id) !== String(id)) return new Response(null,{status:404});
      if (new URL(request.url).searchParams.get('format') === 'audio') {
        if (!record.object_key) return new Response(null,{status:404});
        const { createSalesRecordingPlaybackUrl } = await import('@/lib/sales/storage');
        const remote=await fetch(await createSalesRecordingPlaybackUrl(record.object_key),{
          headers:request.headers.has('range')?{Range:request.headers.get('range')}:{},signal:request.signal,
        });
        const headers=new Headers({'Cache-Control':'private, no-store','Content-Type':record.audio_type || 'audio/mp4'});
        for(const name of ['accept-ranges','content-range','content-length'])if(remote.headers.has(name))headers.set(name,remote.headers.get(name));
        return new Response(remote.body,{status:remote.status,headers});
      }
      return new Response(record.transcript,{headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
    }
    const people=await listActiveStaffUsers(),viewer=people.find((person)=>String(person.id)===String(actor.id))||actor;
    const customer = await hydrateCustomerAssignments(redactCustomerCalendarEntries(filterPrivateLibraryEntries(await getCustomerForActor(id, actor), actor),viewer,people));
    return customer ? NextResponse.json({ ok: true, customer: { ...customer, viewerUserId: String(actor.id) } }) : NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    return customerError(error);
  }
}

async function aclOriginalPATCH(request, { params }) {
  const actor = await customerActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    await ensureCustomerLabelsSchema();
    const { id } = await params;
    const payload = await request.json();
    const accessible = await getCustomerForActor(id, actor, { write: true });
    if (!accessible) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (Array.isArray(payload.labels) && payload.labels.includes("Government project") && !actor.canManageGovernmentProjects) {
      return NextResponse.json({ error: "Government bidding access is required to designate a Government project." }, { status: 403 });
    }
    if (Array.isArray(payload.labels)) {
      const existing = accessible;
      if (existing?.labels.includes("Government project") && !payload.labels.includes("Government project")) {
        return NextResponse.json({ error: "Government project designation cannot be removed after BidOps creation." }, { status: 400 });
      }
    }
    let customer = await updateCustomer(id, payload, actor.id);
    if (customer && Array.isArray(payload.assignedUserIds)) {
      const assignment = await replaceCustomerAssignments({ customer, assignedUserIds: payload.assignedUserIds, actorUserId: actor.id });
      customer = { ...customer, assignedUserIds: assignment.assignedUserIds };
    } else if (customer) {
      customer = await hydrateCustomerAssignments(customer);
    }
    if (customer && Array.isArray(payload.labels)) {
      const assignedUserIds = customer.assignedUserIds || [];
      customer = { ...(await setCustomerLabels(id, payload.labels, actor.id)), assignedUserIds };
    }
    
    return customer ? NextResponse.json({ ok: true, customer }) : NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    return customerError(error);
  }
}

async function aclOriginalDELETE(_request, { params }) {
  const actor = await customerActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await params;
    if (!await getCustomerForActor(id, actor, { write: true })) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return await deleteCustomer(id, actor.id) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    return customerError(error);
  }
}

export const GET = withPageAcl("/api/dashboard/customers/[id]", "GET", aclOriginalGET);

export const PATCH = withPageAcl("/api/dashboard/customers/[id]", "PATCH", aclOriginalPATCH);

export const DELETE = withPageAcl("/api/dashboard/customers/[id]", "DELETE", aclOriginalDELETE);
