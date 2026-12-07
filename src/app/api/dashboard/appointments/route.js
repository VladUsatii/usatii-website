import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { getStaffDashboardCapabilities } from "@/lib/staff-users";
import { NextResponse } from "next/server";

import { getActiveStaffSession } from "@/lib/staff-session";
import { enrichAppointmentForViewer } from "@/lib/appointments-dashboard-insights";
import {
  listDashboardAppointmentCandidates,
  getDashboardAppointmentsByIds,
  getDashboardAppointmentsRevision,
} from "@/lib/appointments-store";

const PRIORITY_TIER_SET = new Set(["high", "medium", "low"]);

function normalizeLimit(value) {
  const parsed = Number.parseInt(String(value || ""), 10);
  if (!Number.isFinite(parsed)) return 20;
  return Math.min(100, Math.max(1, parsed));
}

function normalizePriorityTier(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  return PRIORITY_TIER_SET.has(normalized) ? normalized : "";
}

function encodeCursor(payload) {
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

function decodeCursor(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    return {
      sort: String(parsed.sort || ""),
      value: String(parsed.value || ""),
      id: String(parsed.id || ""),
    };
  } catch {
    return null;
  }
}

function cursorValueForSort(item, sort) {
  if (sort === "scheduled_asc" || sort === "scheduled_desc") {
    return String(item?.scheduledStartAtUtc || "");
  }
  return String(item?.submittedAt || "");
}

function findStartIndex(items, cursor, sort) {
  if (!cursor) return 0;
  if (cursor.sort && cursor.sort !== sort) return 0;
  const index = items.findIndex(
    (item) => String(item?.id || "") === cursor.id && cursorValueForSort(item, sort) === cursor.value,
  );
  if (index < 0) return 0;
  return index + 1;
}

async function getHandler(request) {
  const session = await getActiveStaffSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  const capabilities = await getStaffDashboardCapabilities(session.user);
  if (!capabilities.canReadMarketing) return NextResponse.json({ error: "Marketing read access is required." }, { status: 403 });


  const params = request.nextUrl.searchParams;
  const limit = normalizeLimit(params.get("limit"));
  const priorityTier = normalizePriorityTier(params.get("priorityTier"));
  const viewerRole = String(session.user.role || "employee").toLowerCase();
  const canReadSensitive = viewerRole === "admin" || viewerRole === "employee";
  const revision = await getDashboardAppointmentsRevision();
  const etag = `"${revision}"`;
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, {
      status: 304,
      headers: { ETag: etag, "Cache-Control": "private, no-cache" },
    });
  }

  const dashboardResult = await listDashboardAppointmentCandidates({
    status: params.get("status"),
    serviceCategory: params.get("serviceCategory"),
    helpTopic: params.get("helpTopic"),
    fromDate: params.get("fromDate"),
    toDate: params.get("toDate"),
    q: params.get("q"),
    sort: params.get("sort"),
    allowSensitiveSearch: canReadSensitive,
  });

  const now = new Date();
  let enriched = dashboardResult.appointments.map((appointment) =>
    enrichAppointmentForViewer({
      appointment,
      viewerRole,
      sameSlotLoad: Number(dashboardResult.slotLoadByStart[appointment.scheduledStartAtUtc] || 0),
      now,
    }),
  );

  if (priorityTier) {
    enriched = enriched.filter((appointment) => appointment.insights?.priorityTier === priorityTier);
  }

  const summary = {
    total: enriched.length,
    pending: enriched.filter((appointment) => appointment.status === "pending").length,
    confirmed: enriched.filter((appointment) => appointment.status === "confirmed").length,
    highPriority: enriched.filter((appointment) => appointment.insights?.priorityTier === "high").length,
  };

  const cursor = decodeCursor(params.get("cursor"));
  const startIndex = findStartIndex(enriched, cursor, dashboardResult.sort);
  const candidateItems = enriched.slice(startIndex, startIndex + limit);
  const hasNextPage = startIndex + limit < enriched.length;
  const tail = candidateItems[candidateItems.length - 1];
  const nextCursor = hasNextPage && tail
    ? encodeCursor({
        sort: dashboardResult.sort,
        value: cursorValueForSort(tail, dashboardResult.sort),
        id: tail.id,
      })
    : null;
  const fullRows = await getDashboardAppointmentsByIds(candidateItems.map((item) => item.id));
  const fullById = new Map(fullRows.map((item) => [item.id, item]));
  const items = candidateItems.map((item) => ({
    ...(fullById.get(item.id) || item),
    insights: item.insights,
  }));

  return NextResponse.json({
    ok: true,
    items,
    nextCursor,
    summary,
    meta: {
      limit,
      sort: dashboardResult.sort,
    },
  }, {
    headers: { ETag: etag, "Cache-Control": "private, no-cache" },
  });
}

const aclOriginalGET = getHandler;

export const GET = withPageAcl("/api/dashboard/appointments", "GET", aclOriginalGET);
