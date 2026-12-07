import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { updateCustomFieldDefinition } from "@/lib/communications/store";

const updateFieldSchema = z.object({
  key: z.string().trim().max(60).optional(),
  label: z.string().trim().max(180).optional(),
  fieldType: z.enum(["text", "textarea", "select", "number", "date", "email", "phone"]).optional(),
  optionsJson: z.union([z.array(z.string().trim().max(80)), z.string().trim().max(2000)]).optional(),
  isRequired: z.boolean().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(5000).optional(),
}).strict();

async function patchHandler(request, { params }) {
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

  const parsed = updateFieldSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid custom field payload." }, { status: 400 });
  }

  const resolvedParams = await params;
  const fieldId = String(resolvedParams?.fieldId || "").trim();
  if (!fieldId) {
    return NextResponse.json({ error: "Custom field id is required." }, { status: 400 });
  }

  try {
    const field = await updateCustomFieldDefinition({
      fieldId,
      patch: parsed.data,
    });
    return NextResponse.json({ ok: true, field });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "CUSTOM_FIELD_NOT_FOUND") {
      return NextResponse.json({ error: "Custom field not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to update custom field." }, { status: 500 });
  }
}

const aclOriginalPATCH = withApiMetrics("dashboard_communications_custom_field_patch", patchHandler);

export const PATCH = withPageAcl("/api/dashboard/communications/custom-fields/[fieldId]", "PATCH", aclOriginalPATCH);
