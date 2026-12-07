import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import {
  findContactByPhone,
  findContactByRawPhone,
  findOrCreateContactByPhone,
  getContactThreadByContactId,
} from "@/lib/communications/store";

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

  const phone = String(request.nextUrl.searchParams.get("phone") || "").trim();
  if (!phone) {
    return NextResponse.json({ error: "Phone is required." }, { status: 400 });
  }

  const inboxId = String(request.nextUrl.searchParams.get("inboxId") || "").trim();
  const name = String(request.nextUrl.searchParams.get("name") || "").trim() || "Unknown caller";
  const createThread = String(request.nextUrl.searchParams.get("createThread") || "true").trim().toLowerCase() !== "false";
  const callerIdentityJson = {
    callerName: request.nextUrl.searchParams.get("callerName") || "",
    callerIdName: request.nextUrl.searchParams.get("callerIdName") || "",
    email: request.nextUrl.searchParams.get("email") || "",
    company: request.nextUrl.searchParams.get("company") || "",
    city: request.nextUrl.searchParams.get("city") || "",
    state: request.nextUrl.searchParams.get("state") || "",
    country: request.nextUrl.searchParams.get("country") || "",
    timezone: request.nextUrl.searchParams.get("timezone") || "",
    carrier: request.nextUrl.searchParams.get("carrier") || "",
    lineType: request.nextUrl.searchParams.get("lineType") || "",
    source: request.nextUrl.searchParams.get("source") || "caller_context",
    spamLikely: request.nextUrl.searchParams.get("spamLikely") || "",
  };

  let contact = null;
  let isNewContact = false;
  if (createThread) {
    const existingContact = (await findContactByPhone(phone)) || (await findContactByRawPhone(phone));
    contact = await findOrCreateContactByPhone({
      phoneNumber: phone,
      fallbackName: name,
      creatorUserId: session.user.id,
      callerIdentityJson,
    });
    isNewContact = !existingContact && Boolean(contact?.id);
  } else {
    contact = (await findContactByPhone(phone)) || (await findContactByRawPhone(phone));
  }

  const thread = contact?.id
    ? await getContactThreadByContactId(contact.id, inboxId || null, { createIfMissing: createThread })
    : null;

  return NextResponse.json({
    ok: true,
    contact,
    thread,
    isNewContact,
  });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_provider_caller_context_get", getHandler);

export const GET = withPageAcl("/api/dashboard/communications/provider/caller-context", "GET", aclOriginalGET);
