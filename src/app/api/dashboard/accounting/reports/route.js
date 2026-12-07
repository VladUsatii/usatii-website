import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { QBO_DASHBOARD_REPORT_TYPES, QBO_REPORT_TYPES } from "@/lib/qbo/constants";
import { refreshQboReports } from "@/lib/qbo/client";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import {
  createQboSyncRun,
  getLatestQboConnection,
  listQboReportSnapshots,
  readAccountingReport,
  recordQboAuditEvent,
} from "@/lib/qbo/store";

function cleanReportTypes(value) {
  const requested = Array.isArray(value) ? value.map(String) : [];
  const selected = requested.filter((reportName) => QBO_REPORT_TYPES.includes(reportName));
  return selected.length ? selected : QBO_DASHBOARD_REPORT_TYPES;
}

function isIsoDate(value) {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

function yearToDateRange() {
  const now = new Date();
  const year = now.getUTCFullYear();
  return {
    startDate: `${year}-01-01`,
    endDate: now.toISOString().slice(0, 10),
  };
}

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canView) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const id = new URL(request.url).searchParams.get("id");
  if (id) {
    const report = await readAccountingReport(id);
    return NextResponse.json(report || { error: "Report unavailable." }, { status: report ? 200 : 404 });
  }
  const history = new URL(request.url).searchParams.get("history");
  if (history && !QBO_REPORT_TYPES.includes(history)) return NextResponse.json({error:"Unknown report."},{status:400});
  const reportSnapshots = await listQboReportSnapshots(history ? {latestOnly:false,reportTypes:[history],limit:50} : { latestOnly: true });
  return NextResponse.json({ ok: true, reportSnapshots });
}

async function postHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canRunSync) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const connection = await getLatestQboConnection();
  if (!connection || connection.status !== "connected") {
    return NextResponse.json({ error: "QuickBooks is not connected." }, { status: 409 });
  }

  const payload = await request.json().catch(() => ({}));
  const range = yearToDateRange();
  const requestedReportTypes = Array.isArray(payload?.reportTypes) ? payload.reportTypes.map(String) : [];
  const invalidReportTypes = requestedReportTypes.filter((reportName) => !QBO_REPORT_TYPES.includes(reportName));
  if (invalidReportTypes.length) {
    return NextResponse.json({
      error: `Unsupported QuickBooks report types: ${invalidReportTypes.join(", ")}.`,
    }, { status: 400 });
  }
  const reportTypes = cleanReportTypes(payload?.reportTypes);
  const accountingMethod = String(payload?.accountingMethod || "Accrual").trim().toLowerCase() === "cash" ? "Cash" : "Accrual";
  const startDate = String(payload?.startDate || range.startDate).slice(0, 10);
  const endDate = String(payload?.endDate || range.endDate).slice(0, 10);
  if (!isIsoDate(startDate) || !isIsoDate(endDate) || startDate > endDate) {
    return NextResponse.json({
      error: "QuickBooks report dates must be valid YYYY-MM-DD values with startDate on or before endDate.",
    }, { status: 400 });
  }
  const executeNow = payload?.executeNow !== false;

  const run = await createQboSyncRun({
    realmId: connection.realmId,
    jobType: "qbo.reportRefresh",
    status: executeNow ? "running" : "pending",
    entityTypes: reportTypes,
    requestedByUserId: session.user.id,
    source: "manual",
    metadata: { startDate, endDate, accountingMethod, queuedOnly: !executeNow,
      reportKey: JSON.stringify([startDate, endDate, accountingMethod, [...new Set(reportTypes)].sort()]),
    },
  });
  if (run.reused) return NextResponse.json({ ok: true, queued: true, run }, { status: 202 });
  if (!executeNow) {
    await recordQboAuditEvent({
      actorUserId: session.user.id,
      action: "qbo.report_refresh_queue",
      realmId: connection.realmId,
      metadata: { reportTypes, startDate, endDate, accountingMethod },
    });
    return NextResponse.json({ ok: true, queued: true, run }, { status: 202 });
  }

  const result = await refreshQboReports({
    runId: run.id,
    actorUserId: session.user.id,
    reportTypes,
    startDate,
    endDate,
    accountingMethod,
    source: "manual",
  });

  return NextResponse.json({ ok: true, run: result.run, reportSnapshots: result.snapshots }, { status: 200 });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_reports_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_accounting_reports_post", postHandler);

export const GET = withPageAcl("/api/dashboard/accounting/reports", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/accounting/reports", "POST", aclOriginalPOST);
