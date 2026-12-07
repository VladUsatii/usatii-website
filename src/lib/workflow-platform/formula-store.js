import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";
import { compileWorkFlowFormula, evaluateWorkFlowFormula } from "@/lib/workflow-platform/formula";
import { topologicalWorkFlowOrder } from "@/lib/workflow-platform/graph";
import { workFlowId } from "@/lib/workflow-platform/ids";

function hash(value) { return createHash("sha256").update(value).digest("hex"); }

export async function putWorkFlowFormulaDefinition({ context, schemaVersionId, columnId, input } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const versions = await sql`SELECT version_record.id, version_record.board_id, version_record.status FROM work_flow.board_schema_versions version_record WHERE version_record.id = ${schemaVersionId} AND version_record.organization_id = ${context.organizationId} LIMIT 1`;
  const version = versions[0]; if (!version) throw Object.assign(new Error("Schema version not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: version.board_id, permission: "board.configure" });
  const columns = await sql`SELECT column_record.id, column_record.board_id, version.label, version.field_type_key AS type FROM work_flow.columns column_record JOIN work_flow.column_versions version ON version.column_id = column_record.id WHERE version.schema_version_id = ${schemaVersionId} AND column_record.organization_id = ${context.organizationId} ORDER BY version.rank, column_record.id`;
  const target = columns.find((column) => column.id === columnId);
  if (!target || target.type !== "formula_result") throw Object.assign(new Error("Formula definitions require a formula result column in this schema version."), { code: "VALIDATION_FAILED", status: 400 });
  const compiled = compileWorkFlowFormula(input.expression, columns);
  const existing = await sql`SELECT column_id, ast_json FROM work_flow.formula_definitions WHERE schema_version_id = ${schemaVersionId} AND status <> 'retired'`;
  const formulaIds = new Set([...existing.map((row) => row.column_id), columnId]);
  const edges = existing.filter((row) => row.column_id !== columnId).flatMap((row) => collectColumnDependencies(row.ast_json).filter((dependency) => formulaIds.has(dependency)).map((dependency) => ({ from: dependency, to: row.column_id })));
  edges.push(...compiled.dependencies.filter((dependency) => formulaIds.has(dependency)).map((dependency) => ({ from: dependency, to: columnId })));
  topologicalWorkFlowOrder([...formulaIds], edges);
  const definitionId = workFlowId(); const definitionHash = hash(`${compiled.canonical}:${input.resultType}:${input.timezone || "UTC"}:${input.locale || "en-US"}:${input.precision ?? ""}`); const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.formula_definitions (id, organization_id, board_id, column_id, schema_version_id, expression, ast_json, result_type, timezone, locale, precision, definition_hash, status, validation_json) VALUES (${definitionId}, ${context.organizationId}, ${version.board_id}, ${columnId}, ${schemaVersionId}, ${input.expression}, ${JSON.stringify(compiled.ast)}::jsonb, ${input.resultType}, ${input.timezone || 'UTC'}, ${input.locale || 'en-US'}, ${input.precision ?? null}, ${definitionHash}, 'valid', ${JSON.stringify({ dependencies: compiled.dependencies })}::jsonb) ON CONFLICT (column_id, schema_version_id) DO UPDATE SET expression = EXCLUDED.expression, ast_json = EXCLUDED.ast_json, result_type = EXCLUDED.result_type, timezone = EXCLUDED.timezone, locale = EXCLUDED.locale, precision = EXCLUDED.precision, definition_hash = EXCLUDED.definition_hash, status = 'valid', validation_json = EXCLUDED.validation_json`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'formula.defined', 'column', ${columnId}, ${correlationId}, ${JSON.stringify({ boardId: version.board_id, schemaVersionId, expression: input.expression, dependencies: compiled.dependencies, resultType: input.resultType, definitionHash })}::jsonb)`,
  ]);
  return { formula: { columnId, schemaVersionId, expression: input.expression, dependencies: compiled.dependencies, resultType: input.resultType, timezone: input.timezone || "UTC", locale: input.locale || "en-US", precision: input.precision ?? null, definitionHash, status: "valid" } };
}

function collectColumnDependencies(node, output = []) {
  if (!node || typeof node !== "object") return output;
  if (node.type === "column" && node.columnId) output.push(node.columnId);
  for (const value of Object.values(node)) if (value && typeof value === "object") Array.isArray(value) ? value.forEach((entry) => collectColumnDependencies(entry, output)) : collectColumnDependencies(value, output);
  return [...new Set(output)];
}

export function evaluateWorkFlowFormulaDefinitions({ items = [], definitions = [], requireCompleteSources = false, columns = [] } = {}) {
  if (!definitions.length) return items;
  const ids = definitions.map((definition) => definition.column_id || definition.columnId);
  const idSet = new Set(ids);
  const order = topologicalWorkFlowOrder(ids, definitions.flatMap((definition) => {
    const columnId = definition.column_id || definition.columnId;
    const ast = definition.ast_json || definition.ast;
    return collectColumnDependencies(ast).filter((dependency) => idSet.has(dependency)).map((dependency) => ({ from: dependency, to: columnId }));
  }));
  const byId = new Map(definitions.map((definition) => [definition.column_id || definition.columnId, definition]));
  return items.map((item) => {
    const values = { ...(item.values || {}) }; const valueHealth = { ...(item.valueHealth || {}) };
    for (const columnId of order) {
      const definition = byId.get(columnId);
      const ast = definition.ast_json || definition.ast;
      const definitionHash = definition.definition_hash || definition.definitionHash;
      const incomplete = requireCompleteSources ? collectColumnDependencies(ast).filter((id) => {
        const health = valueHealth[id];
        return ["error", "redacted", "unavailable", "ambiguous"].includes(health?.health) || health?.code === "PARTIAL_SOURCE_ACCESS";
      }) : [];
      if (incomplete.length) {
        values[columnId] = null;
        valueHealth[columnId] = { health: "error", sourceKind: "formula", definitionHash, error: { code: "FORMULA_SOURCE_INCOMPLETE", message: "A source field is unavailable or incomplete.", dependencies: incomplete } };
        continue;
      }
      const evaluated = evaluateWorkFlowFormula(ast, values, { timezone: definition.timezone, locale: definition.locale, columnOptions: Object.fromEntries(columns.map(column => [column.id, column.settings?.options || []])) });
      values[columnId] = evaluated.ok ? evaluated.value : null;
      valueHealth[columnId] = evaluated.ok ? { health: "healthy", sourceKind: "formula", definitionHash } : { health: "error", sourceKind: "formula", error: evaluated.error, definitionHash };
    }
    return { ...item, values, valueHealth };
  });
}

export async function hydrateWorkFlowFormulaValues({ context, boardData, requireCompleteSources = false } = {}) {
  if (!boardData?.board?.activeSchemaVersionId) return boardData;
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  await assertWorkFlowBoardPermission({ ...context, boardId: boardData.board.id, permission: "item.read" });
  const rows = await sql`SELECT column_id, expression, ast_json, result_type, timezone, locale, precision, definition_hash FROM work_flow.formula_definitions WHERE organization_id = ${context.organizationId} AND board_id = ${boardData.board.id} AND schema_version_id = ${boardData.board.activeSchemaVersionId} AND status = 'valid'`;
  if (!rows.length) return boardData;
  const readableColumns = new Map(boardData.columns.map((column) => [column.id, column]));
  const authorizedRows = rows.filter((definition) => readableColumns.has(definition.column_id) && !["deny", "redact"].includes(readableColumns.get(definition.column_id)?.access?.readEffect) && collectColumnDependencies(definition.ast_json).every((columnId) => readableColumns.has(columnId) && !["deny", "redact"].includes(readableColumns.get(columnId)?.access?.readEffect)));
  const blocked = rows.filter(row => readableColumns.has(row.column_id) && !authorizedRows.includes(row));
  const safeItems = (boardData.items || []).map(item => ({ ...item, values: { ...item.values, ...Object.fromEntries(blocked.map(row => [row.column_id, null])) }, valueHealth: { ...item.valueHealth, ...Object.fromEntries(blocked.map(row => [row.column_id, { health: 'redacted', sourceKind: 'formula', code: 'PARTIAL_SOURCE_ACCESS' }])) } }));
  return { ...boardData, columns: boardData.columns.map(column => { const definition = authorizedRows.find(row => row.column_id === column.id); return definition ? { ...column, formula: { expression: definition.expression, resultType: definition.result_type, timezone: definition.timezone, locale: definition.locale, precision: definition.precision } } : column; }), items: evaluateWorkFlowFormulaDefinitions({ items: safeItems, definitions: authorizedRows, requireCompleteSources, columns: boardData.columns }) };
}
