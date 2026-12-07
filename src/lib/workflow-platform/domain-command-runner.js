import "server-only";
import { createEntry, getCustomer, setCustomerLabels } from "@/lib/customers-store";
import { recordInventoryItemEvent, updateInventoryItem } from "@/lib/inventory-store";
import { canUserAccessCommunicationThread, createMessage, createNote, getThreadById, updateThreadAssignment } from "@/lib/communications/store";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";

function required(input, key, max = 8000) {
  const value = String(input?.[key] || "").trim().slice(0, max);
  if (!value) throw Object.assign(new Error(`${key} is required.`), { code: "VALIDATION_FAILED", status: 400, fieldErrors: [{ field: key, code: "REQUIRED", message: `${key} is required.` }] });
  return value;
}

async function executeCustomerCommand({ entityId, command, input, actorUserId }) {
  const customer = await getCustomer(entityId);
  if (!customer) throw Object.assign(new Error("Customer not found."), { code: "NOT_FOUND", status: 404 });
  if (command === "add_note") return createEntry(entityId, { type: "note", title: String(input?.title || "Work Flow note").slice(0, 240), body: required({ body: input?.body ?? input?.value }, "body") }, actorUserId);
  const label = required({ label: input?.label ?? input?.value }, "label", 80);
  const labels = new Set(customer.labels || []);
  if (command === "add_label") labels.add(label);
  else if (command === "remove_label") labels.delete(label);
  else throw Object.assign(new Error("This customer command is not implemented."), { code: "DOMAIN_COMMAND_UNAVAILABLE", status: 501 });
  return setCustomerLabels(entityId, [...labels], actorUserId);
}

async function executeInventoryCommand({ entityId, command, input, actorUserId }) {
  if (command === "adjust_quantity") {
    const quantity = Number(input?.quantity ?? input?.value);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) throw Object.assign(new Error("quantity must be an integer from 1 to 999."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: [{ field: "quantity", code: "INVALID", message: "Enter a quantity from 1 to 999." }] });
    return updateInventoryItem({ itemId: entityId, actorUserId, patch: { quantity } });
  }
  if (command === "record_event" || command === "move") return recordInventoryItemEvent({ itemId: entityId, actorUserId, eventType: required(input, "eventType", 80), activityLabel: input?.activityLabel, notes: input?.notes, metadata: input?.metadata });
  throw Object.assign(new Error("This inventory command is not implemented."), { code: "DOMAIN_COMMAND_UNAVAILABLE", status: 501 });
}

async function executeCommunicationCommand({ entityId, command, input, actorUserId }) {
  if (!await canUserAccessCommunicationThread({ threadId: entityId, userId: actorUserId, write: true })) throw Object.assign(new Error("You cannot change this conversation."), { code: "ACCESS_DENIED", status: 403 });
  const thread = await getThreadById(entityId);
  if (!thread) throw Object.assign(new Error("Conversation not found."), { code: "NOT_FOUND", status: 404 });
  if (command === "add_note") return createNote({ contactId: thread.contactId, threadId: entityId, body: required({ body: input?.body ?? input?.value }, "body"), authorUserId: actorUserId });
  if (command === "assign") return updateThreadAssignment({ threadId: entityId, assignedToUserId: input?.assignedToUserId, assignedTeamKey: input?.assignedTeamKey });
  if (command === "send_message") return createMessage({ threadId: entityId, contactId: thread.contactId, inboxId: thread.inboxId, direction: "outbound", channel: input?.channel || "manual", body: required({ body: input?.body ?? input?.value }, "body"), authorUserId: actorUserId, attachments: input?.attachments || [] });
  throw Object.assign(new Error("This communication command is not implemented."), { code: "DOMAIN_COMMAND_UNAVAILABLE", status: 501 });
}

export async function dispatchWorkFlowDomainCommand({ domainType, entityId, command, input = {}, actorUserId } = {}) {
  if (domainType === "customer") return executeCustomerCommand({ entityId, command, input, actorUserId });
  if (domainType === "inventory_item") return executeInventoryCommand({ entityId, command, input, actorUserId });
  if (domainType === "communication_thread") return executeCommunicationCommand({ entityId, command, input, actorUserId });
  throw Object.assign(new Error(`Commands for ${domainType} require a dedicated owning-service executor.`), { code: "DOMAIN_COMMAND_UNAVAILABLE", status: 501 });
}

export async function executeQueuedWorkFlowDomainCommand({ context, executionId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const claimed = await sql`UPDATE work_flow.domain_command_executions SET status = 'running', started_at = COALESCE(started_at, NOW()) WHERE id = ${executionId} AND organization_id = ${context.organizationId} AND status = 'queued' RETURNING *`;
  const execution = claimed[0];
  if (!execution) {
    const existing = await sql`SELECT id, domain_type, entity_id, command, status, output_json, error_json, correlation_id FROM work_flow.domain_command_executions WHERE id = ${executionId} AND organization_id = ${context.organizationId} LIMIT 1`;
    if (!existing[0]) throw Object.assign(new Error("Domain command execution not found."), { code: "NOT_FOUND", status: 404 });
    return { execution: { id: existing[0].id, domainType: existing[0].domain_type, entityId: existing[0].entity_id, command: existing[0].command, status: existing[0].status, output: existing[0].output_json, error: existing[0].error_json, correlationId: existing[0].correlation_id }, replayed: true };
  }
  try {
    const output = await dispatchWorkFlowDomainCommand({ domainType: execution.domain_type, entityId: execution.entity_id, command: execution.command, input: execution.input_json || {}, actorUserId: context.sourceUserId });
    await sql.transaction([
      sql`UPDATE work_flow.domain_command_executions SET status = 'succeeded', output_json = ${JSON.stringify(output || {})}::jsonb, finished_at = NOW() WHERE id = ${executionId}`,
      sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, execution_principal_id, action, resource_type, resource_id, outcome, correlation_id, idempotency_key, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, ${context.principalId}, 'domain_command.succeeded', 'domain_command', ${executionId}, 'succeeded', ${execution.correlation_id}, ${execution.idempotency_key}, ${JSON.stringify({ domainType: execution.domain_type, entityId: execution.entity_id, command: execution.command })}::jsonb)`,
      sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'domain_command', ${executionId}, 2, 'workflow.domain.command.succeeded', ${JSON.stringify({ executionId, domainType: execution.domain_type, entityId: execution.entity_id, command: execution.command })}::jsonb, ${execution.correlation_id})`,
    ]);
    return { execution: { id: executionId, domainType: execution.domain_type, entityId: execution.entity_id, command: execution.command, status: "succeeded", output, correlationId: execution.correlation_id } };
  } catch (error) {
    const status = error?.code === "REVISION_CONFLICT" ? "conflict" : "failed";
    const failure = { code: error?.code || "DOMAIN_COMMAND_FAILED", message: error?.message || "The domain command failed.", fieldErrors: error?.fieldErrors || [] };
    await sql.transaction([
      sql`UPDATE work_flow.domain_command_executions SET status = ${status}, error_json = ${JSON.stringify(failure)}::jsonb, finished_at = NOW() WHERE id = ${executionId}`,
      sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, execution_principal_id, action, resource_type, resource_id, outcome, correlation_id, idempotency_key, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, ${context.principalId}, 'domain_command.failed', 'domain_command', ${executionId}, ${status}, ${execution.correlation_id}, ${execution.idempotency_key}, ${JSON.stringify({ ...failure, domainType: execution.domain_type, entityId: execution.entity_id, command: execution.command })}::jsonb)`,
    ]);
    return { execution: { id: executionId, domainType: execution.domain_type, entityId: execution.entity_id, command: execution.command, status, error: failure, correlationId: execution.correlation_id } };
  }
}
