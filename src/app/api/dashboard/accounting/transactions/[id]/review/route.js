import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { updateQboTransactionReview } from "@/lib/qbo/store";

const reviewSchema = z
  .object({
    receiptStatus: z.enum(["unknown", "not_required", "attached", "missing", "required", "waived"]).optional(),
    approvalStatus: z.enum(["none", "pending", "required", "approved", "rejected"]).optional(),
    suspiciousStatus: z.enum(["not_reviewed", "not_flagged", "needs_review", "flagged", "cleared"]).optional(),
    missingDataStatus: z.enum(["not_reviewed", "complete", "needs_review", "missing", "cleared"]).optional(),
    localProjectId: z.string().trim().max(160).optional(),
  })
  .strict();

async function patchHandler(request, { params }) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReviewApprovals) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const resolvedParams = await params;
  const id = String(resolvedParams?.id || "").trim();
  if (!id) return NextResponse.json({ error: "Transaction id is required." }, { status: 400 });

  const payload = await request.json().catch(() => null);
  const parsed = reviewSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid review payload." }, { status: 400 });
  }

  try {
    const transaction = await updateQboTransactionReview({
      id,
      actorUserId: session.user.id,
      ...parsed.data,
    });
    return NextResponse.json({ ok: true, transaction });
  } catch (error) {
    if (String(error?.code || "") === "QBO_TRANSACTION_NOT_FOUND") {
      return NextResponse.json({ error: "QuickBooks transaction not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to update QuickBooks transaction review." }, { status: 500 });
  }
}

const aclOriginalPATCH = withApiMetrics("dashboard_accounting_transaction_review_patch", patchHandler);

export const PATCH = withPageAcl("/api/dashboard/accounting/transactions/[id]/review", "PATCH", aclOriginalPATCH);
