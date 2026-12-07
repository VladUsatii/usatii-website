import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { withApiMetrics } from "@/lib/api-metrics";
import { executeQboApprovedAction } from "@/lib/qbo/client";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { getQboApprovalAction } from "@/lib/qbo/store";
import { qboApprovalPeriodRisk, qboApprovalPeriodError } from "@/lib/qbo/approval-period";

async function postHandler(_request, { params }) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canApproveWriteback) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const resolvedParams = await params;
  const id = String(resolvedParams?.id || "").trim();
  if (!id) return NextResponse.json({ error: "Approval id is required." }, { status: 400 });

  try {
    const action = await getQboApprovalAction({ id });
    if (!action) return NextResponse.json({ error: "QuickBooks approval action not found." }, { status: 404 });
    if (action.status !== "approved") {
      return NextResponse.json({ error: "QuickBooks action must be approved before execution." }, { status: 409 });
    }
    const periodRisk = await qboApprovalPeriodRisk(action);
    const periodError = qboApprovalPeriodError(action, periodRisk);
    if (periodError) return NextResponse.json({ error: periodError, periodRisk }, { status: 400 });

    const result = await executeQboApprovedAction({
      approvalId: id,
      actorUserId: session.user.id,
    });
    return NextResponse.json({
      ok: true,
      action: result.action,
      createdEntity: result.createdEntity,
      receipt: result.receipt,
      qboAttachableId: result.qboAttachableId,
      updatedEntity: result.updatedEntity,
      deletedEntity: result.deletedEntity,
      deleteMode: result.deleteMode,
      voidedEntity: result.voidedEntity,
      voidMode: result.voidMode,
      sentEntity: result.sentEntity,
      sendTo: result.sendTo,
    });
  } catch (error) {
    const code = String(error?.code || "");
    if (code === "QBO_APPROVAL_NOT_FOUND") {
      return NextResponse.json({ error: "QuickBooks approval action not found." }, { status: 404 });
    }
    if (code === "QBO_APPROVAL_NOT_APPROVED") {
      return NextResponse.json({ error: "QuickBooks action must be approved before execution." }, { status: 409 });
    }
    if (code === "QBO_APPROVAL_ALREADY_CLAIMED") {
      return NextResponse.json({ error: "QuickBooks action is already executing or has finished." }, { status: 409 });
    }
    if (code === "QBO_APPROVAL_REALM_CHANGED") {
      return NextResponse.json({ error: "The connected QuickBooks company changed after this action was approved." }, { status: 409 });
    }
    if (code === "QBO_APPROVAL_UNSUPPORTED_ACTION") {
      return NextResponse.json({ error: "This QuickBooks action type is not executable yet." }, { status: 400 });
    }
    if (code === "QBO_APPROVAL_UNSUPPORTED_CREATE") {
      return NextResponse.json({ error: "This QuickBooks entity type cannot be created by this executor." }, { status: 400 });
    }
    if (code === "QBO_APPROVAL_INVALID_CREATE") {
      return NextResponse.json({ error: "Approved QuickBooks create action is missing a valid new-entity payload." }, { status: 400 });
    }
    if (code === "QBO_APPROVAL_INVALID_UPDATE" || code === "QBO_APPROVAL_MISSING_SYNC_TOKEN") {
      return NextResponse.json({ error: "Approved QuickBooks update is missing required patch or SyncToken data." }, { status: 400 });
    }
    if (code === "QBO_APPROVAL_UNSUPPORTED_ENTITY") {
      return NextResponse.json({ error: "This QuickBooks entity type cannot be updated by this executor." }, { status: 400 });
    }
    if (code === "QBO_APPROVAL_TARGET_MISSING") {
      return NextResponse.json({ error: "Approved QuickBooks action is missing target metadata." }, { status: 400 });
    }
    if (code === "QBO_APPROVAL_UNSUPPORTED_DELETE") {
      return NextResponse.json({ error: "This QuickBooks entity type cannot be deleted by this executor." }, { status: 400 });
    }
    if (code === "QBO_APPROVAL_UNSUPPORTED_VOID") {
      return NextResponse.json({ error: "This QuickBooks entity type cannot be voided by this executor." }, { status: 400 });
    }
    if (code === "QBO_APPROVAL_UNSUPPORTED_SEND") {
      return NextResponse.json({ error: "This QuickBooks entity type cannot be sent by this executor." }, { status: 400 });
    }
    if (code === "QBO_APPROVAL_MISSING_SEND_TO") {
      return NextResponse.json({ error: "Approved QuickBooks send action is missing a valid recipient email." }, { status: 400 });
    }
    if (code === "QBO_APPROVAL_TARGET_MISMATCH") {
      return NextResponse.json({ error: "Approved update target does not match the QuickBooks action." }, { status: 409 });
    }
    if (code === "QBO_RAW_ENTITY_NOT_FOUND") {
      return NextResponse.json({ error: "Mirrored QuickBooks entity was not found for this approved update." }, { status: 404 });
    }
    if (code === "QBO_APPROVAL_STALE_SYNC_TOKEN") {
      return NextResponse.json({ error: "QuickBooks entity changed after approval. Refresh the mirror and queue a new action." }, { status: 409 });
    }
    if (code === "QBO_RECEIPT_NOT_FOUND") {
      return NextResponse.json({ error: "QuickBooks receipt evidence not found." }, { status: 404 });
    }
    if (code === "QBO_APPROVAL_RECEIPT_MISMATCH") {
      return NextResponse.json({ error: "Receipt evidence does not match the approved action." }, { status: 409 });
    }
    return NextResponse.json({ error: "Unable to execute QuickBooks approved action." }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_accounting_approval_execute_post", postHandler);

export const POST = withPageAcl("/api/dashboard/accounting/approvals/[id]/execute", "POST", aclOriginalPOST);
