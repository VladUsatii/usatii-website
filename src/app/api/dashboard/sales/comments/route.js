import { z } from 'zod';
import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { createSalesCommentSchema } from '@/lib/sales/model';
import { createSalesComment, listSalesCommentThreads, markSalesCommentsRead } from '@/lib/sales/store';
import { readSalesBody, salesActor, salesHandler } from '@/lib/sales/api';

export const GET = withPageAcl('/api/dashboard/sales/comments', 'GET', salesHandler(async request => {
  const actor = salesActor();
  const recordingId = new URL(request.url).searchParams.get('recordingId') || '';
  if (recordingId && !z.uuid().safeParse(recordingId).success) return Response.json({ error: 'Invalid recording id.' }, { status: 400 });
  return Response.json({ threads: await listSalesCommentThreads(actor.id, recordingId) });
}));

export const POST = withPageAcl('/api/dashboard/sales/comments', 'POST', salesHandler(async request => {
  const actor = salesActor({ write: true });
  const input = createSalesCommentSchema.parse(await readSalesBody(request));
  const comment = await createSalesComment(input, actor.id);
  if (!comment) return Response.json({ error: 'Recording not found.' }, { status: 404 });
  await markSalesCommentsRead(actor.id, input.recordingId);
  return Response.json({ comment }, { status: 201 });
}));

export const PATCH = withPageAcl('/api/dashboard/sales/comments', 'PATCH', salesHandler(async request => {
  const actor = salesActor();
  const input = z.object({ recordingId: z.uuid().optional() }).strict().parse(await readSalesBody(request));
  await markSalesCommentsRead(actor.id, input.recordingId || '');
  return Response.json({ read: true });
}));
