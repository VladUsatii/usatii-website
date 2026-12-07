import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { invoiceActor, invoiceResponse } from '@/lib/invoices/http';
import { invoiceContext, saveInvoiceDraft } from '@/lib/invoices/store';

export const GET=withPageAcl('/api/dashboard/accounting/invoices','GET',request=>invoiceResponse(async()=>{
  const {actor,capabilities,canWrite}=await invoiceActor();
  const params=new URL(request.url).searchParams;
  return {...await invoiceContext({customerId:params.get('customerId'),workflowItemId:params.get('workflowItemId'),...(params.has('search')?{search:params.get('search')}:{})},actor,capabilities),canWrite};
}));
export const POST=withPageAcl('/api/dashboard/accounting/invoices','POST',request=>invoiceResponse(async()=>{
  const {actor,capabilities}=await invoiceActor(true);
  return {draft:await saveInvoiceDraft(await request.json(),actor,capabilities)};
}));
