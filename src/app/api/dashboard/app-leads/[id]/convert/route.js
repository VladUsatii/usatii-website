import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getMarketingRouteContext } from "@/lib/marketing-route";
import { createCustomer, setCustomerLabels } from "@/lib/customers-store";
import { appLeadToCustomerPayload, getAppLead, markAppLeadConverted } from "@/lib/app-leads-store";
async function aclOriginalPOST(_request,{params}){const { actor, response } = await getMarketingRouteContext({ write: true });if(response)return response;const id=String((await params).id);try{const lead=await getAppLead(id);if(!lead)return NextResponse.json({error:"Lead not found."},{status:404});if(lead.customerId)return NextResponse.json({error:"Lead is already converted.",customerId:lead.customerId},{status:409});const payload=appLeadToCustomerPayload(lead);let customer=await createCustomer(payload,actor.id);if(payload.labels.length)customer=await setCustomerLabels(customer.id,payload.labels,actor.id);await markAppLeadConverted(id,customer.id);return NextResponse.json({ok:true,customer},{status:201});}catch(error){return NextResponse.json({error:error.message||"Unable to convert app lead."},{status:500});}}

export const POST = withPageAcl("/api/dashboard/app-leads/[id]/convert", "POST", aclOriginalPOST);
