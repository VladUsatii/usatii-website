import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { getContactById, getContactThreadByContactId, listContactTimeline, listDuplicateContactSuggestions, updateContact } from "@/lib/communications/store";

const updateContactSchema = z
  .object({
    name: z.string().trim().min(1).max(180).optional(),
    company: z.string().trim().max(180).optional(),
    role: z.string().trim().max(180).optional(),
    phone: z.string().trim().max(60).optional(),
    email: z.string().trim().max(180).optional(),
    address: z.string().trim().max(250).optional(),
    accessScope: z.enum(["everyone", "private", "specific_users"]).optional(),
    status: z.enum(["new", "active", "dormant", "blocked", "archived"]).optional(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).optional(),
    relationshipOwnerUserId: z.preprocess((value) => value === "" ? null : value, z.string().trim().min(1).nullable().optional()),
    accountId: z.preprocess((value) => value === "" ? null : value, z.string().trim().min(1).nullable().optional()),
    customPropertiesJson: z.record(z.string(), z.unknown()).optional(),
    callerIdentityJson: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

async function getHandler(request, { params }) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const resolvedParams = await params;
  const contactId = String(resolvedParams?.contactId || "").trim();
  if (!contactId) {
    return NextResponse.json({ error: "Contact id is required." }, { status: 400 });
  }

  const inboxId = String(request.nextUrl.searchParams.get("inboxId") || "").trim();
  const [contact, thread] = await Promise.all([
    getContactById(contactId),
    getContactThreadByContactId(contactId, inboxId || null).catch(() => null),
  ]);

  if (!contact) {
    return NextResponse.json({ error: "Contact not found." }, { status: 404 });
  }

  const [timeline, duplicateGroups] = await Promise.all([
    listContactTimeline(contact.id, { limit: 120 }),
    listDuplicateContactSuggestions({ limit: 120 }),
  ]);
  const duplicateCandidates = duplicateGroups.filter((group) => group.contacts.some((item) => item.id === contact.id));

  return NextResponse.json({
    ok: true,
    contact,
    thread,
    timeline,
    duplicateCandidates,
  });
}

async function patchHandler(request, { params }) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canWrite) {
    return NextResponse.json({ error: "Write access required." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = updateContactSchema.safeParse(payload);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path?.[0] || "");
    const messages = {
      name: "Enter a contact name.",
      phone: "Enter a valid phone number, or leave the phone field blank.",
      email: "Enter a valid email address, or leave the email field blank.",
      relationshipOwnerUserId: "Select a valid relationship owner.",
      accountId: "Select a valid account.",
    };
    return NextResponse.json({ error: messages[field] || "Check the contact details and try again." }, { status: 400 });
  }

  const resolvedParams = await params;
  const contactId = String(resolvedParams?.contactId || "").trim();
  if (!contactId) {
    return NextResponse.json({ error: "Contact id is required." }, { status: 400 });
  }

  try {
    const contact = await updateContact({
      contactId,
      patch: parsed.data,
      actorUserId: session.user.id,
    });

    return NextResponse.json({
      ok: true,
      contact,
    });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "CONTACT_NOT_FOUND") {
      return NextResponse.json({ error: "Contact not found." }, { status: 404 });
    }
    if (code === "CONTACT_INVALID_PAYLOAD" || code === "CONTACT_DUPLICATE_PHONE") {
      return NextResponse.json({ error: String(error?.message || "Invalid contact payload.") }, { status: 400 });
    }

    return NextResponse.json({ error: "Unable to update contact." }, { status: 500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_communications_contact_get", getHandler);
const aclOriginalPATCH = withApiMetrics("dashboard_communications_contact_patch", patchHandler);

export const GET = withPageAcl("/api/dashboard/communications/contacts/[contactId]", "GET", aclOriginalGET);

export const PATCH = withPageAcl("/api/dashboard/communications/contacts/[contactId]", "PATCH", aclOriginalPATCH);
