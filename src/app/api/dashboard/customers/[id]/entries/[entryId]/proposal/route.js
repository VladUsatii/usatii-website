import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { customerActor, customerError } from "@/lib/customers-route";
import { generateCustomerProposal } from "@/lib/customer-agreement-generator";
import { getCustomerForActor } from "@/lib/government-project-access";

async function aclOriginalPOST(_request, { params }) {
  const actor = await customerActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id, entryId } = await params;
    if (!await getCustomerForActor(id, actor, { write: true })) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const entry = await generateCustomerProposal({ customerId: id, estimateId: entryId, actorUserId: actor.id, actorEmail: actor.email, refresh: new URL(_request.url).searchParams.get("refresh")==="1" });
    return NextResponse.json({ ok: true, entry }, { status: 201 });
  } catch (error) { return customerError(error); }
}

export const POST = withPageAcl("/api/dashboard/customers/[id]/entries/[entryId]/proposal", "POST", aclOriginalPOST);
