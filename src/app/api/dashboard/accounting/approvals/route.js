import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { QBO_APPROVAL_ACTION_TYPES } from "@/lib/qbo/constants";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import {
  decideQboApprovalAction,
  getQboApprovalQueueSnapshot,
  getQboTransactionPeriodRisk,
  queueQboApprovalAction,
} from "@/lib/qbo/store";

const TARGETED_ACTION_TYPES = new Set(["update", "delete", "void", "send", "email", "attach_receipt"]);
const SYNC_TOKEN_ACTION_TYPES = new Set(["update", "delete", "void"]);
const PERIOD_RESTRICTED_ACTION_TYPES = new Set(["update", "delete", "void"]);

function isObject(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function approvalRequestError(payload = {}) {
  const actionType = String(payload?.actionType || "update").trim();
  if(actionType === "review_receipt") return "Receipt reviews are created by receipt submissions.";
  if (!QBO_APPROVAL_ACTION_TYPES.includes(actionType)) {
    return "Unsupported QuickBooks approval action type.";
  }
  if ((TARGETED_ACTION_TYPES.has(actionType) || actionType === "create") && !String(payload?.entityType || "").trim()) {
    return "QuickBooks entity type is required for this approval action.";
  }
  if (TARGETED_ACTION_TYPES.has(actionType) && !String(payload?.qboId || "").trim()) {
    return "QuickBooks entity type and id are required for this approval action.";
  }
  const requestPayload = isObject(payload?.requestPayload) ? payload.requestPayload : {};
  if (actionType === "create") {
    const proposed = requestPayload.proposed || requestPayload.proposedPayload || requestPayload.create || requestPayload.payload;
    if (!isObject(proposed) || !Object.keys(proposed).length) {
      return "Approved QuickBooks creates require a new-entity payload object.";
    }
    if (proposed.Id || proposed.SyncToken) {
      return "QuickBooks create payloads must not include Id or SyncToken.";
    }
  }
  if (actionType === "update") {
    const proposed = requestPayload.proposed || requestPayload.proposedPayload || requestPayload.patch || requestPayload.update;
    if (!isObject(proposed) || !Object.keys(proposed).length) {
      return "Approved QuickBooks updates require a proposed patch object.";
    }
  }
  if (SYNC_TOKEN_ACTION_TYPES.has(actionType)) {
    const syncToken = requestPayload.syncToken || requestPayload.before?.SyncToken || requestPayload.proposed?.SyncToken;
    if (!String(syncToken || "").trim()) {
      return "QuickBooks SyncToken is required for update, delete, and void approval actions.";
    }
  }
  return "";
}

function periodRiskError({ periodRisk, riskLevel, requestPayload }) {
  if (!periodRisk?.closedPeriod && !periodRisk?.oldUnresolved) return "";
  if (String(riskLevel || "").trim().toLowerCase() !== "high") {
    return "Closed-period or old-period QuickBooks changes must be queued as high risk.";
  }
  if (!requestPayload?.periodRiskAcknowledged) {
    return "Closed-period or old-period QuickBooks changes require explicit reviewer acknowledgement.";
  }
  return "";
}

async function getHandler() {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReviewApprovals) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const snapshot = await getQboApprovalQueueSnapshot();
  return NextResponse.json({
    ok: true,
    permissions,
    pendingApprovals: snapshot.pendingApprovals,
    approvalStatusCounts: snapshot.approvalStatusCounts,
  });
}

async function postHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const payload = await request.json().catch(() => ({}));
  const mode = String(payload?.mode || "queue").trim().toLowerCase();

  if (mode === "decide") {
    if (!permissions.canApproveWriteback) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    const action = await decideQboApprovalAction({
      id: payload?.id,
      status: payload?.status,
      reviewedByUserId: session.user.id,
      resultPayload: {
        reviewerNote: String(payload?.reviewerNote || "").slice(0, 1000),
        directWriteback: false,
      },
    });
    if (!action) return NextResponse.json({ error: "QuickBooks approval is no longer pending." }, { status: 409 });
    return NextResponse.json({ ok: true, action });
  }

  if (!permissions.canReviewApprovals) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  const validationError = approvalRequestError(payload);
  if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });
  const requestPayload = isObject(payload?.requestPayload) ? payload.requestPayload : {};
  const periodRisk = PERIOD_RESTRICTED_ACTION_TYPES.has(payload?.actionType)
    ? await getQboTransactionPeriodRisk({
      realmId: payload?.realmId || "",
      entityType: payload?.entityType,
      qboId: payload?.qboId,
    })
    : null;
  const riskError = periodRiskError({ periodRisk, riskLevel: payload?.riskLevel, requestPayload });
  if (riskError) return NextResponse.json({ error: riskError, periodRisk }, { status: 400 });
  const action = await queueQboApprovalAction({
    realmId: payload?.realmId || null,
    entityType: payload?.entityType || null,
    qboId: payload?.qboId || null,
    actionType: payload?.actionType || "update",
    riskLevel: payload?.riskLevel || "normal",
    summary: payload?.summary || "QuickBooks write-back pending review.",
    requestedByUserId: session.user.id,
    requestPayload: periodRisk?.closedPeriod || periodRisk?.oldUnresolved
      ? { ...requestPayload, periodRisk }
      : requestPayload,
  });
  return NextResponse.json({ ok: true, action }, { status: 201 });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_approvals_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_accounting_approvals_post", postHandler);

export const GET = withPageAcl("/api/dashboard/accounting/approvals", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/accounting/approvals", "POST", aclOriginalPOST);
