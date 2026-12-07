import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { createContactAccount, listContactAccounts } from "@/lib/communications/store";

const createAccountSchema = z.object({
  name: z.string().trim().min(1).max(180),
  domain: z.string().trim().max(180).optional().default(""),
  website: z.string().trim().max(240).optional().default(""),
  address: z.string().trim().max(250).optional().default(""),
  notes: z.string().trim().max(4000).optional().default(""),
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

  const items = await listContactAccounts();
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

  const parsed = createAccountSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid account payload." }, { status: 400 });
  }

  try {
    const account = await createContactAccount(parsed.data);
    const items = await listContactAccounts();
    return NextResponse.json({ ok: true, account, items });
  } catch (error) {
    if (String(error?.code || "") === "ACCOUNT_INVALID_PAYLOAD") {
      return NextResponse.json({ error: String(error?.message || "Invalid account payload.") }, { status: 400 });
    }
    return NextResponse.json({ error: "Unable to create account." }, { status: 500 });
  }
}

const aclOriginalGET = withApiMetrics("dashboard_communications_accounts_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_communications_accounts_post", postHandler);

export const GET = withPageAcl("/api/dashboard/communications/accounts", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/accounts", "POST", aclOriginalPOST);
