import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { createWorkFlowGroup, updateWorkFlowGroup } from "@/lib/workflow-platform/group-store";
import { assertWorkFlowBoardPermission, createWorkFlowBoard, createWorkFlowItem, createWorkFlowView, getWorkFlowBoard } from "@/lib/workflow-platform/store";

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function remapReferences(value, replacements) {
  if (Array.isArray(value)) return value.map((entry) => remapReferences(entry, replacements));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, remapReferences(entry, replacements)]));
  return typeof value === "string" && replacements.has(value) ? replacements.get(value) : value;
}

export async function duplicateWorkFlowBoard({ context, boardId, input = {}, idempotencyKey, domainActor } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.read" });
  const includeItems = input.includeItems !== false;
  const source = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId, includeItems, limit: 500 });
  if (!source) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  if (includeItems) {
    let offset = source.nextOffset;
    while (source.hasMoreItems) {
      const page = await getWorkFlowBoard({ organizationId: context.organizationId, principalId: context.principalId, boardId, includeItems: true, limit: 500, offset });
      source.items.push(...page.items);
      if (page.hasMoreItems && (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset)) throw new Error("Board copy could not advance to the next page.");
      source.hasMoreItems = page.hasMoreItems;
      offset = page.nextOffset;
    }
  }
  const includeViews = input.includeViews !== false;
  const includeUpdates = includeItems && input.includeUpdates !== false;
  const includeFiles = includeItems && input.includeFiles !== false;
  const includeForms = input.includeForms !== false;
  const includeAutomations = input.includeAutomations !== false;
  const includeSubscribers = input.includeSubscribers === true;
  const name = String(input.name || `${source.board.name} copy`).trim().slice(0, 300);
  const created = await createWorkFlowBoard({
    context,
    idempotencyKey,
    input: {
      name,
      workspaceId: input.workspaceId || source.board.workspaceId,
      folderId: input.folderId === undefined ? source.board.folderId : input.folderId,
      description: source.board.description || "",
      boardKind: source.board.boardKind,
      primaryDomainType: source.board.primaryDomainType,
      visibility: input.visibility || source.board.visibility,
      hierarchyMaxDepth: source.board.hierarchyMaxDepth,
      initialGroup: source.groups[0] ? { title: source.groups[0].title, color: source.groups[0].color } : undefined,
      columns: source.columns.map((column) => ({ label: column.label, description: column.description || "", type: column.type, required: column.required, readOnly: column.readOnly, settings: column.settings, validation: column.validation, defaultValue: column.defaultValue })),
    },
  });
  if (created.replayed) return { ...created, sourceBoardId: boardId };

  const groupMap = new Map();
  if (source.groups[0] && created.groups[0]) {
    groupMap.set(source.groups[0].id, created.groups[0].id);
    if (source.groups[0].description) await updateWorkFlowGroup({ context, boardId: created.board.id, groupId: created.groups[0].id, expectedRevision: created.groups[0].revision, input: { description: source.groups[0].description } });
  }
  for (const group of source.groups.slice(1)) {
    const result = await createWorkFlowGroup({ context, boardId: created.board.id, input: { title: group.title, description: group.description || "", color: group.color } });
    groupMap.set(group.id, result.group.id);
  }

  let copiedItems = 0; const itemMap = new Map();
  if (includeItems) {
    const sourceColumns = new Map(source.columns.map((column) => [column.id, column]));
    for (const item of [...source.items].sort((a, b) => a.depth - b.depth || String(a.rank).localeCompare(String(b.rank)))) {
      const values = Object.fromEntries(Object.entries(item.values || {}).flatMap(([columnId, value]) => sourceColumns.get(columnId) ? [[sourceColumns.get(columnId).stableKey, value]] : []));
      const result = await createWorkFlowItem({ context, boardId: created.board.id, input: { name: item.name, groupId: groupMap.get(item.groupId), parentItemId: item.parentItemId ? itemMap.get(item.parentItemId) : null, values }, idempotencyKey: `${idempotencyKey || created.board.id}:item:${item.id}`, domainActor });
      itemMap.set(item.id, result.item.id); copiedItems += 1;
    }
  }

  let copiedViews = 0;
  const replacements = new Map(source.columns.map((column, index) => [column.id, created.columns[index]?.id || column.id]));
  for (const [sourceGroupId, targetGroupId] of groupMap) replacements.set(sourceGroupId, targetGroupId);
  for (const [sourceItemId, targetItemId] of itemMap) replacements.set(sourceItemId, targetItemId);
  if (includeViews) {
    const sql = getWorkFlowSql();
    const rows = await sql`SELECT view_record.name, view_record.view_type, view_record.scope, version.query_json, version.presentation_json FROM work_flow.views view_record JOIN work_flow.view_versions version ON version.id = view_record.active_version_id WHERE view_record.organization_id = ${context.organizationId} AND view_record.board_id = ${boardId} AND view_record.state = 'active' ORDER BY view_record.rank`;
    for (const view of rows) {
      await createWorkFlowView({ context, boardId: created.board.id, input: { name: view.name, type: view.view_type, scope: view.scope, query: remapReferences(view.query_json, replacements), presentation: remapReferences(view.presentation_json, replacements) }, idempotencyKey: `${idempotencyKey || created.board.id}:view:${digest(view).slice(0, 20)}` });
      copiedViews += 1;
    }
  }
  const sql = getWorkFlowSql(); let copiedUpdates = 0; let copiedFiles = 0; let copiedForms = 0; let copiedAutomations = 0; let copiedSubscribers = 0;
  const updateMap = new Map();
  if (includeUpdates) {
    const threads = await sql`SELECT * FROM work_flow.threads WHERE organization_id = ${context.organizationId} AND board_id = ${boardId} AND state <> 'archived' ORDER BY created_at`;
    for (const thread of threads) {
      const targetId = thread.target_kind === "board" ? created.board.id : thread.target_kind === "item" ? itemMap.get(thread.target_id) : null;
      if (!targetId) continue;
      const threadId = workFlowId(); replacements.set(thread.id, threadId);
      await sql`INSERT INTO work_flow.threads (id, organization_id, board_id, target_kind, target_id, title, state, created_by_principal_id, resolved_by_principal_id, resolved_at) VALUES (${threadId}, ${context.organizationId}, ${created.board.id}, ${thread.target_kind}, ${targetId}, ${thread.title}, ${thread.state}, ${thread.created_by_principal_id}, ${thread.resolved_by_principal_id}, ${thread.resolved_at})`;
      const updates = await sql`SELECT * FROM work_flow.updates WHERE thread_id = ${thread.id} ORDER BY created_at, id`;
      for (const update of updates) {
        const updateId = workFlowId(); updateMap.set(update.id, updateId); replacements.set(update.id, updateId);
        await sql`INSERT INTO work_flow.updates (id, organization_id, thread_id, parent_update_id, author_principal_id, body_json, body_text, state, edited_at, deleted_at) VALUES (${updateId}, ${context.organizationId}, ${threadId}, ${update.parent_update_id ? updateMap.get(update.parent_update_id) || null : null}, ${update.author_principal_id}, ${update.body_json}, ${update.body_text}, ${update.state}, ${update.edited_at}, ${update.deleted_at})`;
        await sql`INSERT INTO work_flow.update_mentions (update_id, mentioned_principal_id) SELECT ${updateId}, mentioned_principal_id FROM work_flow.update_mentions WHERE update_id = ${update.id} ON CONFLICT DO NOTHING`;
        await sql`INSERT INTO work_flow.update_reactions (update_id, principal_id, reaction) SELECT ${updateId}, principal_id, reaction FROM work_flow.update_reactions WHERE update_id = ${update.id} ON CONFLICT DO NOTHING`;
        copiedUpdates += 1;
      }
    }
  }
  if (includeFiles) {
    const links = await sql`SELECT * FROM work_flow.asset_links WHERE organization_id = ${context.organizationId} AND state = 'active' AND ((target_kind = 'item' AND target_id = ANY(${[...itemMap.keys()]}::text[])) OR (target_kind = 'update' AND target_id = ANY(${[...updateMap.keys()]}::text[]))) ORDER BY created_at`;
    for (const link of links) {
      const targetId = link.target_kind === "item" ? itemMap.get(link.target_id) : updateMap.get(link.target_id); if (!targetId) continue;
      await sql`INSERT INTO work_flow.asset_links (id, organization_id, asset_id, asset_version_id, target_kind, target_id, label, rank, linked_by_principal_id, state) VALUES (${workFlowId()}, ${context.organizationId}, ${link.asset_id}, ${link.asset_version_id}, ${link.target_kind}, ${targetId}, ${link.label}, ${link.rank}, ${context.principalId}, 'active')`;
      copiedFiles += 1;
    }
  }
  if (includeForms) {
    const forms = await sql`SELECT form.*, version.* FROM work_flow.forms form JOIN work_flow.form_versions version ON version.id = form.active_version_id WHERE form.organization_id = ${context.organizationId} AND form.board_id = ${boardId} AND form.state <> 'archived' ORDER BY form.created_at`;
    for (const form of forms) {
      const formId = workFlowId(); const versionId = workFlowId(); const definition = { schema: remapReferences(form.schema_json, replacements), destination: remapReferences(form.destination_json, replacements), presentation: remapReferences(form.presentation_json, replacements), settings: remapReferences(form.settings_json, replacements) }; const slug = `${String(form.slug).slice(0, 70)}-${formId.slice(0, 8)}`;
      await sql.transaction([sql`INSERT INTO work_flow.forms (id, organization_id, board_id, name, slug, owner_principal_id, state, opens_at, closes_at, response_limit) VALUES (${formId}, ${context.organizationId}, ${created.board.id}, ${form.name}, ${slug}, ${context.principalId}, ${form.state}, ${form.opens_at}, ${form.closes_at}, ${form.response_limit})`, sql`INSERT INTO work_flow.form_versions (id, organization_id, form_id, version_number, status, schema_json, destination_json, presentation_json, settings_json, definition_hash, created_by_principal_id, published_at) VALUES (${versionId}, ${context.organizationId}, ${formId}, 1, ${form.status}, ${JSON.stringify(definition.schema)}::jsonb, ${JSON.stringify(definition.destination)}::jsonb, ${JSON.stringify(definition.presentation)}::jsonb, ${JSON.stringify(definition.settings)}::jsonb, ${digest(definition)}, ${context.principalId}, ${form.published_at})`, sql`UPDATE work_flow.forms SET active_version_id = ${versionId} WHERE id = ${formId}`]);
      copiedForms += 1;
    }
  }
  if (includeAutomations) {
    const automations = await sql`SELECT automation.*, version.* FROM work_flow.automations automation JOIN work_flow.automation_versions version ON version.id = automation.active_version_id WHERE automation.organization_id = ${context.organizationId} AND automation.board_id = ${boardId} AND automation.state = 'active' ORDER BY automation.created_at`;
    for (const automation of automations) {
      const automationId = workFlowId(); const versionId = workFlowId(); const definition = { trigger: remapReferences(automation.trigger_json, replacements), condition: remapReferences(automation.condition_json, replacements), steps: remapReferences(automation.steps_json, replacements), limits: automation.limits_json || {} };
      await sql.transaction([sql`INSERT INTO work_flow.automations (id, organization_id, board_id, name, owner_principal_id, enabled, state) VALUES (${automationId}, ${context.organizationId}, ${created.board.id}, ${automation.name}, ${context.principalId}, FALSE, 'active')`, sql`INSERT INTO work_flow.automation_versions (id, organization_id, automation_id, version_number, status, trigger_json, condition_json, steps_json, limits_json, definition_hash, created_by_principal_id, published_at) VALUES (${versionId}, ${context.organizationId}, ${automationId}, 1, ${automation.status}, ${JSON.stringify(definition.trigger)}::jsonb, ${JSON.stringify(definition.condition)}::jsonb, ${JSON.stringify(definition.steps)}::jsonb, ${JSON.stringify(definition.limits)}::jsonb, ${digest(definition)}, ${context.principalId}, ${automation.published_at})`, sql`UPDATE work_flow.automations SET active_version_id = ${versionId} WHERE id = ${automationId}`]);
      copiedAutomations += 1;
    }
  }
  if (includeSubscribers) {
    const result = await sql`INSERT INTO work_flow.grants (id, organization_id, principal_id, role_id, resource_type, resource_id, inherited, granted_by_principal_id, expires_at) SELECT gen_random_uuid(), organization_id, principal_id, role_id, 'board', ${created.board.id}, inherited, ${context.principalId}, expires_at FROM work_flow.grants WHERE organization_id = ${context.organizationId} AND resource_type = 'board' AND resource_id = ${boardId} AND principal_id <> ${context.principalId} ON CONFLICT DO NOTHING RETURNING id`;
    copiedSubscribers = result.length;
  }
  return { board: created.board, sourceBoardId: boardId, copiedItems, copiedViews, copiedGroups: groupMap.size, copiedUpdates, copiedFiles, copiedForms, copiedAutomations, copiedSubscribers, replayed: false };
}

export async function transitionWorkFlowBoard({ context, boardId, action, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema();
  await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.delete" });
  if (!["archive", "trash", "restore"].includes(action)) throw Object.assign(new Error("Unsupported board action."), { code: "VALIDATION_FAILED", status: 400 });
  const sql = getWorkFlowSql();
  const rows = await sql`SELECT * FROM work_flow.boards WHERE id = ${boardId} AND organization_id = ${context.organizationId} LIMIT 1`;
  const board = rows[0];
  if (!board) throw Object.assign(new Error("Board not found."), { code: "NOT_FOUND", status: 404 });
  if (expectedRevision === null || expectedRevision === undefined) throw Object.assign(new Error("The current board revision is required."), { code: "REVISION_REQUIRED", status: 428 });
  if (String(board.revision) !== String(expectedRevision)) throw Object.assign(new Error("The board changed after it was opened."), { code: "REVISION_CONFLICT", status: 409 });
  const state = action === "restore" ? "active" : action === "archive" ? "archived" : "trashed";
  const eventType = action === "restore" ? "board.restored" : action === "archive" ? "board.archived" : "board.trashed";
  const nextRevision = Number(board.revision) + 1; const correlationId = workFlowId();
  await sql.transaction([
    sql`UPDATE work_flow.boards SET state = ${state}, archived_at = ${state === "archived" ? new Date().toISOString() : null}, trashed_at = ${state === "trashed" ? new Date().toISOString() : null}, revision = revision + 1, updated_at = NOW() WHERE id = ${boardId} AND organization_id = ${context.organizationId} AND revision = ${Number(expectedRevision)}`,
    sql`INSERT INTO work_flow.audit_events (id, organization_id, actor_principal_id, action, resource_type, resource_id, correlation_id, before_json, after_json) VALUES (${workFlowId()}, ${context.organizationId}, ${context.principalId}, ${eventType}, 'board', ${boardId}, ${correlationId}, ${JSON.stringify({ state: board.state })}::jsonb, ${JSON.stringify({ state })}::jsonb)`,
    sql`INSERT INTO work_flow.activity_events (id, organization_id, board_id, target_kind, target_id, actor_principal_id, event_type, summary, details_json, visibility) VALUES (${workFlowId()}, ${context.organizationId}, ${boardId}, 'board', ${boardId}, ${context.principalId}, ${eventType}, ${action === "restore" ? "Board restored" : action === "archive" ? "Board archived" : "Board moved to trash"}, ${JSON.stringify({ previousState: board.state, state })}::jsonb, 'participants')`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'board', ${boardId}, ${nextRevision}, ${`workflow.${eventType}`}, ${JSON.stringify({ boardId, state })}::jsonb, ${correlationId})`,
  ]);
  return { board: { id: boardId, name: board.name, state, revision: String(nextRevision) } };
}

export async function listWorkFlowBoardActivity({ context, boardId, limit = 100 } = {}) {
  await ensureWorkFlowPlatformSchema(); await assertWorkFlowBoardPermission({ ...context, boardId, permission: "board.read" });
  const sql = getWorkFlowSql(); const take = Math.max(1, Math.min(200, Number(limit) || 100));
  const [activityRows, auditRows] = await Promise.all([
    sql`SELECT event.*, principal.display_name FROM work_flow.activity_events event LEFT JOIN work_flow.principals principal ON principal.id = event.actor_principal_id WHERE event.organization_id = ${context.organizationId} AND event.board_id = ${boardId} ORDER BY event.created_at DESC, event.id DESC LIMIT ${take}`,
    sql`SELECT audit.*, principal.display_name FROM work_flow.audit_events audit LEFT JOIN work_flow.principals principal ON principal.id = audit.actor_principal_id WHERE audit.organization_id = ${context.organizationId} AND (audit.resource_id = ${boardId} OR audit.before_json->>'boardId' = ${boardId} OR audit.after_json->>'boardId' = ${boardId}) ORDER BY audit.created_at DESC, audit.id DESC LIMIT ${take}`,
  ]);
  const activity = activityRows.map((row) => ({ id: row.id, boardId: row.board_id, targetKind: row.target_kind, targetId: row.target_id, eventType: row.event_type, summary: row.summary, details: row.details_json || {}, actor: row.actor_principal_id ? { id: row.actor_principal_id, name: row.display_name || "Team member" } : null, createdAt: row.created_at }));
  const audit = auditRows.map((row) => ({ id: row.id, boardId, targetKind: row.resource_type, targetId: row.resource_id, eventType: row.action, summary: String(row.action || "Board changed").replaceAll(".", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()), details: row.after_json || {}, actor: row.actor_principal_id ? { id: row.actor_principal_id, name: row.display_name || "Team member" } : null, createdAt: row.created_at }));
  const seen = new Set(); const events = [...activity, ...audit].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).filter((event) => { const key = `${event.eventType}:${event.targetId}:${new Date(event.createdAt).getTime()}`; if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, take);
  return { events };
}

export async function listWorkFlowRecovery({ context, boardId = null, limit = 200 } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql(); const take = Math.max(1, Math.min(500, Number(limit) || 200));
  const boardRows = await sql`
    SELECT board.id, board.name, board.description, board.state, board.revision, board.archived_at, board.trashed_at, board.updated_at
    FROM work_flow.boards board
    WHERE board.organization_id = ${context.organizationId} AND board.workspace_id = ${context.workspaceId} AND board.state IN ('archived','trashed')
      AND (board.visibility <> 'private' OR board.owner_principal_id = ${context.principalId} OR EXISTS (
        SELECT 1 FROM work_flow.grants grant_record JOIN work_flow.role_permissions permission ON permission.role_id = grant_record.role_id AND permission.permission = 'board.read' AND permission.effect = 'allow'
        WHERE grant_record.resource_type = 'board' AND grant_record.resource_id = board.id AND grant_record.principal_id = ${context.principalId} AND (grant_record.expires_at IS NULL OR grant_record.expires_at > NOW())
      ))
    ORDER BY COALESCE(board.trashed_at, board.archived_at, board.updated_at) DESC LIMIT ${take}`;
  let itemRows = [];
  if (boardId) {
    await assertWorkFlowBoardPermission({ ...context, boardId, permission: "item.read" });
    itemRows = await sql`SELECT item.id, item.board_id, item.group_id, item.parent_item_id, item.name, item.depth, item.state, item.revision, item.archived_at, item.trashed_at, item.updated_at, group_record.title AS group_title FROM work_flow.items item LEFT JOIN work_flow.groups group_record ON group_record.id = item.group_id WHERE item.organization_id = ${context.organizationId} AND item.board_id = ${boardId} AND item.state IN ('archived','trashed') ORDER BY COALESCE(item.trashed_at, item.archived_at, item.updated_at) DESC LIMIT ${take}`;
  }
  return {
    boards: boardRows.map((row) => ({ id: row.id, name: row.name, description: row.description, state: row.state, revision: String(row.revision), removedAt: row.trashed_at || row.archived_at || row.updated_at })),
    items: itemRows.map((row) => ({ id: row.id, boardId: row.board_id, groupId: row.group_id, groupTitle: row.group_title || "Group", parentItemId: row.parent_item_id, name: row.name, depth: Number(row.depth), state: row.state, revision: String(row.revision), removedAt: row.trashed_at || row.archived_at || row.updated_at })),
  };
}
