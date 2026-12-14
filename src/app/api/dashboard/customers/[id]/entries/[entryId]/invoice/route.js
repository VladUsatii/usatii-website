import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { customerActor, customerError } from "@/lib/customers-route";
import { getCustomerForActor } from "@/lib/government-project-access";
import { assertGovernmentWriteAccess } from "@/lib/customers-store";
import { deliverAgreementInvoice } from "@/lib/agreement-invoice-delivery";

async function retry(_request, {params}) {
  try {
    const actor = await customerActor();
    const {id,entryId} = await params;
    const customer = actor && await getCustomerForActor(id,actor,{write:true});
    const entry = customer?.entries.find(item=>item.id === entryId && item.kind === "agreement");
    if (!entry?.metadata.paypalInvoice) return Response.json({error:"Invoice not found."},{status:404});
    await assertGovernmentWriteAccess(id,actor.id);
    const invoice = await deliverAgreementInvoice(id,entryId,{retry:true});
    if (!invoice) return Response.json({error:"Invoice already processed or in progress. Refresh this page."},{status:409});
    return Response.json({invoice});
  } catch (error) { return customerError(error); }
}

export const POST = withPageAcl("/api/dashboard/customers/[id]/entries/[entryId]/invoice","POST",retry);
