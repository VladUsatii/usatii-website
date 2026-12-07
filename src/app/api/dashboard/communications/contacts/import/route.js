import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { mergeCallerIdentity } from "@/lib/communications/contact-meta";
import { parseContactsCsv } from "@/lib/communications/contact-csv";
import {
  createContact,
  findContactByEmail,
  findContactByPhone,
  findOrCreateContactAccountByName,
  listTeamMembers,
  updateContact,
} from "@/lib/communications/store";

const importContactsSchema = z.object({
  csvText: z.string().min(1),
});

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

  const parsed = importContactsSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid import payload." }, { status: 400 });
  }

  const rows = parseContactsCsv(parsed.data.csvText);
  if (rows.length === 0) {
    return NextResponse.json({ error: "No contact rows were found in the CSV." }, { status: 400 });
  }

  const teamMembers = await listTeamMembers();
  const ownerIdByEmail = new Map(teamMembers.map((member) => [String(member.email || "").toLowerCase(), String(member.id || "")]));

  let created = 0;
  let updated = 0;
  const errors = [];

  for (const row of rows) {
    try {
      const account = row.accountName ? await findOrCreateContactAccountByName(row.accountName) : null;
      const existing = (row.phone ? await findContactByPhone(row.phone) : null) || (row.email ? await findContactByEmail(row.email) : null);
      const relationshipOwnerUserId = ownerIdByEmail.get(String(row.relationshipOwnerEmail || "").toLowerCase()) || null;

      if (existing) {
        await updateContact({
          contactId: existing.id,
          actorUserId: session.user.id,
          patch: {
            name: row.name || existing.name,
            company: row.company || existing.company || account?.name || "",
            role: row.role || existing.role,
            phone: row.phone || existing.phone,
            email: row.email || existing.email,
            address: row.address || existing.address,
            status: row.status || existing.status,
            priority: row.priority || existing.priority,
            tags: [...(existing.tags || []), ...(row.tags || [])],
            relationshipOwnerUserId: relationshipOwnerUserId || existing.relationshipOwnerUserId || null,
            accountId: account?.id || existing.accountId || null,
            accessScope: row.accessScope || existing.accessScope,
            customPropertiesJson: {
              ...(existing.customPropertiesJson || {}),
              ...(row.customPropertiesJson || {}),
            },
            callerIdentityJson: mergeCallerIdentity(existing.callerIdentityJson, row.callerIdentityJson),
          },
        });
        updated += 1;
      } else {
        await createContact({
          name: row.name || row.email || row.phone || "Imported Contact",
          company: row.company || account?.name || "",
          role: row.role || "",
          phone: row.phone || "",
          email: row.email || "",
          address: row.address || "",
          status: row.status || "new",
          priority: row.priority || "normal",
          tags: row.tags || [],
          relationshipOwnerUserId,
          accountId: account?.id || null,
          accessScope: row.accessScope || "everyone",
          customPropertiesJson: row.customPropertiesJson || {},
          callerIdentityJson: row.callerIdentityJson || {},
          creatorUserId: session.user.id,
        });
        created += 1;
      }
    } catch (error) {
      errors.push({
        rowNumber: row.rowNumber,
        message: String(error?.message || "Unable to import row."),
      });
    }
  }

  return NextResponse.json({
    ok: true,
    summary: {
      totalRows: rows.length,
      created,
      updated,
      failed: errors.length,
    },
    errors,
  });
}

const aclOriginalPOST = withApiMetrics("dashboard_communications_contacts_import_post", postHandler);

export const POST = withPageAcl("/api/dashboard/communications/contacts/import", "POST", aclOriginalPOST);
