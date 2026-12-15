import "server-only";
import { randomUUID } from "node:crypto";
import { neon } from "@/lib/database";
import { playgroundContext } from "@/lib/playground/context";
import { agreementPayPalRequest } from "./portal/paypal.js";
import { sendAgreementInvoice } from "./agreement-invoice.js";

// Only explicit staff requests can bill a saved estimate directly. A later
// signature on the same estimate must not create a second payment request.
export async function deliverAgreementInvoice(customerId, entryId, {retry = false, manual = null} = {}) {
  if (playgroundContext()?.mode === "playground") return null;
  const sql = neon();
  const claim = randomUUID();
  const [entry] = await sql`UPDATE customer_entries e SET metadata=jsonb_set(e.metadata,'{paypalInvoice}',
    COALESCE(e.metadata->'paypalInvoice','{}'::jsonb) || jsonb_build_object('status','sending','claim',${claim}::text,'startedAt',now()))
    FROM customers c WHERE c.id=e.customer_id AND e.customer_id=${customerId} AND e.id=${entryId}
    AND ((e.kind='agreement' AND e.status='Signed' AND e.metadata->'agreementSubmission'->>'status'='submitted'
      AND NOT EXISTS (SELECT 1 FROM customer_entries estimate WHERE estimate.customer_id=e.customer_id
        AND estimate.id::text=e.metadata->>'sourceEstimateId' AND estimate.metadata ? 'paypalInvoice'))
      OR (${Boolean(manual)}::boolean AND e.type='note' AND e.metadata->>'estimate'='true' AND e.status<>'Archived'
        AND (e.metadata ? 'paypalInvoice' OR NOT EXISTS (SELECT 1 FROM customer_entries a WHERE a.customer_id=e.customer_id
          AND a.kind='agreement' AND a.metadata->>'sourceEstimateId'=e.id::text AND a.metadata->'agreementSubmission'->>'status'='submitted'))))
    AND (e.metadata->'paypalInvoice'->>'lastRequestId') IS DISTINCT FROM ${manual?.requestId || ''}::text
    AND ((${Boolean(manual)}::boolean AND (e.metadata->'paypalInvoice'->>'status'='sent' OR NOT (e.metadata ? 'paypalInvoice'))) OR
      e.metadata->'paypalInvoice'->>'status' IN ('pending','failed') OR
      (e.metadata->'paypalInvoice'->>'status'='sending' AND (e.metadata->'paypalInvoice'->>'startedAt')::timestamptz < now()-interval '2 minutes'))
    RETURNING e.id::text, e.kind, e.type, e.title, e.metadata, c.email`;
  if (!entry) return null;
  const state = entry.metadata.paypalInvoice;
  const email = String(manual?.recipients[0] || state.email || (retry && entry.email) || "").trim();
  async function persist(status, message = "") {
    const success = status === "sent";
    const next = {status, email:success ? email : state.email || email, id:state.id, message, updatedAt:new Date().toISOString(),
      recipients:success ? manual?.recipients || (state.recipients?.length ? state.recipients : [email]) : state.recipients,
      lastRequestId:success ? manual?.requestId : state.lastRequestId};
    if (success) next.sentAt = next.updatedAt;
    else if (state.sentAt) next.sentAt = state.sentAt;
    if (status === "sending") Object.assign(next,{claim,startedAt:state.startedAt});
    const [updated] = await sql`UPDATE customer_entries SET metadata=jsonb_set(metadata,'{paypalInvoice}',${JSON.stringify(next)}::jsonb)
      WHERE customer_id=${customerId} AND id=${entryId} AND metadata->'paypalInvoice'->>'claim'=${claim} RETURNING id`;
    if (!updated) throw new Error("Invoice claim changed");
    return next;
  }
  try {
    await sendAgreementInvoice(entry,email,agreementPayPalRequest,async id => {
      state.id = id;
      await persist("sending");
    },manual);
    return await persist("sent");
  } catch (error) {
    const message = error.code === "BILLING_REVIEW" ? error.message :
      error.code === "paypal_not_configured" ? "Check PayPal production credentials." :
      "PayPal delivery could not be confirmed. Retry to check the existing invoice first.";
    console.error("Agreement invoice delivery", {entryId, status:error.status, issue:error.payload?.details?.[0]?.issue});
    return persist("failed", message);
  }
}
