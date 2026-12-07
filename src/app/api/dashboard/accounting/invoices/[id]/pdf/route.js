import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { invoiceActor } from '@/lib/invoices/http';
import { getInvoiceDraft } from '@/lib/invoices/store';
import { renderInvoicePdf } from '@/lib/invoices/pdf';
import { refreshAuthorizedQboConnection, qboFetchJson } from '@/lib/qbo/client';
import { qboApiUrl } from '@/lib/qbo/constants';

export const GET=withPageAcl('/api/dashboard/accounting/invoices/[id]/pdf','GET',async(request,{params})=>{
  try{
    const {actor,capabilities}=await invoiceActor();const {id}=await params;const draft=await getInvoiceDraft(id,actor,capabilities);let bytes;
    if(draft.status==='posted'){
      const connection=await refreshAuthorizedQboConnection({actorUserId:actor.id});
      if(connection.realmId!==draft.realmId)return Response.json({error:'Reconnect the original QuickBooks company.'},{status:409});
      if(new URL(request.url).searchParams.get('original')==='1'){
        const response=await fetch(qboApiUrl({environment:connection.environment,realmId:connection.realmId,path:`invoice/${draft.qboInvoiceId}/pdf`}),{headers:{Authorization:`Bearer ${connection.accessToken}`,Accept:'application/pdf'}});
        if(!response.ok)return Response.json({error:'QuickBooks could not return the invoice PDF.'},{status:502});
        bytes=Buffer.from(await response.arrayBuffer());
      }else{
        const result=await qboFetchJson(connection,{path:`invoice/${draft.qboInvoiceId}`}),invoice=result.Invoice;
        if(!invoice?.Id||String(invoice.CustomerRef?.value)!==draft.definition.qboCustomerId)return Response.json({error:'The QuickBooks invoice customer changed. Review it in QuickBooks.'},{status:409});
        const definition={...draft.definition,memo:invoice.CustomerMemo?.value||draft.definition.memo,template:{...draft.definition.template,footer:''},invoiceDate:invoice.TxnDate,dueDate:invoice.DueDate||draft.definition.dueDate,lines:(invoice.Line||[]).filter(line=>line.DetailType==='SalesItemLineDetail').map(line=>({itemName:line.SalesItemLineDetail.ItemRef?.name||'',quantity:line.SalesItemLineDetail.Qty??1,rate:line.SalesItemLineDetail.UnitPrice??line.Amount,description:line.Description||''}))};
        bytes=await renderInvoicePdf(definition,{draftLabel:false,number:invoice.DocNumber||invoice.Id,total:invoice.TotalAmt,balance:invoice.Balance,payment:Math.max(0,invoice.TotalAmt-invoice.Balance),tax:invoice.TxnTaxDetail?.TotalTax||0,termName:invoice.SalesTermRef?.name||''});
      }
    }else bytes=await renderInvoicePdf(draft.definition);
    return new Response(bytes,{headers:{'Content-Type':'application/pdf','Content-Disposition':`inline; filename="${draft.status==='posted'?'invoice':'draft-invoice'}-${id}.pdf"`}});
  }catch(error){return Response.json({error:error.status?error.message:'Unable to load the invoice PDF.'},{status:error.status||500});}
});
