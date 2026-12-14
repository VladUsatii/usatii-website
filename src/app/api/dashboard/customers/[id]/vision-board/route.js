import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { customerActor, customerError } from "@/lib/customers-route";
import { getCustomerForActor } from "@/lib/government-project-access";
import { assertGovernmentWriteAccess } from "@/lib/customers-store";
import { generateVisionBoard } from "@/lib/customer-vision-board";

async function generate(request, {params}) {
  try {
    const actor = await customerActor();
    if (!actor) return Response.json({error:"Unauthorized"},{status:401});
    const {id} = await params;
    const customer = await getCustomerForActor(id,actor,{write:true});
    if (!customer) return Response.json({error:"Customer not found."},{status:404});
    await assertGovernmentWriteAccess(id,actor.id);
    const data = await request.formData();
    const workflow = data.get("workflow");
    if (workflow && (typeof workflow === "string" || !workflow.size || workflow.size > 4*1024*1024)) {
      return Response.json({error:"Choose a workflow image up to 4 MB."},{status:400});
    }
    const entry = await generateVisionBoard({
      customer, actorId:actor.id, estimateId:data.get("estimateId"),
      workflow:workflow ? Buffer.from(await workflow.arrayBuffer()) : null,
    });
    return Response.json({entry},{status:201});
  } catch(error) {return customerError(error);}
}

export const POST = withPageAcl("/api/dashboard/customers/[id]/vision-board","POST",generate);
