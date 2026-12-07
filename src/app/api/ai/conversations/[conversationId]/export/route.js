import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { exportConversationMarkdown } from "@/lib/ai/exportService";
import { getAiRouteContext } from "@/lib/ai/routeContext";

async function postHandler(_request, context) {
  const { session, permissions } = await getAiRouteContext(_request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canExport) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  const params = await context?.params;
  const exported = await exportConversationMarkdown({
    user: session.user,
    conversationId: params?.conversationId,
  });
  if (!exported) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return new Response(exported.body, {
    headers: {
      "Content-Type": exported.contentType,
      "Content-Disposition": `attachment; filename="${exported.filename}"`,
    },
  });
}

const aclOriginalPOST = withApiMetrics("ai_conversation_export_post", postHandler);

export const POST = withPageAcl("/api/ai/conversations/[conversationId]/export", "POST", aclOriginalPOST);
