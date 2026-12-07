import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import { addQboTransactionNote } from "@/lib/qbo/store";

const noteSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  noteType: z.enum(["review", "accountant", "internal"]).optional(),
}).strict();

async function postHandler(request, { params }) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReviewApprovals) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const resolvedParams = await params;
  const id = String(resolvedParams?.id || "").trim();
  if (!id) return NextResponse.json({ error: "Transaction id is required." }, { status: 400 });

  const payload = await request.json().catch(() => null);
  const parsed = noteSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid note payload." }, { status: 400 });
  }

  try {
    const note = await addQboTransactionNote({
      transactionId: id,
      createdByUserId: session.user.id,
      ...parsed.data,
    });
    return NextResponse.json({ ok: true, note }, { status: 201 });
  } catch (error) {
    if (String(error?.code || "") === "QBO_TRANSACTION_NOT_FOUND") {
      return NextResponse.json({ error: "QuickBooks transaction not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to add QuickBooks transaction note." }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_accounting_transaction_note_post", postHandler);

export const POST = withPageAcl("/api/dashboard/accounting/transactions/[id]/notes", "POST", aclOriginalPOST);
