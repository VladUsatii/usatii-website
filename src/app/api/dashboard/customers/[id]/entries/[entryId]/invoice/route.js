import { invoiceRecipients } from "@/lib/paypal-recipients";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { customerActor, customerError } from "@/lib/customers-route";
import { getCustomerForActor } from "@/lib/government-project-access";
import { assertGovernmentWriteAccess } from "@/lib/customers-store";
import { deliverAgreementInvoice } from "@/lib/agreement-invoice-delivery";

async function retry(request, {params}) {
  try {
    const actor = await customerActor();
    const {id,entryId} = await params;
    const customer = actor && await getCustomerForActor(id,actor,{write:true});
    const entry = customer?.entries.find(item=>item.id === entryId);
    if (!entry?.metadata?.estimate && entry?.metadata?.agreementSubmission?.status !== "submitted") return Response.json({error:"Finish signing this agreement before sending an invoice."},{status:409});
    let manual = null;
    if (request.headers.get("content-type")?.includes("application/json")) {
      const body = await request.json().catch(()=>null);
      if (!/^[a-f0-9-]{36}$/i.test(body?.requestId || "")) return Response.json({error:"Invalid invoice request."},{status:400});
      manual = {requestId:body.requestId,recipients:invoiceRecipients(body.recipients)};
    }
    if (entry.metadata.estimate && !manual) return Response.json({error:"Enter the invoice recipients."},{status:400});
    if (manual?.recipients.some(email=>email.endsWith(".invalid"))) return Response.json({error:"Replace the test placeholder with an inbox you control. No invoice was sent."},{status:400});
    await assertGovernmentWriteAccess(id,actor.id);
    const invoice = await deliverAgreementInvoice(id,entryId,{retry:true,manual});
    if (!invoice) return Response.json({error:"Invoice already processed or in progress. Refresh this page."},{status:409});
    return Response.json({invoice});
  } catch (error) { return customerError(error); }
}

export const POST = withPageAcl("/api/dashboard/customers/[id]/entries/[entryId]/invoice","POST",retry);
