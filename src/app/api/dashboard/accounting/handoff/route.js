import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { buildQboAccountantHandoffCsv, recordQboAuditEvent } from "@/lib/qbo/store";

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReviewApprovals) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const limit = Math.max(1, Math.min(10000, Number(request.nextUrl.searchParams.get("limit")) || 5000));
  const csv = await buildQboAccountantHandoffCsv({ limit });
  await recordQboAuditEvent({
    actorUserId: session.user.id,
    action: "qbo.accountant_handoff_export",
    metadata: { limit },
  });

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="rebuildit-quickbooks-close-packet-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_handoff_get", getHandler);

export const GET = withPageAcl("/api/dashboard/accounting/handoff", "GET", aclOriginalGET);
