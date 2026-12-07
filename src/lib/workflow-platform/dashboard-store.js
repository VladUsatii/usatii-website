import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId, workFlowRank, stableWorkFlowKey } from "@/lib/workflow-platform/ids";
import { resolveAllWorkFlowQueryItemIds, resolveWorkFlowQuery } from "@/lib/workflow-platform/query-store";

function required(value, name, max = 300) { const result = String(value || "").trim().slice(0, max); if (!result) throw Object.assign(new Error(`${name} is required.`), { code: "VALIDATION_FAILED", status: 400 }); return result; }
function digest(value) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

async function assertDashboard(context, dashboardId, write = false) {
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT * FROM work_flow.dashboards WHERE id = ${dashboardId} AND organization_id = ${context.organizationId} AND state = 'active' LIMIT 1`;
  const dashboard = rows[0];
  if (!dashboard) throw Object.assign(new Error("Dashboard not found."), { code: "NOT_FOUND", status: 404 });
  if (write && dashboard.owner_principal_id !== context.principalId) throw Object.assign(new Error("Only the dashboard owner can change it."), { code: "ACCESS_DENIED", status: 403 });
  if (!write && dashboard.visibility === "private" && dashboard.owner_principal_id !== context.principalId) throw Object.assign(new Error("You do not have access to this dashboard."), { code: "ACCESS_DENIED", status: 403 });
  return dashboard;
}

export async function listWorkFlowDashboards({ context } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const rows = await sql`SELECT dashboard.*, version.version_number, version.layout_json, version.filters_json, version.definition_hash FROM work_flow.dashboards dashboard LEFT JOIN work_flow.dashboard_versions version ON version.id = dashboard.active_version_id WHERE dashboard.organization_id = ${context.organizationId} AND dashboard.workspace_id = ${context.workspaceId} AND dashboard.state = 'active' AND (dashboard.visibility <> 'private' OR dashboard.owner_principal_id = ${context.principalId}) ORDER BY dashboard.created_at`;
  return rows.map((row) => ({ id: row.id, workspaceId: row.workspace_id, name: row.name, visibility: row.visibility, ownerPrincipalId: row.owner_principal_id, revision: String(row.revision), activeVersion: row.active_version_id ? { id: row.active_version_id, versionNumber: row.version_number, layout: row.layout_json, filters: row.filters_json, definitionHash: row.definition_hash } : null }));
}

export async function createWorkFlowDashboard({ context, input } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql(); const id = workFlowId(); const versionId = workFlowId(); const name = required(input?.name, "name"); const visibility = ["private", "workspace", "organization"].includes(input?.visibility) ? input.visibility : "workspace"; const layout = input?.layout || {}; const filters = input?.filters || {}; const definitionHash = digest({ layout, filters }); const correlationId = workFlowId();
  await sql.transaction([
    sql`INSERT INTO work_flow.dashboards (id, organization_id, workspace_id, name, owner_principal_id, visibility) VALUES (${id}, ${context.organizationId}, ${context.workspaceId}, ${name}, ${context.principalId}, ${visibility})`,
    sql`INSERT INTO work_flow.dashboard_versions (id, organization_id, dashboard_id, version_number, status, layout_json, filters_json, definition_hash, created_by_principal_id, published_at) VALUES (${versionId}, ${context.organizationId}, ${id}, 1, 'published', ${JSON.stringify(layout)}::jsonb, ${JSON.stringify(filters)}::jsonb, ${definitionHash}, ${context.principalId}, NOW())`,
    sql`UPDATE work_flow.dashboards SET active_version_id = ${versionId} WHERE id = ${id}`,
    sql`INSERT INTO work_flow.grants (id, organization_id, principal_id, role_id, resource_type, resource_id, granted_by_principal_id) SELECT ${workFlowId()}, ${context.organizationId}, ${context.principalId}, role.id, 'dashboard', ${id}, ${context.principalId} FROM work_flow.roles role WHERE role.organization_id = ${context.organizationId} AND role.stable_key = 'owner'`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, 'dashboard.published', 'dashboard', ${id}, ${correlationId}, ${JSON.stringify({ versionId, definitionHash })}::jsonb)`,
  ]);
  return { dashboard: { id, workspaceId: context.workspaceId, name, visibility, ownerPrincipalId: context.principalId, revision: "1", activeVersion: { id: versionId, versionNumber: 1, layout, filters, definitionHash } } };
}

export async function addWorkFlowWidget({ context, dashboardId, input } = {}) {
  await ensureWorkFlowPlatformSchema(); const dashboard = await assertDashboard(context, dashboardId, true); const boardId = String(input?.query?.boardId || "");
  const resolved = await resolveWorkFlowQuery({ context, boardId, viewVersionId: input?.query?.viewVersionId, query: input?.query?.query });
  const widgetType = ["number", "table", "chart", "timeline", "workload", "progress", "text"].includes(input?.type) ? input.type : "number";
  const title = required(input?.title, "title"); const query = { ...input.query, query: resolved.query, queryHash: resolved.hash }; const visualization = input?.visualization || {}; const sql = getWorkFlowSql(); const id = workFlowId(); const versionId = workFlowId(); const stableKey = stableWorkFlowKey(input?.stableKey || title, `widget_${id.slice(0, 8)}`);
  await sql.transaction([
    sql`INSERT INTO work_flow.widgets (id, organization_id, dashboard_id, stable_key, rank) VALUES (${id}, ${context.organizationId}, ${dashboardId}, ${stableKey}, ${workFlowRank(Date.now())})`,
    sql`INSERT INTO work_flow.widget_versions (id, organization_id, widget_id, dashboard_version_id, widget_type, title, query_json, visualization_json) VALUES (${versionId}, ${context.organizationId}, ${id}, ${dashboard.active_version_id}, ${widgetType}, ${title}, ${JSON.stringify(query)}::jsonb, ${JSON.stringify(visualization)}::jsonb)`,
    sql`UPDATE work_flow.widgets SET active_version_id = ${versionId} WHERE id = ${id}`,
  ]);
  return { widget: { id, dashboardId, stableKey, activeVersion: { id: versionId, widgetType, title, query, visualization } } };
}

export async function listWorkFlowWidgets({ context, dashboardId } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertDashboard(context, dashboardId, false);
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT widget.id, widget.dashboard_id, widget.stable_key, widget.rank, widget.revision,
      version.id AS version_id, version.widget_type, version.title, version.query_json,
      version.visualization_json, version.created_at
    FROM work_flow.widgets widget
    JOIN work_flow.widget_versions version ON version.id = widget.active_version_id
    WHERE widget.organization_id = ${context.organizationId}
      AND widget.dashboard_id = ${dashboardId}
      AND widget.state = 'active'
    ORDER BY widget.rank, widget.id
  `;
  return rows.map((row) => ({
    id: row.id,
    dashboardId: row.dashboard_id,
    stableKey: row.stable_key,
    revision: String(row.revision),
    activeVersion: {
      id: row.version_id,
      widgetType: row.widget_type,
      title: row.title,
      query: row.query_json,
      visualization: row.visualization_json,
      createdAt: row.created_at,
    },
  }));
}

export async function executeWorkFlowWidget({ context, widgetId, user, capabilities } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const rows = await sql`SELECT widget.id, widget.dashboard_id, version.widget_type, version.title, version.query_json, version.visualization_json, dashboard.visibility, dashboard.owner_principal_id FROM work_flow.widgets widget JOIN work_flow.widget_versions version ON version.id = widget.active_version_id JOIN work_flow.dashboards dashboard ON dashboard.id = widget.dashboard_id WHERE widget.id = ${widgetId} AND widget.organization_id = ${context.organizationId} LIMIT 1`;
  const widget = rows[0]; if (!widget) throw Object.assign(new Error("Widget not found."), { code: "NOT_FOUND", status: 404 }); await assertDashboard(context, widget.dashboard_id, false);
  const query = widget.query_json; const resolved = await resolveAllWorkFlowQueryItemIds({ context, boardId: query.boardId, viewVersionId: query.viewVersionId, query: query.query, maximum: 10000, user, capabilities });
  let value = resolved.itemIds.length; let grain = "items"; let partial = false;
  const aggregate = query.aggregate || "count";
  if (["sum", "average", "min", "max"].includes(aggregate)) {
    const numbers = resolved.items.map((item) => Number(item.values?.[query.columnId])).filter(Number.isFinite);
    value = aggregate === "sum" ? numbers.reduce((sum, number) => sum + number, 0) : aggregate === "average" ? (numbers.length ? numbers.reduce((sum, number) => sum + number, 0) / numbers.length : null) : aggregate === "min" ? (numbers.length ? Math.min(...numbers) : null) : (numbers.length ? Math.max(...numbers) : null); grain = query.columnId;
  }
  return { widget: { id: widget.id, title: widget.title, type: widget.widget_type }, result: { value, aggregate, grain, scope: { boardId: query.boardId, queryHash: resolved.queryHash, itemCount: resolved.itemIds.length }, freshness: { calculatedAt: new Date().toISOString(), boardRevision: resolved.boardRevision }, partial, redacted: false } };
}
