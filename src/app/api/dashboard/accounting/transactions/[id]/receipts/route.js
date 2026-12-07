import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { NextResponse } from "next/server";
import { head } from "@/lib/blob-storage";
import { withApiMetrics } from "@/lib/api-metrics";
import { getQboRouteContext } from "@/lib/qbo/route-context";
import {
  isSupportedQboReceiptContentType,
  uploadQboReceiptToVercelBlob,
  validateQboReceiptFile,
} from "@/lib/qbo/receipts";
import { submitQboReceiptForApproval } from "@/lib/qbo/receipt-workflow";

async function postHandler(request, { params }) {
  const { session, permissions } = await getQboRouteContext();
  if (!session) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!permissions.canReviewApprovals) return NextResponse.json({ error: "Forbidden." }, { status: 403 });

  const resolvedParams = await params;
  const id = String(resolvedParams?.id || "").trim();
  if (!id) return NextResponse.json({ error: "Transaction id is required." }, { status: 400 });

  try {
    let uploaded;
    if (String(request.headers.get("content-type") || "").includes("application/json")) {
      const body = await request.json().catch(() => ({}));
      const pathname = String(body?.blob?.pathname || "").trim();
      if (!pathname.startsWith("accounting-receipts/")) {
        return NextResponse.json({ error: "Invalid receipt blob path." }, { status: 400 });
      }
      const blob = await head(pathname);
      const claimedSize = Number(body?.sizeBytes || 0);
      if (!blob?.url || !Number.isFinite(blob.size) || blob.size <= 0 || blob.size > 15 * 1024 * 1024) {
        return NextResponse.json({ error: "Invalid receipt blob." }, { status: 400 });
      }
      if (claimedSize && claimedSize !== blob.size) {
        return NextResponse.json({ error: "Receipt size verification failed." }, { status: 400 });
      }
      const contentType = blob.contentType || String(body?.contentType || "");
      if (!isSupportedQboReceiptContentType(contentType)) {
        return NextResponse.json({ error: "Receipt file type is not supported by QuickBooks." }, { status: 400 });
      }
      uploaded = {
        url: blob.url,
        pathname: blob.pathname || pathname,
        fileName: String(body?.fileName || pathname.split("/").pop() || "receipt.bin"),
        contentType,
        sizeBytes: blob.size,
        uploadedAt: blob.uploadedAt || new Date().toISOString(),
      };
    } else {
      const formData = await request.formData().catch(() => null);
      const file = formData?.get("file");
      const validation = validateQboReceiptFile(file);
      if (!validation.ok) {
        return NextResponse.json({ error: validation.message }, { status: validation.status });
      }
      uploaded = await uploadQboReceiptToVercelBlob(file);
    }
    const result = await submitQboReceiptForApproval({ transactionId: id, uploaded, actorUserId: session.user.id });

    return NextResponse.json({
      ok: true,
      receipt: result.receipt,
      transaction: result.transaction,
      approval: result.approval,
    }, { status: 201 });
  } catch (error) {
    if (String(error?.code || "") === "BLOB_NOT_CONFIGURED") {
      return NextResponse.json(
        { error: "Accounting receipt uploads are unavailable until BLOB_READ_WRITE_TOKEN is configured." },
        { status: 503 },
      );
    }
    if (String(error?.code || "") === "QBO_TRANSACTION_NOT_FOUND") {
      return NextResponse.json({ error: "QuickBooks transaction not found." }, { status: 404 });
    }
    return NextResponse.json({ error: "Unable to upload accounting receipt." }, { status: 500 });
  }
}

const aclOriginalPOST = withApiMetrics("dashboard_accounting_transaction_receipt_post", postHandler);

export const POST = withPageAcl("/api/dashboard/accounting/transactions/[id]/receipts", "POST", aclOriginalPOST);
