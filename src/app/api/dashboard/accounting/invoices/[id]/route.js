import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { invoiceActor, invoiceResponse } from '@/lib/invoices/http';
import { getInvoiceDraft, postInvoiceDraft, reconcileInvoiceDraft } from '@/lib/invoices/store';
export const GET=withPageAcl('/api/dashboard/accounting/invoices/[id]','GET',(_request,{params})=>invoiceResponse(async()=>{
  const {actor,capabilities}=await invoiceActor();const {id}=await params;
  return {draft:await getInvoiceDraft(id,actor,capabilities)};
}));
export const POST=withPageAcl('/api/dashboard/accounting/invoices/[id]','POST',(request,{params})=>invoiceResponse(async()=>{
  const {actor,capabilities}=await invoiceActor(true);const {id}=await params;const input=await request.json();
  return {draft:input.mode==='reconcile'?await reconcileInvoiceDraft(id,actor,capabilities):await postInvoiceDraft(id,input.revision,actor,capabilities)};
}));
