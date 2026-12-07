import "server-only";
import { executeMondayQuery } from "@/lib/monday-inventory";
import { getWorkFlowSql } from "./db";
import { withMondayImportAuthority } from "./monday-authority";
import { importUpdates } from "./monday-import-store";

// The ordinary history import covers unmapped rows and older discussions.
// A new mention on a mapped row can use the same idempotent writer immediately.
export async function importMondayLiveMention({ organizationId, sourceBoardId, registration, receiptId, event }) {
  const updateId = String(event.updateId || "");
  const sourceItemId = String(event.pulseId || event.itemId || "");
  if (event.type !== "create_update" || String(event.boardId) !== sourceBoardId ||
      !/^\d+$/.test(updateId) || !/^\d+$/.test(sourceItemId)) return;
  const sourceScope = `board:${sourceBoardId}`;
  const [row] = await getWorkFlowSql()`
    SELECT item.id FROM work_flow.migration_identity_map identity
    JOIN work_flow.items item ON item.id::text=identity.destination_id AND item.organization_id=identity.organization_id
    WHERE identity.organization_id=${organizationId} AND identity.source_system='monday'
      AND identity.source_kind='item' AND identity.source_scope=${sourceScope} AND identity.source_id=${sourceItemId}
      AND identity.state='active' AND item.board_id=${registration.destination_id} AND item.state='active'`;
  if (!row) return;
  const {updates} = await executeMondayQuery(`query WorkFlowLiveMention($id:ID!) {
    updates(ids:[$id]) {id item_id body text_body created_at creator{id name} item{name board{id}}
      replies{id body text_body created_at creator{id name}}}
  }`, { id:updateId });
  const parent = updates?.[0];
  if (!parent || String(parent.id) !== updateId || String(parent.item_id) !== sourceItemId ||
      String(parent.item?.board?.id) !== sourceBoardId) return;
  const message = event.replyId ? parent.replies?.find(reply => String(reply.id) === String(event.replyId)) : parent;
  if (!message?.text_body?.includes("@")) return;
  const context = { organizationId, principalId:registration.requested_by_principal_id };
  await withMondayImportAuthority(organizationId, sourceBoardId, () => importUpdates({
    context, importJobId:receiptId, sourceScope, targetId:row.id, itemName:parent.item.name,
    updates:[{...parent, replies:event.replyId ? [message] : []}],
  }));
}
