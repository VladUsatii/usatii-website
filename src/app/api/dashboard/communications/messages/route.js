import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getActiveStaffSession } from "@/lib/staff-session";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { canAccessCommunicationsInbox, getCommunicationsPermissions } from "@/lib/communications/permissions";
import { resolveCommunicationsProvider } from "@/lib/communications/provider";
import { canUserAccessCommunicationThread, createMessage, getContactById, getInboxById, getThreadById, getThreadDetail, isCommunicationNumberBlocked } from "@/lib/communications/store";

const createMessageSchema = z.object({
  threadId: z.string().trim().min(1).optional(),
  contactId: z.string().trim().min(1),
  inboxId: z.string().trim().min(1).optional(),
  body: z.string().trim().min(1).max(6000),
  expectedRecipientPhone: z.string().trim().min(1).max(60).optional(),
  attachments: z.array(z.unknown()).optional().default([]),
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

  const parsed = createMessageSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid message payload." }, { status: 400 });
  }

  let providerState = resolveCommunicationsProvider({ user: session.user });
  const inboxHint = parsed.data.inboxId ? await getInboxById(parsed.data.inboxId) : null;
  if (!inboxHint && parsed.data.threadId) {
    const threadHint = await getThreadById(parsed.data.threadId);
    if (threadHint?.inboxId) {
      const resolvedInbox = await getInboxById(threadHint.inboxId);
      if (resolvedInbox) {
        providerState = resolveCommunicationsProvider({
          providerName: resolvedInbox.provider,
          user: session.user,
        });
      }
    }
  } else if (inboxHint) {
    providerState = resolveCommunicationsProvider({
      providerName: inboxHint.provider,
      user: session.user,
    });
  }

  const supportsSmsSend = Boolean(providerState.supportsSmsSend);
  const resolvedInbox = inboxHint || (parsed.data.threadId ? await getThreadById(parsed.data.threadId).then((thread) => thread?.inboxId ? getInboxById(thread.inboxId) : null) : null);
  if (!canAccessCommunicationsInbox({ user: session.user, inbox: resolvedInbox })) return NextResponse.json({ error: "Inbox access required." }, { status: 403 });
  if(parsed.data.threadId&&!permissions.canManageInboxSettings&&!await canUserAccessCommunicationThread({threadId:parsed.data.threadId,userId:session.user.id,write:true}))return NextResponse.json({error:"Conversation write access required."},{status:403});
  const contact = await getContactById(parsed.data.contactId);
  if (parsed.data.expectedRecipientPhone && parsed.data.expectedRecipientPhone !== (contact?.phoneE164 || contact?.phone)) {
    return NextResponse.json({ error: "The recipient number changed. Review the conversation again." }, { status: 409 });
  }
  if (await isCommunicationNumberBlocked(contact?.phoneE164 || contact?.phone || "")) {
    return NextResponse.json({ error: "This number is blocked and cannot be messaged." }, { status: 409 });
  }
  let delivery = null;
  if (supportsSmsSend) {
    try {
      delivery = await providerState.provider.sendMessage({
        fromNumber: resolvedInbox?.phoneNumberE164 || resolvedInbox?.phoneNumber || "",
        toNumber: contact?.phoneE164 || contact?.phone || "",
        body: parsed.data.body,
      });
    } catch (error) {
      await createMessage({
        threadId: parsed.data.threadId || null,
        contactId: parsed.data.contactId,
        inboxId: parsed.data.inboxId || resolvedInbox?.id || null,
        direction: "outbound",
        channel: "sms",
        body: parsed.data.body,
        status: "failed",
        authorUserId: session.user.id,
        attachments: parsed.data.attachments,
      });
      return NextResponse.json({ error: String(error?.message || "Unable to send text message.") }, { status: 502 });
    }
  }

  const messageResult = await createMessage({
    threadId: parsed.data.threadId || null,
    contactId: parsed.data.contactId,
    inboxId: parsed.data.inboxId || null,
    direction: "outbound",
    channel: supportsSmsSend ? "sms" : "manual",
    body: parsed.data.body,
    status: supportsSmsSend ? (delivery?.status || "sent") : "logged",
    externalMessageId: delivery?.externalMessageId || null,
    authorUserId: session.user.id,
    attachments: parsed.data.attachments,
  });

  const detail = await getThreadDetail(messageResult.thread.id, {
    markReadForStaff: false,
  });

  return NextResponse.json({
    ok: true,
    provider: {
      name: providerState.providerName,
      isManual: providerState.isManual,
      supportsSmsSend,
    },
    message: messageResult.message,
    thread: messageResult.thread,
    detail,
  });
}

const aclOriginalPOST = withApiMetrics("dashboard_communications_messages_post", postHandler);

export const POST = withPageAcl("/api/dashboard/communications/messages", "POST", aclOriginalPOST);
