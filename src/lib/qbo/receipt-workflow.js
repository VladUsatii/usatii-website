import "server-only";
import { queueQboApprovalAction, recordQboReceiptEvidence } from "@/lib/qbo/store";

export async function submitQboReceiptForApproval({ transactionId, uploaded, actorUserId }) {
  const result = await recordQboReceiptEvidence({
    transactionId,
    file: uploaded,
    uploadedByUserId: actorUserId,
    uploadToQuickBooksStatus: "queued_for_approval",
  });
  const approval = await queueQboApprovalAction({
    realmId: result.receipt.realmId,
    entityType: result.receipt.entityType,
    qboId: result.receipt.qboId,
    actionType: "attach_receipt",
    riskLevel: "normal",
    summary: `Attach receipt ${result.receipt.fileName} to ${result.receipt.entityType} ${result.receipt.qboId}.`,
    requestedByUserId: actorUserId,
    requestPayload: {
      receiptEvidenceId: result.receipt.id,
      blobPathname: result.receipt.blobPathname,
      contentType: result.receipt.contentType,
      sizeBytes: result.receipt.sizeBytes,
      directWriteback: false,
    },
  });
  return { ...result, approval };
}
