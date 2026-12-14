import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerActor, customerError } from "@/lib/customers-route";
import { generateCustomerAgreement } from "@/lib/customer-agreement-generator";
import { getCustomerForActor } from "@/lib/government-project-access";

async function aclOriginalPOST(_request, { params }) {
  const actor = await customerActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id, entryId } = await params;
    const customer = await getCustomerForActor(id, actor, { write: true });
    if (!customer) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const proposal = (customer.entries || []).find((entry) => String(entry.id) === String(entryId) && entry.type === "file" && entry.kind === "proposal");
    if (!proposal?.metadata?.sourceEstimateId) return NextResponse.json({ error: "Select a generated Proposal before creating an Agreement." }, { status: 400 });
    const entry = await generateCustomerAgreement({ customerId:id, estimateId:proposal.metadata.sourceEstimateId, proposalId:proposal.id, actorUserId:actor.id });
    return NextResponse.json({ ok: true, entry }, { status: 201 });
  } catch (error) { return customerError(error); }
}

export const POST = withPageAcl("/api/dashboard/customers/[id]/entries/[entryId]/agreement", "POST", aclOriginalPOST);
