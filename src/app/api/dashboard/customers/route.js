import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { createCustomer, ensureCustomerLabelsSchema, listCustomers, setCustomerLabels } from "@/lib/customers-store";
import { customerActor, customerError } from "@/lib/customers-route";
import { hydrateCustomerAssignments, replaceCustomerAssignments } from "@/lib/customer-assignments";
import { listActiveStaffUsers } from "@/lib/staff-users";

async function aclOriginalGET(request) {
  const actor = await customerActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    await ensureCustomerLabelsSchema();
    const params = new URL(request.url).searchParams;
    const [items, staff] = await Promise.all([
      listCustomers({ q: params.get("q"), status: params.get("status"), jobType: params.get("jobType"), limit: params.get("limit"), offset: params.get("offset"), includeGovernmentProjects: actor.canViewGovernmentProjects }),
      listActiveStaffUsers(),
    ]);
    return NextResponse.json({
      ok: true,
      items: await hydrateCustomerAssignments(items),
      assignees: staff.map(({ id, name, email }) => ({ id, name, email })),
      nextOffset: items.length === Math.min(250, Math.max(1, Number(params.get("limit")) || 100))
        ? Math.max(0, Math.floor(Number(params.get("offset")) || 0)) + items.length : null,
    });
  } catch (error) {
    return customerError(error);
  }
}

async function aclOriginalPOST(request) {
  const actor = await customerActor();
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    await ensureCustomerLabelsSchema();
    const payload = await request.json();
    if (Array.isArray(payload.labels) && payload.labels.includes("Government project") && !actor.canManageGovernmentProjects) {
      return NextResponse.json({ error: "Government bidding access is required to create a Government project." }, { status: 403 });
    }
    let customer = await createCustomer(payload, actor.id);
    if (Array.isArray(payload.assignedUserIds)) {
      const assignment = await replaceCustomerAssignments({ customer, assignedUserIds: payload.assignedUserIds, actorUserId: actor.id });
      customer = { ...customer, assignedUserIds: assignment.assignedUserIds };
    } else {
      customer = { ...customer, assignedUserIds: [] };
    }
    if (Array.isArray(payload.labels)) {
      const assignedUserIds = customer.assignedUserIds || [];
      customer = { ...(await setCustomerLabels(customer.id, payload.labels, actor.id)), assignedUserIds };
    }
    
    return NextResponse.json({ ok: true, customer }, { status: 201 });
  } catch (error) {
    return customerError(error);
  }
}

export const GET = withPageAcl("/api/dashboard/customers", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/customers", "POST", aclOriginalPOST);
