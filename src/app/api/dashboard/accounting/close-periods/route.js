import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { listQboClosePeriods, upsertQboClosePeriod } from "@/lib/qbo/store";

const CLOSE_PERIOD_STATUSES = new Set(["closed", "reviewing", "reopened", "open"]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value) {
  const text = String(value || "").trim();
  if (!DATE_RE.test(text)) return null;
  const date = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) return null;
  return text;
}

function validatePayload(payload = {}) {
  const periodStart = parseDate(payload.periodStart);
  const periodEnd = parseDate(payload.periodEnd);
  if (!periodStart || !periodEnd) return { error: "Period start and end must be YYYY-MM-DD dates." };
  if (periodStart > periodEnd) return { error: "Period start must be before or equal to period end." };
  const status = String(payload.status || "closed").trim().toLowerCase();
  if (!CLOSE_PERIOD_STATUSES.has(status)) return { error: "Unsupported close-period status." };
  return { periodStart, periodEnd, status };
}

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReviewApprovals) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const limit = Math.max(1, Math.min(50, Number(request.nextUrl.searchParams.get("limit")) || 12));
  const periods = await listQboClosePeriods({ limit });
  return NextResponse.json({ ok: true, periods });
}

async function postHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canApproveWriteback) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const payload = await request.json().catch(() => ({}));
  const validated = validatePayload(payload);
  if (validated.error) return NextResponse.json({ error: validated.error }, { status: 400 });

  const period = await upsertQboClosePeriod({
    periodStart: validated.periodStart,
    periodEnd: validated.periodEnd,
    status: validated.status,
    closedByUserId: session.user.id,
    exceptionsRemaining: payload.exceptionsRemaining,
    reportSnapshotIds: Array.isArray(payload.reportSnapshotIds) ? payload.reportSnapshotIds : [],
    notes: payload.notes,
  });

  return NextResponse.json({ ok: true, period }, { status: 201 });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_close_periods_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_accounting_close_periods_post", postHandler);

export const GET = withPageAcl("/api/dashboard/accounting/close-periods", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/accounting/close-periods", "POST", aclOriginalPOST);
