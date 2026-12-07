import { workFlowId } from "./ids";
import { WORK_FLOW_MENTION_PUSH_TOPIC } from "./mentions";
import { assertWorkFlowBoardPermission, ensureWorkFlowTenant } from "./store";
import { dispatchWorkFlowMentionPushes } from "./notification-delivery";

function employeeIds(value) {
  return new Set((Array.isArray(value) ? value : []).filter(ref => ref?.type !== "team").map(ref => String(ref?.id ?? ref)));
}

export function newlyAssignedEmployees(changes) {
  const added = new Set();
  for (const { type, before, after } of changes) {
    if (!["person_refs", "assignee_refs"].includes(type)) continue;
    const previous = employeeIds(before);
    for (const id of employeeIds(after)) if (!previous.has(id)) added.add(id);
  }
  return [...added];
}

export async function prepareAssignmentNotifications({ changes, queries, sql, context, boardId, itemId, name, correlationId }) {
  const ids = newlyAssignedEmployees(changes);
  if (!ids.length) return;
  const employees = await sql`SELECT DISTINCT staff.id,staff.email AS name,staff.email FROM portal_users staff
    LEFT JOIN work_flow.principals p ON p.organization_id=${context.organizationId} AND p.source_system='usatii'
      AND p.principal_type='user' AND p.source_id=staff.id::text
    WHERE staff.is_active AND staff.role='admin' AND (staff.id::text=ANY(${ids}::text[]) OR p.id::text=ANY(${ids}::text[]))`;
  const deepLink = "/dashboard?tab=workflow&board="+encodeURIComponent(boardId)+"&target=item:"+encodeURIComponent(itemId);
  let pending = false;
  for (const user of employees) {
    const recipient = await ensureWorkFlowTenant({ user });
    if (recipient.organizationId !== context.organizationId) continue;
    try {
      await assertWorkFlowBoardPermission({ ...recipient, boardId, permission:"item.read" });
    } catch (error) {
      if (["ACCESS_DENIED","NOT_FOUND"].includes(error.code)) continue;
      throw error;
    }
    const id = workFlowId();
    const title = "You were assigned a Work Flow item";
    const notification = { id, eventType:"workflow_assignment", summary:name, dedupeKey:"workflow-assignment:"+id,
      fieldDiff:{ workflowNotificationId:id, rowId:itemId, boardId, webDeepLink:deepLink } };
    const payload = {boardId, updateId:correlationId, principalId:recipient.principalId, userId:String(user.id), notification};
    queries.push(
      sql`INSERT INTO work_flow.notifications (id,organization_id,principal_id,event_type,title,preview,target_kind,target_id,deep_link,source_event_id)
        VALUES (${id},${context.organizationId},${recipient.principalId},'assignment',${title},${name},'item',${itemId},${deepLink},${correlationId})`,
      sql`INSERT INTO work_flow.outbox_events (id,organization_id,aggregate_type,aggregate_id,aggregate_revision,topic,payload_json,correlation_id)
        VALUES (${workFlowId()},${context.organizationId},'notification',${id},1,${WORK_FLOW_MENTION_PUSH_TOPIC},${JSON.stringify(payload)}::jsonb,${correlationId})`
    );
    pending = true;
  }
  if (pending) return () => dispatchWorkFlowMentionPushes({organizationId:context.organizationId, updateId:correlationId})
    .catch(error => console.error("Assignment delivery deferred to worker", {code:error.code}));
}
