import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";

function dateCandidate(value, type) {
  if (type === "date" || type === "datetime") return value || null;
  if (type === "timeline") return value?.end || value?.start || null;
  return null;
}

function completionValue(value, column) {
  if (column.type === "boolean") return value === true;
  if (column.type !== "status") return false;
  return Boolean((column.settings || {}).options?.find((option) => String(option.id) === String(value))?.completion);
}

export async function listWorkFlowMyWork({ context, state = "open", limit = 100 } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const take = Math.max(1, Math.min(250, Number(limit) || 100));
  const sourceUserId = String(context.sourceUserId || "");
  if (!sourceUserId) return { items: [], total: 0 };

  const assignedRows = await sql`
    SELECT DISTINCT ON (item.id)
      item.*, board.name AS board_name, board.workspace_id, group_record.title AS group_title,
      assignment_column.id AS assignment_column_id, assignment_version.label AS assignment_column_label
    FROM work_flow.items item
    JOIN work_flow.boards board ON board.id = item.board_id
      AND board.organization_id = ${context.organizationId}
      AND board.state = 'active'
    JOIN work_flow.groups group_record ON group_record.id = item.group_id AND group_record.state = 'active'
    JOIN work_flow.cell_values assignment_value ON assignment_value.item_id = item.id
      AND assignment_value.organization_id = ${context.organizationId}
    JOIN work_flow.columns assignment_column ON assignment_column.id = assignment_value.column_id
    JOIN work_flow.column_versions assignment_version ON assignment_version.column_id = assignment_column.id
      AND assignment_version.schema_version_id = item.schema_version_id
      AND assignment_version.field_type_key IN ('person_refs', 'assignee_refs')
    WHERE item.organization_id = ${context.organizationId}
      AND item.state = 'active'
      AND jsonb_typeof(assignment_value.structured_value_json) = 'array'
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(assignment_value.structured_value_json) assignee
        WHERE (assignee ->> 'id' = ${sourceUserId} AND COALESCE(assignee ->> 'type', 'person') = 'person')
          OR (
            assignee ->> 'type' = 'team'
            AND assignee ->> 'id' IN (
              SELECT regexp_replace(lower(trim(COALESCE(department, ''))), '[^a-z0-9]+', '_', 'g')
              FROM portal_employee_profiles WHERE user_id::text = ${sourceUserId}
            )
          )
      )
      AND (
        board.visibility <> 'private'
        OR board.owner_principal_id = ${context.principalId}
        OR EXISTS (
          SELECT 1 FROM work_flow.grants grant_record
          JOIN work_flow.role_permissions permission ON permission.role_id = grant_record.role_id
            AND permission.permission = 'board.read' AND permission.effect = 'allow'
          WHERE grant_record.resource_type = 'board'
            AND grant_record.resource_id = board.id
            AND grant_record.principal_id = ${context.principalId}
            AND (grant_record.expires_at IS NULL OR grant_record.expires_at > NOW())
        )
      )
    ORDER BY item.id, assignment_version.rank, assignment_column.id
    LIMIT ${take}
  `;
  if (!assignedRows.length) return { items: [], total: 0 };

  const itemIds = assignedRows.map((row) => row.id);
  const detailRows = await sql`
    SELECT value.item_id, column_record.id AS column_id, version.label, version.field_type_key,
      version.settings_json, value.structured_value_json
    FROM work_flow.cell_values value
    JOIN work_flow.columns column_record ON column_record.id = value.column_id
    JOIN work_flow.column_versions version ON version.column_id = column_record.id
      AND version.schema_version_id = value.schema_version_id
    WHERE value.organization_id = ${context.organizationId}
      AND value.item_id = ANY(${itemIds}::uuid[])
    ORDER BY version.rank, column_record.id
  `;
  const details = new Map();
  for (const row of detailRows) {
    if (!details.has(row.item_id)) details.set(row.item_id, []);
    details.get(row.item_id).push({ id: row.column_id, label: row.label, type: row.field_type_key, settings: row.settings_json || {}, value: row.structured_value_json });
  }
  const today = new Date().toISOString().slice(0, 10);
  const items = assignedRows.map((row) => {
    const fields = details.get(row.id) || [];
    const dueAt = fields.map((field) => dateCandidate(field.value, field.type)).filter(Boolean).sort()[0] || null;
    const completed = fields.some((field) => completionValue(field.value, field));
    return {
      id: row.id,
      boardId: row.board_id,
      boardName: row.board_name,
      workspaceId: row.workspace_id,
      groupId: row.group_id,
      groupTitle: row.group_title,
      name: row.name,
      revision: String(row.revision),
      assignmentColumn: { id: row.assignment_column_id, label: row.assignment_column_label },
      dueAt,
      completed,
      overdue: Boolean(!completed && dueAt && String(dueAt).slice(0, 10) < today),
      fields,
      deepLink: `/dashboard?tab=workflow&board=${row.board_id}&target=item:${row.id}`,
    };
  }).filter((item) => state === "all" || (state === "completed" ? item.completed : !item.completed));
  items.sort((left, right) => Number(right.overdue) - Number(left.overdue) || String(left.dueAt || "9999").localeCompare(String(right.dueAt || "9999")) || left.name.localeCompare(right.name));
  return { items, total: items.length };
}
