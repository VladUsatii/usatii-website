import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { listQboExceptionMatches, updateQboExceptionMatchReview } from "@/lib/qbo/store";

const reviewSchema = z.object({
  ruleId: z.string().trim().min(1).max(40),
  transactionId: z.string().trim().min(1).max(40),
  status: z.enum(["pending", "resolved", "rejected", "sent_to_accountant"]),
  note: z.string().trim().max(1000).optional(),
});

async function getHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReviewApprovals) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const limit = Math.max(1, Math.min(200, Number(request.nextUrl.searchParams.get("limit")) || 40));
  const status = request.nextUrl.searchParams.get("status") || "open";
  const matches = await listQboExceptionMatches({ limit, status });
  return NextResponse.json({ ok: true, matches });
}

async function postHandler(request) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReviewApprovals) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const payload = await request.json().catch(() => null);
  const parsed = reviewSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid exception review payload." }, { status: 400 });
  }

  const review = await updateQboExceptionMatchReview({
    ...parsed.data,
    reviewedByUserId: session.user.id,
  });
  return NextResponse.json({ ok: true, review });
}

const aclOriginalGET = withApiMetrics("dashboard_accounting_exception_matches_get", getHandler);
const aclOriginalPOST = withApiMetrics("dashboard_accounting_exception_matches_post", postHandler);

export const GET = withPageAcl("/api/dashboard/accounting/exception-matches", "GET", aclOriginalGET);

export const POST = withPageAcl("/api/dashboard/accounting/exception-matches", "POST", aclOriginalPOST);
