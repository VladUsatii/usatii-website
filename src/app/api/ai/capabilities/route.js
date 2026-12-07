import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { buildAiToolContext } from "@/lib/ai/toolRegistry";
import { getAiRouteContext } from "@/lib/ai/routeContext";
import { getAiPromptQuota } from "@/lib/ai/store";

async function getHandler(request) {
  const { session, capabilities, permissions } = await getAiRouteContext(request);
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canAccess) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const toolContext = await buildAiToolContext({ user: session.user, capabilities });
  const promptQuota = await getAiPromptQuota({ user: session.user });
  return NextResponse.json({
    ok: true,
    permissions,
    promptQuota,
    availableTools: toolContext.availableTools,
    canReviewInstallers: toolContext.availableTools.includes("read_pm_digest"),
    domains: toolContext.domains,
    policy: {
      modelAccess: "openai_cost_bounded_paid",
      retentionDays: null,
      rawReasoningVisible: false,
      highRiskWritesRequireConfirmation: true,
      deletesRequireExplicitConfirmation: true,
      internetResearch: {
        enabled: toolContext.availableTools.includes("search_internet"),
        readOnly: true,
        maxRetentionDays: 20,
        claimLevelCitationsRequired: true,
      },
    },
  });
}

const aclOriginalGET = withApiMetrics("ai_capabilities_get", getHandler);

export const GET = withPageAcl("/api/ai/capabilities", "GET", aclOriginalGET);
