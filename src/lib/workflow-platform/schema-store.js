import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId, workFlowRank, stableWorkFlowKey } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";
import { validateWorkFlowColumnDefinition } from "@/lib/workflow-platform/field-registry";
import { compileWorkFlowFormula } from "@/lib/workflow-platform/formula";
import { topologicalWorkFlowOrder } from "@/lib/workflow-platform/graph";

function digest(value) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function validationError(message, fieldErrors = []) { return Object.assign(new Error(message), { code: "VALIDATION_FAILED", status: 400, fieldErrors }); }

export async function createWorkFlowSchemaDraft({ context, boardId, changeSummary = "" } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" }); const sql = getWorkFlowSql();
  const boards = await sql`SELECT * FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`; const board = boards[0]; if (!board) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  const drafts = await sql`SELECT id, version_number FROM work_flow.board_schema_versions WHERE board_id = ${boardId} AND status = 'draft' ORDER BY version_number DESC LIMIT 1`; if (drafts[0]) return { schemaVersion: { id: drafts[0].id, versionNumber: drafts[0].version_number, status: "draft" }, replayed: true };
  const numbers = await sql`SELECT COALESCE(MAX(version_number), 0)::integer AS maximum FROM work_flow.board_schema_versions WHERE board_id = ${boardId}`; const id = workFlowId(); const versionNumber = Number(numbers[0].maximum) + 1;
  const currentColumns = await sql`SELECT column_record.id AS stable_column_id, version.* FROM work_flow.columns column_record JOIN work_flow.column_versions version ON version.column_id = column_record.id AND version.schema_version_id = ${board.active_schema_version_id} WHERE column_record.board_id = ${boardId}`;
  const queries = [sql`INSERT INTO work_flow.board_schema_versions (id, organization_id, board_id, version_number, status, change_summary) VALUES (${id}, ${context.organizationId}, ${boardId}, ${versionNumber}, 'draft', ${String(changeSummary || '').slice(0, 1000)})`];
  for (const column of currentColumns) queries.push(sql`INSERT INTO work_flow.column_versions (id, organization_id, column_id, schema_version_id, label, description, field_type_key, field_type_version, rank, width, required, read_only, settings_json, validation_json, default_value_json, binding_id) VALUES (${workFlowId()}, ${context.organizationId}, ${column.stable_column_id}, ${id}, ${column.label}, ${column.description}, ${column.field_type_key}, ${column.field_type_version}, ${column.rank}, ${column.width}, ${column.required}, ${column.read_only}, ${JSON.stringify(column.settings_json)}::jsonb, ${JSON.stringify(column.validation_json)}::jsonb, ${column.default_value_json === null ? null : JSON.stringify(column.default_value_json)}::jsonb, ${column.binding_id})`);
  queries.push(sql`INSERT INTO work_flow.formula_definitions (id, organization_id, board_id, column_id, schema_version_id, expression, ast_json, result_type, timezone, locale, precision, definition_hash, status, validation_json)
    SELECT gen_random_uuid(), organization_id, board_id, column_id, ${id}, expression, ast_json, result_type, timezone, locale, precision, definition_hash, status, validation_json
    FROM work_flow.formula_definitions WHERE schema_version_id = ${board.active_schema_version_id} AND organization_id = ${context.organizationId} AND board_id = ${boardId} AND status <> 'retired'`);
  await sql.transaction(queries); return { schemaVersion: { id, boardId, versionNumber, status: "draft", changeSummary } };
}

export async function addWorkFlowDraftColumn({ context, boardId, schemaVersionId, input } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" }); const sql = getWorkFlowSql();
  const drafts = await sql`SELECT id FROM work_flow.board_schema_versions WHERE id = ${schemaVersionId} AND board_id = ${boardId} AND organization_id = ${context.organizationId} AND status = 'draft' LIMIT 1`; if (!drafts[0]) throw Object.assign(new Error("Editable schema draft not found."), { code: "NOT_FOUND", status: 404 });
  const validated = validateWorkFlowColumnDefinition(input); if (!validated.ok) throw validationError("Column definition is invalid.", validated.errors);
  const keyBase = stableWorkFlowKey(input.stableKey || validated.value.label); const existing = await sql`SELECT stable_key FROM work_flow.columns WHERE board_id = ${boardId}`; const keys = new Set(existing.map((row) => row.stable_key)); let stableKey = keyBase; let suffix = 2; while (keys.has(stableKey)) stableKey = `${keyBase}_${suffix++}`;
  const columnId = workFlowId(); const versionId = workFlowId(); const ranks = await sql`SELECT COUNT(*)::integer AS count FROM work_flow.column_versions WHERE schema_version_id = ${schemaVersionId}`; const rank = workFlowRank(ranks[0].count);
  await sql.transaction([
    sql`INSERT INTO work_flow.columns (id, organization_id, board_id, stable_key, created_in_schema_version) VALUES (${columnId}, ${context.organizationId}, ${boardId}, ${stableKey}, ${schemaVersionId})`,
    sql`INSERT INTO work_flow.column_versions (id, organization_id, column_id, schema_version_id, label, description, field_type_key, rank, width, required, read_only, settings_json, validation_json, default_value_json) VALUES (${versionId}, ${context.organizationId}, ${columnId}, ${schemaVersionId}, ${validated.value.label}, ${validated.value.description || ''}, ${validated.value.type}, ${rank}, ${validated.value.width || null}, ${validated.value.required}, ${validated.value.readOnly}, ${JSON.stringify(validated.value.settings)}::jsonb, ${JSON.stringify(validated.value.validation)}::jsonb, ${validated.value.defaultValue === null ? null : JSON.stringify(validated.value.defaultValue)}::jsonb)`,
  ]);
  return { column: { id: columnId, stableKey, schemaVersionId, label: validated.value.label, type: validated.value.type, rank, required: validated.value.required, readOnly: validated.value.readOnly, settings: validated.value.settings, validation: validated.value.validation, defaultValue: validated.value.defaultValue } };
}

export async function updateWorkFlowDraftColumn({ context, boardId, schemaVersionId, columnId, input } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" }); const sql = getWorkFlowSql();
  const rows = await sql`SELECT column_record.id AS stable_column_id, column_record.stable_key, version.* FROM work_flow.columns column_record JOIN work_flow.column_versions version ON version.column_id = column_record.id WHERE column_record.id = ${columnId} AND column_record.board_id = ${boardId} AND column_record.organization_id = ${context.organizationId} AND version.schema_version_id = ${schemaVersionId} AND EXISTS (SELECT 1 FROM work_flow.board_schema_versions schema_version WHERE schema_version.id = version.schema_version_id AND schema_version.status = 'draft') LIMIT 1`;
  const column = rows[0]; if (!column) throw Object.assign(new Error("Editable column definition not found."), { code: "NOT_FOUND", status: 404 });
  const candidate = { label: input.label ?? column.label, description: input.description ?? column.description, type: column.field_type_key, width: input.width === undefined ? column.width : input.width, required: input.required ?? column.required, readOnly: input.readOnly ?? column.read_only, settings: input.settings ?? column.settings_json, validation: input.validation ?? column.validation_json, defaultValue: input.defaultValue === undefined ? column.default_value_json : input.defaultValue };
  const validated = validateWorkFlowColumnDefinition(candidate); if (!validated.ok) throw validationError("Column definition is invalid.", validated.errors);
  await sql`UPDATE work_flow.column_versions SET label = ${validated.value.label}, description = ${validated.value.description || ''}, width = ${validated.value.width || null}, required = ${validated.value.required}, read_only = ${validated.value.readOnly}, settings_json = ${JSON.stringify(validated.value.settings)}::jsonb, validation_json = ${JSON.stringify(validated.value.validation)}::jsonb, default_value_json = ${validated.value.defaultValue === null ? null : JSON.stringify(validated.value.defaultValue)}::jsonb WHERE schema_version_id = ${schemaVersionId} AND column_id = ${columnId}`;
  return { column: { id: columnId, stableKey: column.stable_key, schemaVersionId, ...validated.value } };
}

export async function duplicateWorkFlowDraftColumn({ context, boardId, schemaVersionId, columnId } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" }); const sql = getWorkFlowSql();
  const rows = await sql`SELECT column_record.stable_key, version.* FROM work_flow.columns column_record JOIN work_flow.column_versions version ON version.column_id = column_record.id WHERE column_record.id = ${columnId} AND column_record.board_id = ${boardId} AND column_record.organization_id = ${context.organizationId} AND version.schema_version_id = ${schemaVersionId} AND EXISTS (SELECT 1 FROM work_flow.board_schema_versions WHERE id = ${schemaVersionId} AND status = 'draft') LIMIT 1`;
  const source = rows[0]; if (!source) throw Object.assign(new Error("Editable column definition not found."), { code: "NOT_FOUND", status: 404 });
  if (source.field_type_key === "name") throw Object.assign(new Error("The primary task column cannot be duplicated."), { code: "VALIDATION_FAILED", status: 400 });
  const columnIdNew = workFlowId(); const versionId = workFlowId(); const existing = await sql`SELECT stable_key FROM work_flow.columns WHERE board_id = ${boardId}`; const keys = new Set(existing.map((row) => row.stable_key)); const base = stableWorkFlowKey(`${source.stable_key}_copy`); let stableKey = base; let suffix = 2; while (keys.has(stableKey)) stableKey = `${base}_${suffix++}`;
  const count = await sql`SELECT COUNT(*)::integer AS count FROM work_flow.column_versions WHERE schema_version_id = ${schemaVersionId}`; const rank = workFlowRank(count[0].count);
  await sql.transaction([
    sql`INSERT INTO work_flow.columns (id, organization_id, board_id, stable_key, created_in_schema_version) VALUES (${columnIdNew}, ${context.organizationId}, ${boardId}, ${stableKey}, ${schemaVersionId})`,
    sql`INSERT INTO work_flow.column_versions (id, organization_id, column_id, schema_version_id, label, description, field_type_key, field_type_version, rank, width, required, read_only, settings_json, validation_json, default_value_json) VALUES (${versionId}, ${context.organizationId}, ${columnIdNew}, ${schemaVersionId}, ${`${source.label} copy`}, ${source.description}, ${source.field_type_key}, ${source.field_type_version}, ${rank}, ${source.width}, FALSE, ${source.read_only}, ${JSON.stringify(source.settings_json)}::jsonb, ${JSON.stringify(source.validation_json)}::jsonb, ${source.default_value_json === null ? null : JSON.stringify(source.default_value_json)}::jsonb)`,
  ]);
  return { column: { id: columnIdNew, stableKey, schemaVersionId, label: `${source.label} copy`, type: source.field_type_key, rank } };
}

export async function deleteWorkFlowDraftColumn({ context, boardId, schemaVersionId, columnId } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.configure" }); const sql = getWorkFlowSql();
  const rows = await sql`SELECT version.field_type_key FROM work_flow.column_versions version JOIN work_flow.columns column_record ON column_record.id = version.column_id WHERE version.column_id = ${columnId} AND version.schema_version_id = ${schemaVersionId} AND column_record.board_id = ${boardId} AND column_record.organization_id = ${context.organizationId} AND EXISTS (SELECT 1 FROM work_flow.board_schema_versions WHERE id = ${schemaVersionId} AND status = 'draft') LIMIT 1`;
  if (!rows[0]) throw Object.assign(new Error("Editable column definition not found."), { code: "NOT_FOUND", status: 404 });
  if (rows[0].field_type_key === "name") throw Object.assign(new Error("The primary task column cannot be deleted."), { code: "VALIDATION_FAILED", status: 400 });
  await sql.transaction([
    sql`DELETE FROM work_flow.formula_definitions WHERE schema_version_id = ${schemaVersionId} AND column_id = ${columnId}`,
    sql`DELETE FROM work_flow.column_versions WHERE schema_version_id = ${schemaVersionId} AND column_id = ${columnId}`,
  ]);
  return { columnId, deleted: true };
}

export async function validateWorkFlowSchemaDraft({ context, schemaVersionId } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql(); const versions = await sql`SELECT * FROM work_flow.board_schema_versions WHERE id = ${schemaVersionId} AND organization_id = ${context.organizationId} AND status = 'draft' LIMIT 1`; const version = versions[0]; if (!version) throw Object.assign(new Error("Schema draft not found."), { code: "NOT_FOUND", status: 404 }); await assertWorkFlowBoardPermission({ ...context, boardId: version.board_id, permission: "board.configure" });
  const columns = await sql`SELECT column_record.id AS stable_column_id, column_record.stable_key, column_version.* FROM work_flow.columns column_record JOIN work_flow.column_versions column_version ON column_version.column_id = column_record.id WHERE column_version.schema_version_id = ${schemaVersionId} ORDER BY column_version.rank, column_record.id`;
  const errors = []; if (columns.filter((column) => column.field_type_key === "name").length !== 1) errors.push({ code: "NAME_COLUMN_COUNT", message: "A schema requires exactly one name column." });
  const labels = new Set();
  for (const column of columns) {
    const level = column.settings_json?.sourceLevel === "subitem" ? "subitem" : "item";
    const key = level + ":" + column.label.trim().toLowerCase();
    if (labels.has(key)) errors.push({ code: "DUPLICATE_COLUMN_LABEL", columnId: column.stable_column_id, message: `Duplicate column label: ${column.label}.` });
    labels.add(key);
  }
  const formulas = await sql`SELECT * FROM work_flow.formula_definitions WHERE schema_version_id = ${schemaVersionId} AND status <> 'retired'`; const formulaEdges = [];
  for (const formula of formulas) { try { const compiled = compileWorkFlowFormula(formula.expression, columns.map((column) => ({ id: column.stable_column_id, label: column.label, type: column.field_type_key }))); for (const dependency of compiled.dependencies) { const sourceFormula = formulas.find((entry) => entry.column_id === dependency); if (sourceFormula) formulaEdges.push({ from: sourceFormula.id, to: formula.id }); } } catch (error) { errors.push({ code: error.code || "FORMULA_INVALID", formulaId: formula.id, message: error.message }); } }
  try { topologicalWorkFlowOrder(formulas.map((formula) => formula.id), formulaEdges); } catch (error) { errors.push({ code: "FORMULA_CYCLE", message: error.message }); }
  const dependentChecks = await Promise.all([
    sql`SELECT COUNT(*)::integer AS count FROM work_flow.views view_record JOIN work_flow.view_versions version_record ON version_record.view_id = view_record.id WHERE view_record.board_id = ${version.board_id} AND version_record.status = 'published'`,
    sql`SELECT COUNT(*)::integer AS count FROM work_flow.forms WHERE board_id = ${version.board_id} AND state = 'published'`,
    sql`SELECT COUNT(*)::integer AS count FROM work_flow.automations WHERE board_id = ${version.board_id} AND enabled = TRUE`,
  ]);
  const definition = columns.map((column) => ({ id: column.stable_column_id, stableKey: column.stable_key, label: column.label, type: column.field_type_key, required: column.required, readOnly: column.read_only, settings: column.settings_json, validation: column.validation_json, defaultValue: column.default_value_json }));
  return { valid: errors.length === 0, errors, definitionHash: digest(definition), columns: definition, dependentResources: { publishedViews: dependentChecks[0][0].count, publishedForms: dependentChecks[1][0].count, enabledAutomations: dependentChecks[2][0].count } };
}

export async function publishWorkFlowSchemaDraft({ context, schemaVersionId, expectedBoardRevision } = {}) {
  const validation = await validateWorkFlowSchemaDraft({ context, schemaVersionId }); if (!validation.valid) throw validationError("Schema draft cannot be published.", validation.errors);
  const sql = getWorkFlowSql(); const versions = await sql`SELECT * FROM work_flow.board_schema_versions WHERE id = ${schemaVersionId} LIMIT 1`; const version = versions[0]; const boards = await sql`SELECT revision, active_schema_version_id FROM work_flow.boards WHERE id = ${version.board_id} AND organization_id = ${context.organizationId} LIMIT 1`; const board = boards[0];
  if (expectedBoardRevision === null || expectedBoardRevision === undefined) throw Object.assign(new Error("The current board revision is required."), { code: "REVISION_REQUIRED", status: 428 }); if (String(board.revision) !== String(expectedBoardRevision)) throw Object.assign(new Error("The board changed after the schema draft was opened."), { code: "REVISION_CONFLICT", status: 409, details: { expectedRevision: String(expectedBoardRevision), currentRevision: String(board.revision) } });
  const correlationId = workFlowId(); await sql.transaction([
    sql`UPDATE work_flow.board_schema_versions SET status = 'retired' WHERE id = ${board.active_schema_version_id} AND status = 'published'`,
    sql`UPDATE work_flow.board_schema_versions SET status = 'published', definition_hash = ${validation.definitionHash}, published_at = NOW(), published_by_principal_id = ${context.principalId} WHERE id = ${schemaVersionId} AND status = 'draft'`,
    sql`UPDATE work_flow.boards SET active_schema_version_id = ${schemaVersionId}, revision = revision + 1, updated_at = NOW() WHERE id = ${version.board_id} AND revision = ${Number(expectedBoardRevision)}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'schema.published', 'board', ${version.board_id}, ${correlationId}, ${JSON.stringify({ schemaVersionId: board.active_schema_version_id })}::jsonb, ${JSON.stringify({ schemaVersionId, definitionHash: validation.definitionHash })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'board', ${version.board_id}, ${Number(board.revision) + 1}, 'workflow.board.schema.published', ${JSON.stringify({ boardId: version.board_id, schemaVersionId, previousSchemaVersionId: board.active_schema_version_id })}::jsonb, ${correlationId})`,
  ]);
  return { boardId: version.board_id, schemaVersionId, definitionHash: validation.definitionHash, boardRevision: String(Number(board.revision) + 1) };
}
