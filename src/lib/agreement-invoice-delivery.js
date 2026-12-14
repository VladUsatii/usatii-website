import "server-only";
import { randomUUID } from "node:crypto";
import { neon } from "@/lib/database";
import { playgroundContext } from "@/lib/playground/context";
import { agreementPayPalRequest } from "./portal/paypal.js";
import { sendAgreementInvoice } from "./agreement-invoice.js";

// The pending record is written atomically with the signed pack. Claim only that
// record, never historical signatures or client-supplied invoice details.
export async function deliverAgreementInvoice(customerId, entryId, {retry = false} = {}) {
  if (playgroundContext()?.mode === "playground") return null;
  const sql = neon();
  const claim = randomUUID();
  const [entry] = await sql`UPDATE customer_entries e SET metadata=jsonb_set(e.metadata,'{paypalInvoice}',
    (e.metadata->'paypalInvoice') || jsonb_build_object('status','sending','claim',${claim}::text,'startedAt',now()))
    FROM customers c WHERE c.id=e.customer_id AND e.customer_id=${customerId} AND e.id=${entryId}
    AND e.kind='agreement' AND e.status='Signed' AND e.metadata->'agreementSubmission'->>'status'='submitted'
    AND (e.metadata->'paypalInvoice'->>'status' IN ('pending','failed') OR
      (e.metadata->'paypalInvoice'->>'status'='sending' AND (e.metadata->'paypalInvoice'->>'startedAt')::timestamptz < now()-interval '2 minutes'))
    RETURNING e.id::text, e.kind, e.metadata, c.email`;
  if (!entry) return null;
  const state = entry.metadata.paypalInvoice;
  const email = String(state.email || (retry && entry.email) || "").trim();
  async function persist(status, message = "") {
    const next = {status, email, id:state.id, message, updatedAt:new Date().toISOString()};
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
    });
    return await persist("sent");
  } catch (error) {
    const message = error.code === "BILLING_REVIEW" ? error.message :
      error.code === "paypal_not_configured" ? "Check PayPal production credentials." :
      "PayPal delivery could not be confirmed. Retry to check the existing invoice first.";
    console.error("Agreement invoice delivery", {entryId, status:error.status, issue:error.payload?.details?.[0]?.issue});
    return persist("failed", message);
  }
}
