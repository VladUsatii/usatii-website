import { z } from 'zod';
import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { addPlaylistRecordingSchema } from '@/lib/sales/model';
import { addSalesPlaylistRecording, getSalesPlaylist } from '@/lib/sales/store';
import { readSalesBody, salesActor, salesHandler } from '@/lib/sales/api';

export const POST = withPageAcl('/api/dashboard/sales/playlists/[playlistId]/recordings', 'POST', salesHandler(async (request, context) => {
  const actor = salesActor({ write: true });
  const { playlistId } = await context.params;
  if (!z.uuid().safeParse(playlistId).success) return Response.json({ error: 'Invalid playlist id.' }, { status: 400 });
  const input = addPlaylistRecordingSchema.parse(await readSalesBody(request));
  if (!await addSalesPlaylistRecording(playlistId, input.recordingId, actor.id)) return Response.json({ error: 'Playlist or recording not found.' }, { status: 404 });
  return Response.json({ added: true });
}));

export const GET = withPageAcl('/api/dashboard/sales/playlists/[playlistId]/recordings', 'GET', salesHandler(async (_request, context) => {
  salesActor();
  const { playlistId } = await context.params;
  if (!z.uuid().safeParse(playlistId).success) return Response.json({ error: 'Invalid playlist id.' }, { status: 400 });
  const playlist = await getSalesPlaylist(playlistId);
  return playlist ? Response.json({ playlist }) : Response.json({ error: 'Playlist not found.' }, { status: 404 });
}));
