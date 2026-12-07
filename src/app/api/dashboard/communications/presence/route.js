import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import { listStaffPresence, updateStaffPresence } from "@/lib/communications/presence";
import { getCommunicationAvailabilityPreference, setCommunicationAvailabilityPreference, updateSoftphoneRegistration } from "@/lib/communications/store";

const updatePresenceSchema = z.object({
  extension: z.string().trim().max(16).optional().default(""),
  status: z.enum(["available", "offline", "on_call", "away", "dnd"]).optional().default("offline"),
  sipRegisteredAt: z.string().trim().max(80).optional().default(""),
  surface: z.enum(["browser_softphone", "web_active"]).optional().default("browser_softphone"),
  customStatusText: z.string().trim().max(120).optional(),
});

function isRecoverableSoftphoneRegistrationError(error) {
  return error?.code === "23503" || error?.code === "SOFTPHONE_REGISTRATION_INVALID_USER";
}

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

  const items=listStaffPresence();
  const preference=await getCommunicationAvailabilityPreference(session.user.id);
  const currentIndex=items.findIndex((item)=>String(item.userId)===String(session.user.id));
  const current={...(currentIndex>=0?items[currentIndex]:{userId:String(session.user.id),name:session.user.name||"",email:session.user.email||""}),status:preference.status,notificationsEnabled:preference.notificationsEnabled,customStatusText:preference.customStatusText||""};
  if(currentIndex>=0)items[currentIndex]=current;else items.push(current);
  return NextResponse.json({
    ok: true,
    items,
  });
}

async function postHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const parsed = updatePresenceSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid presence payload." }, { status: 400 });
  }

  const isExplicitPreference=parsed.data.surface==="web_active"&&["available","away","dnd"].includes(parsed.data.status);
  const preference=isExplicitPreference?await setCommunicationAvailabilityPreference({userId:session.user.id,status:parsed.data.status,...(parsed.data.customStatusText===undefined?{}:{customStatusText:parsed.data.customStatusText})}):await getCommunicationAvailabilityPreference(session.user.id);
  const effectiveStatus=preference.status==="dnd"?"dnd":preference.status==="away"?"away":parsed.data.status;
  const item = updateStaffPresence({
    userId: session.user.id,
    name: session.user.name || session.user.email || "",
    email: session.user.email || "",
    extension: parsed.data.extension,
    status: effectiveStatus,
    sipRegisteredAt: parsed.data.sipRegisteredAt || null,
  });

  let softphoneRegistrationSynced = false;
  const normalizedUserId = String(session.user.id || "").trim();
  if (normalizedUserId && normalizedUserId !== "0") {
    try {
      await updateSoftphoneRegistration({
        userId: normalizedUserId,
        extensionId: parsed.data.extension ? `ext_${parsed.data.extension}` : "",
        extensionNumber: parsed.data.extension,
        surface: parsed.data.surface,
        presenceStatus: effectiveStatus==="dnd"?"offline":effectiveStatus,
      });
      softphoneRegistrationSynced = true;
    } catch (error) {
      if (!isRecoverableSoftphoneRegistrationError(error)) {
        throw error;
      }
    }
  }

  return NextResponse.json({
    ok: true,
    item,
    preference,
    softphoneRegistrationSynced,
  });
}

const aclOriginalGET = withApiMetrics("dashboard_communications_presence_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_communications_presence_post", postHandler);

export const GET = withPageAcl("/api/dashboard/communications/presence", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/communications/presence", "POST", aclOriginalPOST);
