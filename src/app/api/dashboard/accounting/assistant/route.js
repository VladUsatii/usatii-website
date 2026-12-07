import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { buildQboAccountingBriefing } from "@/lib/qbo/assistant";
import { verifyQboAssistantSnapshot } from "@/lib/qbo/assistant-snapshot-signature";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { getQboDashboardSnapshot, recordQboAuditEvent } from "@/lib/qbo/store";

function safeBriefingSnapshot(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length > 100_000) return null;
    return JSON.parse(serialized);
  } catch {
    return null;
  }
}

async function postHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const payload = await request.json().catch(() => ({}));
  const question = String(payload?.question || "What should be cleaned up before close?").slice(0, 500);
  const suppliedSnapshot = safeBriefingSnapshot(payload?.snapshot);
  const snapshot = suppliedSnapshot && verifyQboAssistantSnapshot(suppliedSnapshot, payload?.snapshotSignature)
    ? suppliedSnapshot
    : await getQboDashboardSnapshot();
  const briefing = buildQboAccountingBriefing({ snapshot, question });
  await recordQboAuditEvent({
    actorUserId: session.user.id,
    action: "qbo.assistant_briefing",
    metadata: {
      topic: briefing.topic,
      question: briefing.question,
      signalSummary: briefing.signals,
      directWriteback: false,
    },
  });
  return NextResponse.json({ ok: true, briefing });
}

const aclOriginalPOST = withApiMetrics("dashboard_accounting_assistant_post", postHandler);

export const POST = withPageAcl("/api/dashboard/accounting/assistant", "POST", aclOriginalPOST);
