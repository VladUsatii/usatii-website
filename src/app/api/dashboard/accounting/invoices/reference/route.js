import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { invoiceActor } from '@/lib/invoices/http';
import { refreshAuthorizedQboConnection } from '@/lib/qbo/client';
import { qboApiUrl } from '@/lib/qbo/constants';
export const GET=withPageAcl('/api/dashboard/accounting/invoices/reference','GET',async()=>{
  try{const {actor}=await invoiceActor();const id=String(process.env.USATII_QBO_REFERENCE_INVOICE_ID || '');
    if (!/^\d+$/.test(id)) return Response.json({error:'Choose a reference invoice from your QuickBooks company.'},{status:404});
    const connection=await refreshAuthorizedQboConnection({actorUserId:actor.id});
    const response=await fetch(qboApiUrl({environment:connection.environment,realmId:connection.realmId,path:`invoice/${id}/pdf`}),{headers:{Authorization:`Bearer ${connection.accessToken}`,Accept:'application/pdf'}});
    if(!response.ok)throw new Error('Reference unavailable');
    return new Response(await response.arrayBuffer(),{headers:{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="quickbooks-reference.pdf"'}});
  }catch(error){return Response.json({error:'Unable to load the QuickBooks reference invoice.'},{status:error.status||502});}
});
