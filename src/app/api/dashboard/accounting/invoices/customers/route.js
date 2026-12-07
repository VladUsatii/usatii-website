import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { invoiceActor, invoiceResponse } from '@/lib/invoices/http';
import { createInvoiceCustomer } from '@/lib/invoices/store';
export const POST=withPageAcl('/api/dashboard/accounting/invoices/customers','POST',request=>invoiceResponse(async()=>{
  const {actor,capabilities}=await invoiceActor(true);return {customer:await createInvoiceCustomer(await request.json(),actor,capabilities)};
}));
