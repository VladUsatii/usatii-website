import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getCommunicationsPermissions } from "@/lib/communications/permissions";
import {
  deactivateWebPushSubscription,
  upsertWebPushSubscription,
} from "@/lib/communications/store";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const subscriptionSchema = z.object({
  endpoint: z.string().trim().min(1).max(2000),
  keys: z.object({
    auth: z.string().trim().min(1).max(500),
    p256dh: z.string().trim().min(1).max(500),
  }),
  userAgent: z.string().trim().max(500).optional().default(""),
  extensionId: z.string().trim().max(120).optional().default(""),
  extensionNumber: z.string().trim().max(30).optional().default(""),
});

const deleteSchema = z.object({
  endpoint: z.string().trim().min(1).max(2000),
});

async function requireContext() {
  const session = await getActiveStaffSession();
  if (!session) {
    return { response: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  }
  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canRead) {
    return { response: NextResponse.json({ error: "Forbidden." }, { status: 403 }) };
  }
  return { session, permissions };
}

async function postHandler(request) {
  const context = await requireContext();
  if (context.response) return context.response;

  const payload = await request.json().catch(() => null);
  const parsed = subscriptionSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid subscription payload." }, { status: 400 });
  }

  const subscription = await upsertWebPushSubscription({
    userId: context.session.user.id,
    endpoint: parsed.data.endpoint,
    authKey: parsed.data.keys.auth,
    p256dhKey: parsed.data.keys.p256dh,
    userAgent: parsed.data.userAgent || request.headers.get("user-agent") || "",
    extensionId: parsed.data.extensionId,
    extensionNumber: parsed.data.extensionNumber,
  });

  return NextResponse.json({
    ok: true,
    subscription,
  });
}

async function deleteHandler(request) {
  const context = await requireContext();
  if (context.response) return context.response;

  const payload = await request.json().catch(() => null);
  const parsed = deleteSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid subscription payload." }, { status: 400 });
  }

  const subscription = await deactivateWebPushSubscription({
    userId: context.session.user.id,
    endpoint: parsed.data.endpoint,
  });

  return NextResponse.json({
    ok: true,
    subscription,
  });
}

const aclOriginalPOST = withApiMetrics("dashboard_communications_web_push_subscription_post", postHandler);
const aclOriginalDELETE = withApiMetrics("dashboard_communications_web_push_subscription_delete", deleteHandler);

export const POST = withPageAcl("/api/dashboard/communications/web-push/subscription", "POST", aclOriginalPOST);

export const DELETE = withPageAcl("/api/dashboard/communications/web-push/subscription", "DELETE", aclOriginalDELETE);
