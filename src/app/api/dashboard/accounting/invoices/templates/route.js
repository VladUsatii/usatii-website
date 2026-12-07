import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { invoiceActor, invoiceResponse } from '@/lib/invoices/http';
import { saveInvoiceTemplate } from '@/lib/invoices/store';
export const POST=withPageAcl('/api/dashboard/accounting/invoices/templates','POST',request=>invoiceResponse(async()=>{
  const {actor}=await invoiceActor(true);return {template:await saveInvoiceTemplate(await request.json(),actor)};
}));
