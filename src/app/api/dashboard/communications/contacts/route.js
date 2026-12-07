import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { createContact, listContacts } from "@/lib/communications/store";

const createContactSchema = z.object({
  name: z.string().trim().min(1).max(180),
  company: z.string().trim().max(180).optional().default(""),
  role: z.string().trim().max(180).optional().default(""),
  phone: z.string().trim().max(60).optional().default(""),
  email: z.string().trim().max(180).optional().default(""),
  address: z.string().trim().max(250).optional().default(""),
  accessScope: z.enum(["everyone", "private", "specific_users"]).optional().default("everyone"),
  status: z.enum(["new", "active", "dormant", "blocked", "archived"]).optional().default("new"),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional().default("normal"),
  tags: z.array(z.string().trim().min(1).max(40)).optional().default([]),
  relationshipOwnerUserId: z.preprocess((value) => value === "" ? null : value, z.string().trim().min(1).nullable().optional()),
  accountId: z.preprocess((value) => value === "" ? null : value, z.string().trim().min(1).nullable().optional()),
  customPropertiesJson: z.record(z.string(), z.unknown()).optional().default({}),
  callerIdentityJson: z.record(z.string(), z.unknown()).optional().default({}),
});

async function getHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const searchParams = request.nextUrl.searchParams;
  const limit = Number(searchParams.get("limit") || 120);
  const offset = Number(searchParams.get("cursor") || 0);

  const items = await listContacts({
    search: searchParams.get("search") || "",
    limit,
    offset,
  });

  return NextResponse.json({
    ok: true,
    items,
    nextCursor: items.length >= limit ? String(offset + limit) : null,
  });
}

async function postHandler(request) {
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

  const parsed = createContactSchema.safeParse(payload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = String(issue?.path?.[0] || "");
    const messages = {
      name: "Enter a contact name.",
      phone: "Enter a valid phone number, or leave the phone field blank.",
      email: "Enter a valid email address, or leave the email field blank.",
      relationshipOwnerUserId: "Select a valid relationship owner.",
      accountId: "Select a valid account.",
    };
    return NextResponse.json({ error: messages[field] || "Check the contact details and try again." }, { status: 400 });
  }

  try {
    const contact = await createContact({
      ...parsed.data,
      creatorUserId: session.user.id,
    });

    return NextResponse.json({
      ok: true,
      contact,
    });
  } catch (error) {
    if (String(error?.code || "") === "CONTACT_INVALID_PAYLOAD") {
      return NextResponse.json({ error: "Invalid contact payload." }, { status: 400 });
    }
    return NextResponse.json({ error: "Unable to create contact." }, { status: 500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_communications_contacts_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_communications_contacts_post", postHandler);

export const GET = withPageAcl("/api/dashboard/communications/contacts", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/contacts", "POST", aclOriginalPOST);
