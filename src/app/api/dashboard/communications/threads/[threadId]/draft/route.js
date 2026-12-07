import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { getActiveStaffSession } from '@/lib/staff-session';
import { getStaffDashboardCapabilities } from '@/lib/staff-users';
import { getCommunicationsPermissions, canAccessCommunicationsInbox } from '@/lib/communications/permissions';
import { getThreadById, getInboxById, getThreadDetail, canUserAccessCommunicationThread } from '@/lib/communications/store';
import { buildMessageDraftContext, streamMessageDraft } from '@/lib/communications/message-draft';
import { consumeAiPromptQuota } from '@/lib/ai/store';
import { z } from 'zod';
export const runtime = 'nodejs';
export const maxDuration = 60;
const schema = z.object({ instruction: z.string().trim().max(2000).default(''), draft: z.string().max(6000).default(''), history: z.array(z.string().max(2000)).max(8).default([]) }).strict();
async function post(request, { params }) {
  const session = await getActiveStaffSession();
  if (!session) return Response.json({ error: 'Please sign in.' }, { status: 401 });
  const capabilities = await getStaffDashboardCapabilities(session.user);
  const permissions = getCommunicationsPermissions({ user: session.user, capabilities });
  if (!permissions.canWrite) return Response.json({ error: 'Write access required.' }, { status: 403 });
  const { threadId } = await params;
  const thread = await getThreadById(threadId);
  if (!thread) return Response.json({ error: 'Conversation not found.' }, { status: 404 });
  const inbox = await getInboxById(thread.inboxId);
  if (!canAccessCommunicationsInbox({ user: session.user, inbox }) || (!permissions.canManageInboxSettings && !await canUserAccessCommunicationThread({ threadId, userId: session.user.id, write: true }))) return Response.json({ error: 'Conversation access required.' }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Please shorten your request and try again.' }, { status: 400 });
  const quota = await consumeAiPromptQuota({ user: session.user });
  if (!quota.allowed) return Response.json({ error: 'You’ve used today’s AI messages. Try again tomorrow.' }, { status: 429 });
  const encoder = new TextEncoder();
  const stream = new ReadableStream({ async start(controller) {
    const emit = (type, data) => { if (!request.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify({ type, ...data })+'\n')); };
    try {
      const detail = await getThreadDetail(threadId, { markReadForStaff: false, includeContactTimeline: false });
      const context = await buildMessageDraftContext({ detail, user: session.user });
      await streamMessageDraft({ context, ...parsed.data, signal: request.signal, emit });
    } catch { emit('error', { message: 'Could not write that message. Please try again.' }); }
    finally { controller.close(); }
  } });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
}
export const POST = withPageAcl('/api/dashboard/communications/threads/[threadId]/draft', 'POST', post);
