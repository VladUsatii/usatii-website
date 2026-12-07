import "server-only";
import { getLatestQboConnection } from "@/lib/qbo/store";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { getQboPermissions } from "@/lib/qbo/permissions";

export async function invoicePaymentEvidence(draft, acl) {
  if (!getQboPermissions({ user: acl.user, capabilities: acl }).canView)
    return { status: "Accounting access required" };
  const connection = await getLatestQboConnection();
  if (connection?.status !== "connected")
    return { status: "QuickBooks disconnected" };
  const sql = getWorkFlowSql(),
    realm = connection.realmId;
  const customers = await sql.query(
    `SELECT qbo_id FROM qbo_raw_entities WHERE org_id='usatii' AND realm_id=$1 AND entity_type='Customer' AND NOT deleted
     AND lower(display_name)=lower($2) AND lower(payload_json->'PrimaryEmailAddr'->>'Address')=lower($3)`,
    [realm, draft.definition.billToName, draft.billingEmail || ""],
  );
  if (customers.length !== 1)
    return {
      status: customers.length
        ? "Ambiguous QuickBooks customer"
        : "No verified QuickBooks customer",
    };
  const customer = customers[0].qbo_id;
  const receipts = await sql.query(
    `SELECT entity_type AS type,qbo_id AS id,txn_date::text AS date,total_amount AS amount,last_synced_at AS synced,
       payload_json->'Line' AS lines 
     FROM qbo_raw_entities WHERE org_id='usatii' AND realm_id=$1 AND NOT deleted AND entity_type IN ('Payment','SalesReceipt')
     AND payload_json->'CustomerRef'->>'value'=$2 ORDER BY txn_date,qbo_id`,
    [realm, customer],
  );
  const invoices = await sql.query(
    `SELECT qbo_id AS id,payload_json->>'DocNumber' AS number,txn_date::text AS date,total_amount AS total,
      payload_json->>'Balance' AS balance,last_synced_at AS synced FROM qbo_raw_entities
      WHERE org_id='usatii' AND realm_id=$1 AND entity_type='Invoice' AND NOT deleted
      AND payload_json->'CustomerRef'->>'value'=$2 ORDER BY txn_date,qbo_id`,
    [realm, customer],
  );
  const deposits = await sql.query(
    `SELECT d.qbo_id AS id,link->>'TxnId' AS receipt,link->>'TxnType' AS type FROM qbo_raw_entities d
     CROSS JOIN LATERAL jsonb_array_elements(d.payload_json->'Line') line
     CROSS JOIN LATERAL jsonb_array_elements(line->'LinkedTxn') link
     WHERE d.org_id='usatii' AND d.realm_id=$1 AND d.entity_type='Deposit' AND NOT d.deleted
     AND link->>'TxnType' IN ('Payment','SalesReceipt') AND link->>'TxnId'=ANY($2::text[])`,
    [realm, receipts.map((row) => row.id)],
  );
  const received = draft.options.schedule.filter((row) => row.received > 0);
  const records = receipts.map((r) => {
    const candidates = received.filter(
      (row) =>
        row.date === r.date &&
        Math.round(row.received * 100) === Math.round(Number(r.amount) * 100),
    );
    return {
      type: r.type,
      id: r.id,
      date: r.date,
      amount: r.amount,
      synced: r.synced,
      candidateStages: candidates.map((row) => row.key),
      applications: (r.lines || []).filter((line) =>
        line.LinkedTxn?.some((txn) => txn.TxnType === "Invoice")
      ).map((line) => ({
        amount: line.Amount,
        invoiceIds: line.LinkedTxn.filter((txn) => txn.TxnType === "Invoice").map((txn) => txn.TxnId),
      })),
      invoiceIds: [
        ...new Set(
          (r.lines || []).flatMap((line) =>
            (line.LinkedTxn || [])
              .filter((t) => t.TxnType === "Invoice")
              .map((t) => t.TxnId),
          ),
        ),
      ],
      depositIds: [
        ...new Set(
          deposits
            .filter((d) => d.receipt === r.id && d.type === r.type)
            .map((d) => d.id),
        ),
      ],
    };
  });
  return { status: "QuickBooks records retrieved", realm, customer, invoices, records };
}
