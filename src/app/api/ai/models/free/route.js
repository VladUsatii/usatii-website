import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getDefaultModelId, listVerifiedModels } from "@/lib/ai/modelRegistry";
import { getAiRouteContext } from "@/lib/ai/routeContext";

async function getHandler(request) {
  const { session, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canAccess) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  try {
    const models = await listVerifiedModels();
    return NextResponse.json({
      ok: true,
      defaultModelId: getDefaultModelId(),
      models,
    });
  } catch (error) {
    return NextResponse.json({
      ok: false,
      error: String(error?.message || "Unable to verify approved OpenAI models."),
      defaultModelId: getDefaultModelId(),
      models: [],
    }, { status: 503 });
  }
}

const aclOriginalGET = withApiMetrics("ai_models_free_get", getHandler);

export const GET = withPageAcl("/api/ai/models/free", "GET", aclOriginalGET);
