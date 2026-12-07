import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { getContactById, linkContactToCustomer } from "@/lib/communications/store";
import { createCustomer, listCustomers, updateCustomer } from "@/lib/customers-store";
import { getCustomerForActor } from "@/lib/government-project-access";

function digits(value) {
  return String(value || "").replace(/\D/g, "").slice(-10);
}

function matchingCustomers(contact, customers) {
  const email = String(contact?.email || contact?.callerIdentityJson?.email || "").trim().toLowerCase();
  const phone = digits(contact?.phoneE164 || contact?.phone);
  const name = String(contact?.name || "").trim().toLowerCase();
  return customers.filter((customer) => {
    const emailMatch = email && String(customer.email || "").trim().toLowerCase() === email;
    const phoneMatch = phone && digits(customer.phone) === phone;
    const nameMatch = name && String(customer.name || "").trim().toLowerCase() === name;
    return (emailMatch || phoneMatch) && (nameMatch || !name || String(customer.name || "").trim().toLowerCase() === name);
  });
}

async function findCandidates(contact, includeGovernmentProjects) {
  const queries = [...new Set([contact?.name, contact?.email, contact?.phoneE164, contact?.phone].map((value) => String(value || "").trim()).filter(Boolean))];
  const pages = await Promise.all(queries.map((q) => listCustomers({ q, limit: 25, includeGovernmentProjects })));
  const unique = [...new Map(pages.flat().map((customer) => [customer.id, customer])).values()];
  return matchingCustomers(contact, unique);
}

async function context(params) {
  const session = await getActiveStaffSession();
  if (!session) return { response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canWrite) return { response: NextResponse.json({ error: "Write access required." }, { status: 403 }) };
  const contactId = String((await params)?.contactId || "").trim();
  const contact = await getContactById(contactId);
  if (!contact) return { response: NextResponse.json({ error: "Contact not found." }, { status: 404 }) };
  return { session, contact, actor: { ...session.user, canViewGovernmentProjects: Boolean(capabilities.canViewGovernmentProjects) } };
}

async function aclOriginalGET(_request, { params }) {
  const state = await context(params);
  if (state.response) return state.response;
  const candidates = await findCandidates(state.contact, state.actor.canViewGovernmentProjects);
  const linkedCustomer = state.contact.customerId ? await getCustomerForActor(state.contact.customerId, state.actor) : null;
  return NextResponse.json({ ok: true, linkedCustomerId: linkedCustomer?.id || null, candidates });
}

async function aclOriginalPOST(request, { params }) {
  const state = await context(params);
  if (state.response) return state.response;
  const payload = await request.json().catch(() => ({}));
  if (state.contact.customerId) {
    return NextResponse.json({ ok: true, action: "already_linked", contact: state.contact, customer: await getCustomerForActor(state.contact.customerId, state.actor) });
  }

  let customer = null;
  let created = false;
  if (payload.customerId) {
    customer = await getCustomerForActor(String(payload.customerId), state.actor);
    if (!customer) return NextResponse.json({ error: "Customer not found." }, { status: 404 });
  } else {
    const candidates = await findCandidates(state.contact, state.actor.canViewGovernmentProjects);
    customer = candidates[0] || await createCustomer({
      name: state.contact.name || "New customer",
      email: state.contact.email || state.contact.callerIdentityJson?.email || "",
      phone: state.contact.phoneE164 || state.contact.phone || "",
      phoneType: "Mobile",
      description: "Created from Communications caller profile.",
      jobName: `${state.contact.name || "New customer"} project`,
      status: "Lead",
      organization: state.contact.company || state.contact.callerIdentityJson?.company || "Rebuildit",
      assignee: state.contact.relationshipOwnerName || "",
      source: "Communications",
      jobType: "Other",
      address1: state.contact.address || "",
      country: "United States",
      customerSameAddress: true,
    }, state.session.user.id);
    created = candidates.length === 0;
  }

  if (!created) {
    customer = await updateCustomer(customer.id, {
      name: customer.name || state.contact.name,
      email: customer.email || state.contact.email || state.contact.callerIdentityJson?.email || "",
      phone: customer.phone || state.contact.phoneE164 || state.contact.phone || "",
      organization: customer.organization || state.contact.company || state.contact.callerIdentityJson?.company || "Rebuildit",
      address1: customer.address1 || state.contact.address || "",
    }, state.session.user.id);
  }

  const contact = await linkContactToCustomer({ contactId: state.contact.id, customerId: customer.id, actorUserId: state.session.user.id });
  return NextResponse.json({ ok: true, action: created ? "created" : "linked", contact, customer });
}

export const GET = withPageAcl("/api/dashboard/communications/contacts/[contactId]/customer", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/contacts/[contactId]/customer", "POST", aclOriginalPOST);
