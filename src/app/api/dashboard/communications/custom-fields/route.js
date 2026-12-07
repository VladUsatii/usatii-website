import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { createCustomFieldDefinition, listCustomFieldDefinitions } from "@/lib/communications/store";

const createFieldSchema = z.object({
  key: z.string().trim().max(60).optional().default(""),
  label: z.string().trim().min(1).max(180),
  fieldType: z.enum(["text", "textarea", "select", "number", "date", "email", "phone"]).optional().default("text"),
  optionsJson: z.union([z.array(z.string().trim().max(80)), z.string().trim().max(2000)]).optional().default([]),
  isRequired: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(0).max(5000).optional().default(0),
});

async function getHandler() {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const items = await listCustomFieldDefinitions({ includeInactive: true });
  return NextResponse.json({ ok: true, items });
}

async function postHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canManageInboxSettings) {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = createFieldSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid custom field payload." }, { status: 400 });
  }

  try {
    const field = await createCustomFieldDefinition({
      actorUserId: session.user.id,
      ...parsed.data,
    });
    const items = await listCustomFieldDefinitions({ includeInactive: true });
    return NextResponse.json({ ok: true, field, items });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "CUSTOM_FIELD_INVALID_PAYLOAD" || code === "CUSTOM_FIELD_DUPLICATE_KEY") {
      return NextResponse.json({ error: String(error?.message || "Invalid custom field payload.") }, { status: 400 });
    }
    return NextResponse.json({ error: "Unable to create custom field." }, { status: 500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_communications_custom_fields_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_communications_custom_fields_post", postHandler);

export const GET = withPageAcl("/api/dashboard/communications/custom-fields", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/custom-fields", "POST", aclOriginalPOST);
