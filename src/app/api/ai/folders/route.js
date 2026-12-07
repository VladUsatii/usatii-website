import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import { listAiChatFolders, manageAiChatFolder } from "@/lib/ai/store";

async function handle(request) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return Response.json({ error: "Authentication required." }, { status: 401 });
  if (!permissions.canReadHistory) return Response.json({ error: "AI access required." }, { status: 403 });
  try {
    if (request.method === "GET") return Response.json({ ok: true, ...await listAiChatFolders({ user: session.user }) });
    const payload = await request.json();
    const result = await manageAiChatFolder({ user: session.user, action: payload.action, folderId: payload.folderId, name: payload.name, conversationId: payload.conversationId });
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return Response.json({ error: error.status ? error.message : "Unable to update chat folders." }, { status: error.status || 500 });
  }
}

export const GET = withPageAcl("/api/ai/folders", "GET", handle);
export const POST = withPageAcl("/api/ai/folders", "POST", handle);
