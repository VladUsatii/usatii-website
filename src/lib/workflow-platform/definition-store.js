import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission, createWorkFlowItem, getWorkFlowBoard, moveWorkFlowItem, transitionWorkFlowItem, updateWorkFlowItem } from "@/lib/workflow-platform/store";
import { addWorkFlowUpdate, createWorkFlowThread } from "@/lib/workflow-platform/collaboration-store";
import { validateWorkFlowFormDefinition, validateWorkFlowFormSubmission } from "@/lib/workflow-platform/forms";
import { validateWorkFlowAutomation } from "@/lib/workflow-platform/automation";
import { assertWorkFlowDomainAccess } from "@/lib/workflow-platform/domain-adapters";
import { enqueueWorkFlowDomainCommand } from "@/lib/workflow-platform/domain-store";
import { executeQueuedWorkFlowDomainCommand } from "@/lib/workflow-platform/domain-command-runner";
import { getWorkFlowDomainObject } from "@/lib/workflow-platform/domain-source";
import { sendWorkFlowAutomationEmail, sendWorkFlowAutomationSms } from "@/lib/workflow-platform/automation-delivery";

function required(value, name, max = 300) { const result = String(value || "").trim().slice(0, max); if (!result) throw Object.assign(new Error(`${name} is required.`), { code: "VALIDATION_FAILED", status: 400 }); return result; }
function slug(value) { const result = String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100); return result || workFlowId(); }
function hash(value) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

export async function listWorkFlowForms({ context, boardId } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.read" });
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT form.*, organization.slug AS organization_slug, version.version_number, version.schema_json, version.destination_json, version.presentation_json, version.settings_json, version.definition_hash FROM work_flow.forms form JOIN work_flow.organizations organization ON organization.id = form.organization_id LEFT JOIN work_flow.form_versions version ON version.id = form.active_version_id WHERE form.organization_id = ${context.organizationId} AND form.board_id = ${boardId} AND form.state <> 'archived' ORDER BY form.created_at`;
  return rows.map((row) => ({ id: row.id, boardId: row.board_id, name: row.name, slug: row.slug, publicPath: `/work-flow/forms/${encodeURIComponent(row.organization_slug)}/${encodeURIComponent(row.slug)}`, state: row.state, revision: String(row.revision), activeVersion: row.active_version_id ? { id: row.active_version_id, versionNumber: row.version_number, fields: row.schema_json.fields, destination: row.destination_json, presentation: row.presentation_json, settings: row.settings_json, definitionHash: row.definition_hash } : null }));
}

export async function getPublishedWorkFlowForm({ organizationSlug, formSlug, recordView = false } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT form.id, form.organization_id, form.board_id, form.name, form.slug, form.response_limit,
      organization.slug AS organization_slug, board.name AS board_name, version.id AS version_id,
      version.schema_json, version.presentation_json, version.settings_json
    FROM work_flow.forms form
    JOIN work_flow.organizations organization ON organization.id = form.organization_id
    JOIN work_flow.boards board ON board.id = form.board_id
    JOIN work_flow.form_versions version ON version.id = form.active_version_id
    WHERE organization.slug = ${required(organizationSlug, "organizationSlug", 100)}
      AND form.slug = ${required(formSlug, "formSlug", 100)} AND form.state = 'published'
      AND version.status = 'published' AND (form.opens_at IS NULL OR form.opens_at <= NOW())
      AND (form.closes_at IS NULL OR form.closes_at > NOW())
      AND COALESCE((version.settings_json->>'authenticatedOnly')::boolean, FALSE) = FALSE
    LIMIT 1
  `;
  const form = rows[0];
  if (!form) return null;
  const columnIds = (form.schema_json?.fields || []).map((field) => field.columnId).filter(Boolean);
  const columns = columnIds.length ? await sql`
    SELECT id, stable_key, label, field_type_key, settings_json, required
    FROM work_flow.columns
    WHERE organization_id = ${form.organization_id} AND board_id = ${form.board_id}
      AND id = ANY(${columnIds}::uuid[]) AND archived_at IS NULL
  ` : [];
  const columnMap = new Map(columns.map((column) => [String(column.id), column]));
  const fields = (form.schema_json?.fields || []).flatMap((field) => {
    const column = columnMap.get(String(field.columnId));
    if (!column) return [];
    return [{ ...field, type: column.field_type_key, settings: column.settings_json || {}, required: Boolean(field.required || column.required) }];
  });
  if (recordView) await sql`INSERT INTO work_flow.form_analytics_events (id, organization_id, form_id, form_version_id, event_type, metadata_json) VALUES (${workFlowId()}, ${form.organization_id}, ${form.id}, ${form.version_id}, 'viewed', '{}'::jsonb)`;
  return { id: form.id, name: form.name, slug: form.slug, organizationSlug: form.organization_slug, boardName: form.board_name, responseLimit: form.response_limit, versionId: form.version_id, fields, presentation: form.presentation_json || {}, settings: form.settings_json || {} };
}

async function ensurePublicFormContext(form) {
  const sql = getWorkFlowSql();
  const principalId = workFlowId();
  const grantId = workFlowId();
  await sql.transaction((txn) => [
    txn`INSERT INTO work_flow.principals (id, organization_id, principal_type, source_system, source_id, display_name, metadata_json) VALUES (${principalId}, ${form.organizationId}, 'service', 'work_flow_public_form', ${form.id}, ${`Public form: ${form.name}`}, ${JSON.stringify({ formId: form.id })}::jsonb) ON CONFLICT (organization_id, source_system, source_id, principal_type) DO UPDATE SET active = TRUE, updated_at = NOW()`,
    txn`INSERT INTO work_flow.grants (id, organization_id, principal_id, role_id, resource_type, resource_id) SELECT ${grantId}, ${form.organizationId}, principal.id, role.id, 'board', ${form.boardId} FROM work_flow.principals principal JOIN work_flow.roles role ON role.organization_id = principal.organization_id AND role.stable_key = 'editor' WHERE principal.organization_id = ${form.organizationId} AND principal.source_system = 'work_flow_public_form' AND principal.source_id = ${form.id} AND principal.principal_type = 'service' ON CONFLICT (principal_id, role_id, resource_type, resource_id) DO NOTHING`,
  ]);
  const rows = await sql`SELECT id FROM work_flow.principals WHERE organization_id = ${form.organizationId} AND source_system = 'work_flow_public_form' AND source_id = ${form.id} AND principal_type = 'service' AND active = TRUE LIMIT 1`;
  if (!rows[0]) throw new Error("Unable to initialize the public form service identity.");
  return { organizationId: form.organizationId, principalId: rows[0].id };
}

export async function submitPublishedWorkFlowForm({ organizationSlug, formSlug, answers, idempotencyKey, fingerprintHash } = {}) {
  const publicForm = await getPublishedWorkFlowForm({ organizationSlug, formSlug });
  if (!publicForm) throw Object.assign(new Error("Form is not accepting responses."), { code: "NOT_FOUND", status: 404 });
  const sql = getWorkFlowSql();
  const formRows = await sql`SELECT organization_id, board_id FROM work_flow.forms WHERE id = ${publicForm.id} LIMIT 1`;
  const form = { ...publicForm, organizationId: formRows[0].organization_id, boardId: formRows[0].board_id };
  if (fingerprintHash) {
    const recent = await sql`SELECT COUNT(*)::integer AS count FROM work_flow.form_submissions WHERE organization_id = ${form.organizationId} AND form_id = ${form.id} AND submitter_fingerprint_hash = ${fingerprintHash} AND submitted_at > NOW() - INTERVAL '1 hour'`;
    if (Number(recent[0]?.count || 0) >= 20) throw Object.assign(new Error("Too many responses were submitted. Try again later."), { code: "RATE_LIMITED", status: 429, retryable: true });
  }
  const context = await ensurePublicFormContext(form);
  return submitWorkFlowForm({ context, formId: form.id, answers, idempotencyKey, anonymous: true, fingerprintHash });
}

export async function createWorkFlowForm({ context, boardId, input, idempotencyKey = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" });
  const board = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId, includeItems: false });
  const validated = validateWorkFlowFormDefinition({ fields: input.fields, destination: input.destination, presentation: input.presentation, settings: input.settings }, { columns: board.columns });
  const sql = getWorkFlowSql();
  if (idempotencyKey) { const existing = await sql`SELECT id, name, slug, state, revision FROM work_flow.forms WHERE organization_id = ${context.organizationId} AND board_id = ${boardId} AND idempotency_key = ${String(idempotencyKey)} LIMIT 1`; if (existing[0]) return { form: { id: existing[0].id, boardId, name: existing[0].name, slug: existing[0].slug, state: existing[0].state, revision: String(existing[0].revision) }, replayed: true }; }
  const id = workFlowId(); const versionId = workFlowId(); const name = required(input.name, "name"); const formSlug = slug(input.slug || name); const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.forms (id, organization_id, board_id, name, slug, owner_principal_id, state, opens_at, closes_at, response_limit, idempotency_key) VALUES (${id}, ${context.organizationId}, ${boardId}, ${name}, ${formSlug}, ${context.principalId}, 'published', ${input.opensAt || null}, ${input.closesAt || null}, ${input.responseLimit || null}, ${idempotencyKey ? String(idempotencyKey) : null})`,
    sql`INSERT INTO work_flow.form_versions (id, organization_id, form_id, version_number, status, schema_json, destination_json, presentation_json, settings_json, definition_hash, created_by_principal_id, published_at) VALUES (${versionId}, ${context.organizationId}, ${id}, 1, 'published', ${JSON.stringify({ fields: validated.definition.fields })}::jsonb, ${JSON.stringify(validated.definition.destination)}::jsonb, ${JSON.stringify(validated.definition.presentation)}::jsonb, ${JSON.stringify(validated.definition.settings)}::jsonb, ${validated.hash}, ${context.principalId}, NOW())`,
    sql`UPDATE work_flow.forms SET active_version_id = ${versionId} WHERE id = ${id}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'form.published', 'form', ${id}, ${correlationId}, ${JSON.stringify({ boardId, versionId, definitionHash: validated.hash })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'form', ${id}, 1, 'workflow.form.published', ${JSON.stringify({ formId: id, boardId, versionId })}::jsonb, ${correlationId})`,
  ]);
  return { form: { id, boardId, name, slug: formSlug, state: "published", revision: "1", activeVersion: { id: versionId, versionNumber: 1, fields: validated.definition.fields, destination: validated.definition.destination, presentation: validated.definition.presentation, settings: validated.definition.settings, definitionHash: validated.hash } } };
}

export async function submitWorkFlowForm({ context, formId, answers, idempotencyKey, anonymous = false, fingerprintHash = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT form.*, version.schema_json, version.destination_json, version.id AS version_id FROM work_flow.forms form JOIN work_flow.form_versions version ON version.id = form.active_version_id WHERE form.id = ${formId} AND form.organization_id = ${context.organizationId} AND form.state = 'published' AND (form.opens_at IS NULL OR form.opens_at <= NOW()) AND (form.closes_at IS NULL OR form.closes_at > NOW()) LIMIT 1`;
  const form = rows[0];
  if (!form) throw Object.assign(new Error("Form is not accepting responses."), { code: "NOT_FOUND", status: 404 });
  const replayRows = anonymous
    ? await sql`SELECT id, item_id, form_version_id, status FROM work_flow.form_submissions WHERE organization_id = ${context.organizationId} AND form_id = ${formId} AND submitter_principal_id IS NULL AND idempotency_key = ${idempotencyKey} LIMIT 1`
    : await sql`SELECT id, item_id, form_version_id, status FROM work_flow.form_submissions WHERE organization_id = ${context.organizationId} AND form_id = ${formId} AND submitter_principal_id = ${context.principalId} AND idempotency_key = ${idempotencyKey} LIMIT 1`;
  if (replayRows[0]) return { submission: { id: replayRows[0].id, formId, formVersionId: replayRows[0].form_version_id, itemId: replayRows[0].item_id, status: replayRows[0].status }, replayed: true };
  if (form.response_limit) {
    const counts = await sql`SELECT COUNT(*)::integer AS count FROM work_flow.form_submissions WHERE form_id = ${formId} AND organization_id = ${context.organizationId} AND status = 'accepted'`;
    if (Number(counts[0]?.count || 0) >= Number(form.response_limit)) throw Object.assign(new Error("This form has reached its response limit."), { code: "FORM_RESPONSE_LIMIT", status: 409 });
  }
  await assertWorkFlowBoardPermission({ ...context, boardId: form.board_id, permission: "item.create" });
  const board = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: form.board_id, includeItems: false });
  const validated = validateWorkFlowFormSubmission(form.schema_json, answers, { columns: board.columns });
  if (!validated.ok) throw Object.assign(new Error("The form response contains invalid values."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: validated.errors });
  const nameField = form.schema_json.fields.find((field) => board.columns.find((column) => column.id === field.columnId)?.type === "name");
  const name = String(nameField ? answers[nameField.key] : form.destination_json?.itemName || "Form response").trim() || "Form response";
  const itemResult = await createWorkFlowItem({ context, boardId: form.board_id, input: { name, groupId: form.destination_json?.groupId, values: validated.values }, idempotencyKey });
  const submissionId = workFlowId();
  const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.form_submissions (id, organization_id, form_id, form_version_id, item_id, answers_json, submitter_principal_id, submitter_fingerprint_hash, idempotency_key, status) VALUES (${submissionId}, ${context.organizationId}, ${formId}, ${form.version_id}, ${itemResult.item.id}, ${JSON.stringify(answers)}::jsonb, ${anonymous ? null : context.principalId}, ${fingerprintHash}, ${idempotencyKey}, 'accepted')`,
    sql`INSERT INTO work_flow.form_analytics_events (id, organization_id, form_id, form_version_id, event_type, metadata_json) VALUES (${workFlowId()}, ${context.organizationId}, ${formId}, ${form.version_id}, 'submitted', ${JSON.stringify({ submissionId, itemId: itemResult.item.id })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'form', ${formId}, 1, 'workflow.form.submitted', ${JSON.stringify({ formId, formVersionId: form.version_id, submissionId, itemId: itemResult.item.id, boardId: form.board_id })}::jsonb, ${correlationId})`,
  ]);
  return { submission: { id: submissionId, formId, formVersionId: form.version_id, itemId: itemResult.item.id, status: "accepted" }, item: itemResult.item };
}

export async function listWorkFlowAutomations({ context, boardId } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.read" }); const sql = getWorkFlowSql();
  const rows = await sql`SELECT automation.*, version.version_number, version.trigger_json, version.condition_json, version.steps_json, version.limits_json, version.definition_hash FROM work_flow.automations automation LEFT JOIN work_flow.automation_versions version ON version.id = automation.active_version_id WHERE automation.organization_id = ${context.organizationId} AND automation.board_id = ${boardId} AND automation.state = 'active' ORDER BY automation.created_at`;
  return rows.map((row) => ({ id: row.id, boardId: row.board_id, name: row.name, enabled: row.enabled, revision: String(row.revision), activeVersion: row.active_version_id ? { id: row.active_version_id, versionNumber: row.version_number, trigger: row.trigger_json, condition: row.condition_json, steps: row.steps_json, limits: row.limits_json, definitionHash: row.definition_hash } : null }));
}

export async function listWorkFlowAutomationExecutions({ context, automationId, limit = 50 } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const automationRows = await sql`SELECT id, board_id, name FROM work_flow.automations WHERE id = ${automationId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`;
  const automation = automationRows[0];
  if (!automation) throw Object.assign(new Error("Automation not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: automation.board_id, permission: "board.read" });
  const boundedLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  const executions = await sql`
    SELECT execution.*, version.version_number, actor.display_name AS actor_name,
      execution_principal.display_name AS execution_principal_name
    FROM work_flow.executions execution
    LEFT JOIN work_flow.automation_versions version ON version.id = execution.automation_version_id
    LEFT JOIN work_flow.principals actor ON actor.id = execution.actor_principal_id
    LEFT JOIN work_flow.principals execution_principal ON execution_principal.id = execution.execution_principal_id
    WHERE execution.organization_id = ${context.organizationId} AND execution.automation_id = ${automationId}
    ORDER BY execution.created_at DESC, execution.id DESC
    LIMIT ${boundedLimit}
  `;
  const executionIds = executions.map((execution) => execution.id);
  const steps = executionIds.length ? await sql`
    SELECT id, execution_id, step_key, step_type, sequence, status, attempts, input_json, output_json, error_json, started_at, finished_at
    FROM work_flow.step_executions
    WHERE organization_id = ${context.organizationId} AND execution_id = ANY(${executionIds}::uuid[])
    ORDER BY execution_id, sequence, id
  ` : [];
  const stepsByExecution = new Map();
  for (const step of steps) {
    const list = stepsByExecution.get(step.execution_id) || [];
    list.push({ id: step.id, key: step.step_key, type: step.step_type, sequence: step.sequence, status: step.status, attempts: Number(step.attempts || 0), input: step.input_json || {}, output: step.output_json || null, error: step.error_json || null, startedAt: step.started_at || null, finishedAt: step.finished_at || null });
    stepsByExecution.set(step.execution_id, list);
  }
  return {
    automation: { id: automation.id, boardId: automation.board_id, name: automation.name },
    executions: executions.map((execution) => ({ id: execution.id, automationId: execution.automation_id, automationVersionId: execution.automation_version_id, versionNumber: execution.version_number, status: execution.status, input: execution.input_json || {}, output: execution.output_json || null, error: execution.error_json || null, correlationId: execution.correlation_id, actor: execution.actor_principal_id ? { id: execution.actor_principal_id, name: execution.actor_name || "Team member" } : null, executionPrincipal: execution.execution_principal_id ? { id: execution.execution_principal_id, name: execution.execution_principal_name || "Team member" } : null, startedAt: execution.started_at || null, finishedAt: execution.finished_at || null, createdAt: execution.created_at, steps: stepsByExecution.get(execution.id) || [] })),
  };
}

export async function createWorkFlowAutomation({ context, boardId, input } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "automation.manage" });
  const board = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId, includeItems: false }); const sql = getWorkFlowSql();
  const connections = await sql`SELECT id FROM work_flow.integration_connections WHERE organization_id = ${context.organizationId} AND status = 'active'`;
  const validated = validateWorkFlowAutomation(input, { allowedColumnIds: board.columns.map((column) => column.id), allowedConnectionIds: connections.map((connection) => connection.id) });
  const id = workFlowId(); const versionId = workFlowId(); const name = required(input.name, "name"); const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.automations (id, organization_id, board_id, name, owner_principal_id, enabled) VALUES (${id}, ${context.organizationId}, ${boardId}, ${name}, ${context.principalId}, ${Boolean(input.enabled)})`,
    sql`INSERT INTO work_flow.automation_versions (id, organization_id, automation_id, version_number, status, trigger_json, condition_json, steps_json, limits_json, definition_hash, created_by_principal_id, published_at) VALUES (${versionId}, ${context.organizationId}, ${id}, 1, 'published', ${JSON.stringify(validated.definition.trigger)}::jsonb, ${JSON.stringify(validated.definition.condition)}::jsonb, ${JSON.stringify(validated.definition.steps)}::jsonb, ${JSON.stringify(validated.definition.limits)}::jsonb, ${validated.hash}, ${context.principalId}, NOW())`,
    sql`UPDATE work_flow.automations SET active_version_id = ${versionId} WHERE id = ${id}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'automation.published', 'automation', ${id}, ${correlationId}, ${JSON.stringify({ boardId, versionId, enabled: Boolean(input.enabled), definitionHash: validated.hash })}::jsonb)`,
  ]);
  return { automation: { id, boardId, name, enabled: Boolean(input.enabled), revision: "1", activeVersion: { id: versionId, versionNumber: 1, ...validated.definition, definitionHash: validated.hash } } };
}

export async function enqueueWorkFlowAutomation({ context, automationId, input = {}, idempotencyKey } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT automation.*, version.trigger_json, version.steps_json FROM work_flow.automations automation JOIN work_flow.automation_versions version ON version.id = automation.active_version_id WHERE automation.id = ${automationId} AND automation.organization_id = ${context.organizationId} AND automation.state = 'active' LIMIT 1`;
  const automation = rows[0];
  if (!automation) throw Object.assign(new Error("Automation not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: automation.board_id, permission: "item.update" });
  if (!automation.enabled) throw Object.assign(new Error("Automation is disabled."), { code: "AUTOMATION_DISABLED", status: 409 });
  if (!['manual', 'api'].includes(automation.trigger_json?.type)) throw Object.assign(new Error("This automation cannot be started manually."), { code: "TRIGGER_MISMATCH", status: 409 });
  const replay = await sql`SELECT id, status, created_at FROM work_flow.executions WHERE organization_id = ${context.organizationId} AND automation_id = ${automationId} AND idempotency_key = ${idempotencyKey} LIMIT 1`;
  if (replay[0]) return { execution: { id: replay[0].id, automationId, status: replay[0].status, createdAt: replay[0].created_at }, replayed: true };
  const executionId = workFlowId(); const correlationId = workFlowId();
  const queries = [sql`INSERT INTO work_flow.executions (id, organization_id, automation_id, automation_version_id, actor_principal_id, execution_principal_id, status, idempotency_key, input_json, correlation_id) VALUES (${executionId}, ${context.organizationId}, ${automationId}, ${automation.active_version_id}, ${context.principalId}, ${context.principalId}, 'queued', ${idempotencyKey}, ${JSON.stringify(input)}::jsonb, ${correlationId})`];
  for (const [index, step] of automation.steps_json.entries()) queries.push(sql`INSERT INTO work_flow.step_executions (id, organization_id, execution_id, step_key, step_type, sequence, status, input_json) VALUES (${workFlowId()}, ${context.organizationId}, ${executionId}, ${step.key}, ${step.type}, ${index}, 'queued', ${JSON.stringify(step)}::jsonb)`);
  queries.push(
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, execution_principal_id, action, resource_type, resource_id, correlation_id, idempotency_key, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, ${context.principalId}, 'automation.enqueued', 'automation_execution', ${executionId}, ${correlationId}, ${idempotencyKey}, ${JSON.stringify({ automationId, automationVersionId: automation.active_version_id })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'automation_execution', ${executionId}, 1, 'workflow.automation.execution.queued', ${JSON.stringify({ executionId, automationId })}::jsonb, ${correlationId})`,
  );
  await sql.transaction(queries);
  return { execution: { id: executionId, automationId, automationVersionId: automation.active_version_id, status: "queued", correlationId } };
}

export async function enqueueTriggeredWorkFlowAutomation({ context, automation, event, actorPrincipalId = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const idempotencyKey = `event:${event.id}`;
  const replay = await sql`SELECT id, status, created_at FROM work_flow.executions WHERE organization_id = ${context.organizationId} AND automation_id = ${automation.id} AND idempotency_key = ${idempotencyKey} LIMIT 1`;
  if (replay[0]) return { execution: { id: replay[0].id, automationId: automation.id, status: replay[0].status, createdAt: replay[0].created_at }, replayed: true };
  const executionId = workFlowId();
  const steps = Array.isArray(automation.steps) ? automation.steps : [];
  const input = { ...(event.payload || {}), eventId: event.id, eventTopic: event.topic, boardId: automation.boardId };
  const queries = [sql`INSERT INTO work_flow.executions (id, organization_id, automation_id, automation_version_id, trigger_event_id, actor_principal_id, execution_principal_id, status, idempotency_key, input_json, correlation_id) VALUES (${executionId}, ${context.organizationId}, ${automation.id}, ${automation.versionId}, ${event.id}, ${actorPrincipalId}, ${context.principalId}, 'queued', ${idempotencyKey}, ${JSON.stringify(input)}::jsonb, ${event.correlationId}) ON CONFLICT (organization_id, automation_id, idempotency_key) WHERE automation_id IS NOT NULL AND idempotency_key IS NOT NULL DO NOTHING`];
  for (const [index, step] of steps.entries()) queries.push(sql`INSERT INTO work_flow.step_executions (id, organization_id, execution_id, step_key, step_type, sequence, status, input_json) SELECT ${workFlowId()}, ${context.organizationId}, ${executionId}, ${step.key}, ${step.type}, ${index}, 'queued', ${JSON.stringify(step)}::jsonb WHERE EXISTS (SELECT 1 FROM work_flow.executions WHERE id = ${executionId}) ON CONFLICT (execution_id, step_key) DO NOTHING`);
  queries.push(sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, execution_principal_id, action, resource_type, resource_id, correlation_id, idempotency_key, after_json) SELECT ${workFlowId()}, ${context.organizationId}, ${actorPrincipalId}, ${context.principalId}, 'automation.triggered', 'automation_execution', ${executionId}, ${event.correlationId}, ${idempotencyKey}, ${JSON.stringify({ automationId: automation.id, automationVersionId: automation.versionId, triggerEventId: event.id, triggerTopic: event.topic })}::jsonb WHERE EXISTS (SELECT 1 FROM work_flow.executions WHERE id = ${executionId})`);
  await sql.transaction(queries);
  const created = await sql`SELECT id, status, created_at FROM work_flow.executions WHERE organization_id = ${context.organizationId} AND automation_id = ${automation.id} AND idempotency_key = ${idempotencyKey} LIMIT 1`;
  return { execution: { id: created[0].id, automationId: automation.id, automationVersionId: automation.versionId, status: created[0].status, correlationId: event.correlationId }, replayed: created[0].id !== executionId };
}

export async function executeQueuedWorkFlowAutomation({ context, executionId, capabilities = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const claimed = await sql`
    UPDATE work_flow.executions execution
    SET status = 'running', started_at = COALESCE(started_at, NOW())
    FROM work_flow.automations automation
    WHERE execution.id = ${executionId}
      AND execution.organization_id = ${context.organizationId}
      AND execution.status = 'queued'
      AND automation.id = execution.automation_id
      AND automation.board_id IN (
        SELECT board.id FROM work_flow.boards board
        WHERE board.organization_id = ${context.organizationId}
      )
    RETURNING execution.id, execution.automation_id, execution.execution_principal_id, execution.input_json,
      execution.correlation_id, automation.board_id, automation.name
  `;
  const execution = claimed[0];
  if (!execution) {
    const existing = await sql`SELECT id, status, output_json, error_json FROM work_flow.executions WHERE id = ${executionId} AND organization_id = ${context.organizationId} LIMIT 1`;
    if (!existing[0]) throw Object.assign(new Error("Automation execution not found."), { code: "NOT_FOUND", status: 404 });
    return { execution: { id: existing[0].id, status: existing[0].status, output: existing[0].output_json, error: existing[0].error_json }, replayed: true };
  }
  await assertWorkFlowBoardPermission({ ...context, boardId: execution.board_id, permission: "item.update" });
  const steps = await sql`SELECT * FROM work_flow.step_executions WHERE execution_id = ${executionId} AND organization_id = ${context.organizationId} ORDER BY sequence, id`;
  const outputs = [];
  const mutationContext = { correlationId: execution.correlation_id, causationId: executionId };
  try {
    for (const step of steps) {
      const definition = step.input_json || {};
      if (step.status === "succeeded") { outputs.push({ key: step.step_key, type: step.step_type, ...(step.output_json || {}) }); continue; }
      if (step.step_type === "delay") {
        const durationSeconds = Math.max(0, Math.min(31536000, Number(definition.durationSeconds ?? definition.duration) || 0));
        if (durationSeconds > 0) {
          const resumeAt = new Date(Date.now() + durationSeconds * 1000).toISOString();
          const output = { durationSeconds, resumeAt };
          await sql.transaction([
            sql`UPDATE work_flow.step_executions SET status = 'waiting_delay', attempts = attempts + 1, started_at = COALESCE(started_at, NOW()), output_json = ${JSON.stringify(output)}::jsonb WHERE id = ${step.id}`,
            sql`UPDATE work_flow.executions SET status = 'waiting_delay', output_json = ${JSON.stringify({ waitingStepKey: step.step_key, resumeAt })}::jsonb WHERE id = ${executionId}`,
            sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, execution_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, ${execution.execution_principal_id}, 'automation.delay.started', 'automation_execution', ${executionId}, ${execution.correlation_id}, ${JSON.stringify({ stepKey: step.step_key, durationSeconds, resumeAt })}::jsonb)`,
          ]);
          return { execution: { id: executionId, automationId: execution.automation_id, status: "waiting_delay", output: { waitingStepKey: step.step_key, resumeAt }, correlationId: execution.correlation_id } };
        }
        const output = { durationSeconds: 0, resumedAt: new Date().toISOString() };
        await sql`UPDATE work_flow.step_executions SET status = 'succeeded', attempts = attempts + 1, output_json = ${JSON.stringify(output)}::jsonb, started_at = COALESCE(started_at, NOW()), finished_at = NOW() WHERE id = ${step.id}`;
        outputs.push({ key: step.step_key, type: step.step_type, ...output });
        continue;
      }
      await sql`UPDATE work_flow.step_executions SET status = 'running', attempts = attempts + 1, started_at = COALESCE(started_at, NOW()) WHERE id = ${step.id} AND status = 'queued'`;
      if (step.step_type === "notify") {
        const recipients = new Set([execution.execution_principal_id].filter(Boolean));
        if (definition.audience === "board_subscribers") {
          const subscriptions = await sql`SELECT principal_id FROM work_flow.subscriptions WHERE organization_id = ${context.organizationId} AND target_kind = 'board' AND target_id = ${execution.board_id} AND level <> 'none'`;
          subscriptions.forEach((subscription) => recipients.add(subscription.principal_id));
        }
        const title = String(definition.title || execution.name || "Work Flow automation").slice(0, 300);
        const preview = String(definition.message || "An automation completed.").slice(0, 500);
        const notificationQueries = [...recipients].map((principalId) => sql`INSERT INTO work_flow.notifications (id, organization_id, principal_id, event_type, title, preview, target_kind, target_id, deep_link) VALUES (${workFlowId()}, ${context.organizationId}, ${principalId}, 'automation', ${title}, ${preview}, 'board', ${execution.board_id}, ${`/dashboard?tab=workflow&board=${execution.board_id}&automationExecution=${executionId}`})`);
        if (notificationQueries.length) await sql.transaction(notificationQueries);
        const output = { delivered: notificationQueries.length, audience: definition.audience || "actor" };
        await sql`UPDATE work_flow.step_executions SET status = 'succeeded', output_json = ${JSON.stringify(output)}::jsonb, finished_at = NOW() WHERE id = ${step.id}`;
        outputs.push({ key: step.step_key, type: step.step_type, ...output });
        continue;
      }
      if (step.step_type === "create_item") {
        const created = await createWorkFlowItem({ context, boardId: execution.board_id, input: { name: definition.name || execution.input_json?.name || "Automated item", groupId: definition.groupId || execution.input_json?.groupId, values: definition.values || {} }, idempotencyKey: `automation:${executionId}:${step.step_key}`, mutationContext });
        const output = { itemId: created.item.id, boardId: execution.board_id };
        await sql`UPDATE work_flow.step_executions SET status = 'succeeded', output_json = ${JSON.stringify(output)}::jsonb, finished_at = NOW() WHERE id = ${step.id}`;
        outputs.push({ key: step.step_key, type: step.step_type, ...output });
        continue;
      }
      if (step.step_type === "set_cell") {
        const itemId = definition.itemId || execution.input_json?.itemId;
        if (!itemId) throw Object.assign(new Error("The automation step requires an itemId."), { code: "AUTOMATION_INPUT_REQUIRED", stepKey: step.step_key, stepType: step.step_type });
        const board = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: execution.board_id, includeItems: true, limit: 500 });
        const item = board?.items?.find((entry) => entry.id === itemId);
        if (!item) throw Object.assign(new Error("The automation target item is unavailable."), { code: "NOT_FOUND", stepKey: step.step_key, stepType: step.step_type });
        const updated = await updateWorkFlowItem({ context, boardId: execution.board_id, itemId, expectedRevision: item.revision, input: { values: { [definition.columnId]: definition.value } }, idempotencyKey: `automation:${executionId}:${step.step_key}`, mutationContext });
        const output = { itemId, revision: updated.item.revision };
        await sql`UPDATE work_flow.step_executions SET status = 'succeeded', output_json = ${JSON.stringify(output)}::jsonb, finished_at = NOW() WHERE id = ${step.id}`;
        outputs.push({ key: step.step_key, type: step.step_type, ...output });
        continue;
      }
      if (step.step_type === "move_item" || step.step_type === "archive_item") {
        const itemId = definition.itemId || execution.input_json?.itemId;
        if (!itemId) throw Object.assign(new Error("The automation step requires an itemId."), { code: "AUTOMATION_INPUT_REQUIRED", stepKey: step.step_key, stepType: step.step_type });
        const board = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: execution.board_id, includeItems: true, limit: 500 });
        const item = board?.items?.find((entry) => entry.id === itemId);
        if (!item) throw Object.assign(new Error("The automation target item is unavailable."), { code: "NOT_FOUND", stepKey: step.step_key, stepType: step.step_type });
        const changed = step.step_type === "move_item" ? await moveWorkFlowItem({ context, boardId: execution.board_id, itemId, parentItemId: definition.parentItemId || null, groupId: definition.groupId || null, expectedRevision: item.revision, mutationContext }) : await transitionWorkFlowItem({ context, boardId: execution.board_id, itemId, action: "archive", expectedRevision: item.revision, cascade: definition.cascade !== false, mutationContext });
        const output = { itemId, revision: changed.item?.revision || null, action: step.step_type };
        await sql`UPDATE work_flow.step_executions SET status = 'succeeded', output_json = ${JSON.stringify(output)}::jsonb, finished_at = NOW() WHERE id = ${step.id}`;
        outputs.push({ key: step.step_key, type: step.step_type, ...output });
        continue;
      }
      if (step.step_type === "create_update") {
        const itemId = definition.itemId || execution.input_json?.itemId;
        const bodyText = String(definition.message || definition.bodyText || "").trim();
        if (!itemId || !bodyText) throw Object.assign(new Error("The automation step requires itemId and message."), { code: "AUTOMATION_INPUT_REQUIRED", stepKey: step.step_key, stepType: step.step_type });
        let result;
        if (definition.threadId) result = await addWorkFlowUpdate({ context, threadId: definition.threadId, input: { bodyText }, mutationContext });
        else result = await createWorkFlowThread({ context, targetKind: "item", targetId: itemId, input: { title: definition.title || "Automation update", bodyText }, mutationContext });
        const output = { itemId, threadId: result.thread?.id || definition.threadId, updateId: result.update?.id || result.thread?.updates?.[0]?.id };
        await sql`UPDATE work_flow.step_executions SET status = 'succeeded', output_json = ${JSON.stringify(output)}::jsonb, finished_at = NOW() WHERE id = ${step.id}`;
        outputs.push({ key: step.step_key, type: step.step_type, ...output });
        continue;
      }
      if (step.step_type === "send_sms" || step.step_type === "send_email") {
        const itemId = definition.itemId || execution.input_json?.itemId || null;
        const board = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId: execution.board_id, includeItems: Boolean(itemId), limit: 500 });
        const item = itemId ? board?.items?.find((entry) => String(entry.id) === String(itemId)) || null : null;
        if (itemId && !item) throw Object.assign(new Error("The automation recipient item is unavailable."), { code: "NOT_FOUND", stepKey: step.step_key, stepType: step.step_type });
        let output;
        try {
          output = step.step_type === "send_sms"
            ? await sendWorkFlowAutomationSms({ definition, item, columns: board.columns, input: execution.input_json || {} })
            : await sendWorkFlowAutomationEmail({ definition, item, columns: board.columns, input: execution.input_json || {} });
        } catch (deliveryError) {
          deliveryError.stepKey = step.step_key;
          deliveryError.stepType = step.step_type;
          throw deliveryError;
        }
        await sql`UPDATE work_flow.step_executions SET status = 'succeeded', output_json = ${JSON.stringify(output)}::jsonb, finished_at = NOW() WHERE id = ${step.id}`;
        outputs.push({ key: step.step_key, type: step.step_type, ...output });
        continue;
      }
      if (step.step_type === "domain_command") {
        const domainType = definition.domainType || execution.input_json?.domainType;
        const entityId = definition.entityId || execution.input_json?.entityId;
        const command = definition.command || execution.input_json?.command;
        if (!domainType || !entityId || !command) throw Object.assign(new Error("The domain command step requires domainType, entityId, and command."), { code: "AUTOMATION_INPUT_REQUIRED", stepKey: step.step_key, stepType: step.step_type });
        assertWorkFlowDomainAccess(domainType, capabilities, "write");
        const observedSourceRevision = definition.observedSourceRevision || execution.input_json?.observedSourceRevision || null;
        if (observedSourceRevision) {
          const current = await getWorkFlowDomainObject({ domainType, entityId, user: { id: context.sourceUserId }, capabilities });
          const currentRevision = String(current.object.revision || "");
          if (currentRevision !== String(observedSourceRevision)) throw Object.assign(new Error("The source record changed after this automation was prepared."), { code: "REVISION_CONFLICT", stepKey: step.step_key, stepType: step.step_type, details: { expectedRevision: String(observedSourceRevision), currentRevision } });
        }
        const queued = await enqueueWorkFlowDomainCommand({ context, domainType, entityId, command, input: definition.input || execution.input_json?.domainInput || {}, observedSourceRevision, sourceItemId: definition.sourceItemId || execution.input_json?.itemId || null, idempotencyKey: `automation:${executionId}:${step.step_key}` });
        const result = queued.execution.status === "queued" ? await executeQueuedWorkFlowDomainCommand({ context, executionId: queued.execution.id }) : queued;
        if (!["succeeded"].includes(result.execution.status)) throw Object.assign(new Error(result.execution.error?.message || "The domain command did not succeed."), { code: result.execution.error?.code || "DOMAIN_COMMAND_FAILED", stepKey: step.step_key, stepType: step.step_type });
        const output = { executionId: result.execution.id, domainType, entityId: String(entityId), command, status: result.execution.status };
        await sql`UPDATE work_flow.step_executions SET status = 'succeeded', output_json = ${JSON.stringify(output)}::jsonb, finished_at = NOW() WHERE id = ${step.id}`;
        outputs.push({ key: step.step_key, type: step.step_type, ...output });
        continue;
      }
      throw Object.assign(new Error(`Step type ${step.step_type} requires a dedicated worker and was not executed.`), { code: "AUTOMATION_STEP_UNAVAILABLE", stepKey: step.step_key, stepType: step.step_type });
    }
    const output = { steps: outputs };
    await sql.transaction([
      sql`UPDATE work_flow.executions SET status = 'succeeded', output_json = ${JSON.stringify(output)}::jsonb, finished_at = NOW() WHERE id = ${executionId}`,
      sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, execution_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, ${execution.execution_principal_id}, 'automation.succeeded', 'automation_execution', ${executionId}, ${execution.correlation_id}, ${JSON.stringify(output)}::jsonb)`,
    ]);
    return { execution: { id: executionId, automationId: execution.automation_id, status: "succeeded", output, correlationId: execution.correlation_id } };
  } catch (error) {
    const failure = { code: error.code || "AUTOMATION_FAILED", message: error.message, stepKey: error.stepKey || null, stepType: error.stepType || null };
    if (error.stepKey) await sql`UPDATE work_flow.step_executions SET status = 'failed', error_json = ${JSON.stringify(failure)}::jsonb, finished_at = NOW() WHERE execution_id = ${executionId} AND step_key = ${error.stepKey}`;
    await sql.transaction([
      sql`UPDATE work_flow.executions SET status = 'failed', error_json = ${JSON.stringify(failure)}::jsonb, finished_at = NOW() WHERE id = ${executionId}`,
      sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, execution_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, ${execution.execution_principal_id}, 'automation.failed', 'automation_execution', ${executionId}, ${execution.correlation_id}, ${JSON.stringify(failure)}::jsonb)`,
    ]);
    return { execution: { id: executionId, automationId: execution.automation_id, status: "failed", error: failure, correlationId: execution.correlation_id } };
  }
}
