import {getWorkFlowSql} from "@/lib/workflow-platform/db";
export async function receiptSchema(){
  const sql=getWorkFlowSql();
  await sql`CREATE TABLE IF NOT EXISTS card_receipt_checks(transaction_id bigint PRIMARY KEY REFERENCES qbo_transaction_index(id) ON DELETE CASCADE,state text NOT NULL,evidence text,checked_at timestamptz NOT NULL)`;
  await sql`ALTER TABLE card_receipt_checks ADD COLUMN IF NOT EXISTS sources jsonb`;
}
