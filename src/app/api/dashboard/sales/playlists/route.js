import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { createPlaylistSchema } from '@/lib/sales/model';
import { createSalesPlaylist, listSalesPlaylists } from '@/lib/sales/store';
import { readSalesBody, salesActor, salesHandler } from '@/lib/sales/api';

export const GET = withPageAcl('/api/dashboard/sales/playlists', 'GET', salesHandler(async () => {
  salesActor();
  return Response.json({ playlists: await listSalesPlaylists() });
}));

export const POST = withPageAcl('/api/dashboard/sales/playlists', 'POST', salesHandler(async request => {
  const actor = salesActor({ write: true });
  const input = createPlaylistSchema.parse(await readSalesBody(request));
  return Response.json({ playlist: await createSalesPlaylist(input, actor.id) }, { status: 201 });
}));
