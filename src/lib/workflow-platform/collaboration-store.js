import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { resolveWorkFlowMentions, WORK_FLOW_MENTION_PUSH_TOPIC } from "@/lib/workflow-platform/mentions";
import { dispatchWorkFlowMentionPushes } from "@/lib/workflow-platform/notification-delivery";
import { workFlowId } from "@/lib/workflow-platform/ids";
import { assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";

function text(value, name, max) {
  const result = String(value || "").trim().slice(0, max);
  if (!result) throw Object.assign(new Error(`${name} is required.`), { code: "VALIDATION_FAILED", status: 400 });
  return result;
}

async function authorizeTarget(context, targetKind, targetId, permission) {
  const sql = getWorkFlowSql();
  let boardId = targetKind === "board" ? targetId : null;
  if (targetKind === "item") {
    const rows = await sql`SELECT board_id FROM work_flow.items WHERE id = ${targetId} AND organization_id = ${context.organizationId} LIMIT 1`;
    boardId = rows[0]?.board_id;
  }
  if (!boardId) throw Object.assign(new Error("Collaboration target not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId, permission });
  return boardId;
}

export async function listWorkFlowMentionCandidates({ context, boardId }) {
  const rows = await getWorkFlowSql()`
    SELECT principal.id, principal.display_name, principal.source_id, principal.source_system
    FROM work_flow.principals principal
    JOIN work_flow.boards board ON board.id = ${boardId} AND board.organization_id = principal.organization_id
    LEFT JOIN work_flow.grants grant_record ON grant_record.principal_id = principal.id
      AND grant_record.organization_id = principal.organization_id AND grant_record.resource_type = 'board'
      AND grant_record.resource_id = board.id AND (grant_record.expires_at IS NULL OR grant_record.expires_at > NOW())
    LEFT JOIN work_flow.role_permissions permission ON permission.role_id = grant_record.role_id AND permission.permission = 'item.read'
    WHERE principal.organization_id = ${context.organizationId} AND principal.active = TRUE AND principal.principal_type = 'user'
    GROUP BY principal.id, board.id
    HAVING NOT COALESCE(BOOL_OR(permission.effect = 'deny'), FALSE)
      AND (board.visibility <> 'private' OR principal.id = board.owner_principal_id OR COALESCE(BOOL_OR(permission.effect = 'allow'), FALSE))
    ORDER BY principal.display_name
  `;
  return rows.map((row) => ({ id: row.id, displayName: row.display_name, sourceUserId: row.source_system === "usatii" ? row.source_id : null }));
}

async function mentionRecipients({ context, boardId, input, bodyText }) {
  if (!bodyText.includes("@") && !input?.mentionPrincipalIds?.length) return [];
  return resolveWorkFlowMentions({ bodyText, candidates: await listWorkFlowMentionCandidates({ context, boardId }), explicitIds: input?.mentionPrincipalIds || [] });
}

function appendMentionNotifications({ queries, sql, context, recipients, boardId, targetKind, targetId, threadId, updateId, eventId, bodyText, correlationId }) {
  const deepLink = `/dashboard?tab=workflow&board=${encodeURIComponent(boardId)}&target=${encodeURIComponent(targetKind)}:${encodeURIComponent(targetId)}&thread=${threadId}`;
  for (const principal of recipients) {
    const notificationId = workFlowId();
    queries.push(
      sql`INSERT INTO work_flow.update_mentions (update_id, mentioned_principal_id) VALUES (${updateId}, ${principal.id}) ON CONFLICT DO NOTHING`,
      sql`INSERT INTO work_flow.notifications (id, organization_id, principal_id, event_type, title, preview, target_kind, target_id, deep_link, source_event_id) VALUES (${notificationId}, ${context.organizationId}, ${principal.id}, 'mention', 'You were mentioned in Work Flow', ${bodyText.slice(0, 500)}, ${targetKind}, ${targetId}, ${deepLink}, ${eventId})`,
    );
    const payload = { boardId, updateId, principalId: principal.id, userId: principal.sourceUserId, notification: { id: notificationId, eventType: "workflow_mention", summary: bodyText.slice(0, 500), dedupeKey: `workflow-mention:${notificationId}`, fieldDiff: { workflowNotificationId: notificationId, rowId: targetKind === "item" ? targetId : null, boardId, threadId, updateId, webDeepLink: deepLink } } };
    queries.push(sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'notification', ${notificationId}, 1, ${WORK_FLOW_MENTION_PUSH_TOPIC}, ${JSON.stringify(payload)}::jsonb, ${correlationId})`);
  }
}

function isMondayUpdate(body) {
  return body?.type === "monday_update" && body.source?.system === "monday";
}

function displayUpdateAuthor(update) {
  if (!isMondayUpdate(update.body)) return update;
  const sourceName = update.body.source.author?.name;
  return {
    ...update,
    authorPrincipalId: null,
    authorName: (typeof sourceName === "string" && sourceName.trim()) || "Unknown Monday author",
  };
}

export async function listWorkFlowThreads({ context, targetKind, targetId } = {}) {
  await ensureWorkFlowPlatformSchema();
  const boardId = await authorizeTarget(context, targetKind, targetId, "item.read");
  const sql = getWorkFlowSql();
  const rows = await sql`
    SELECT thread.*, COALESCE(JSON_AGG(JSON_BUILD_OBJECT('id', update_record.id, 'parentUpdateId', update_record.parent_update_id, 'authorPrincipalId', update_record.author_principal_id, 'authorName', author.display_name, 'body', update_record.body_json, 'bodyText', update_record.body_text, 'state', update_record.state, 'revision', update_record.revision::text, 'createdAt', update_record.created_at, 'updatedAt', update_record.updated_at) ORDER BY update_record.created_at) FILTER (WHERE update_record.id IS NOT NULL), '[]') AS updates
    FROM work_flow.threads thread LEFT JOIN work_flow.updates update_record ON update_record.thread_id = thread.id
    LEFT JOIN work_flow.principals author ON author.id = update_record.author_principal_id AND author.organization_id = thread.organization_id
    WHERE thread.organization_id = ${context.organizationId} AND thread.target_kind = ${targetKind} AND thread.target_id = ${targetId} AND thread.state <> 'archived'
    GROUP BY thread.id ORDER BY thread.updated_at DESC
  `;
  const updateIds = rows.flatMap((row) => row.updates || []).map((update) => update.id);
  const [reactions, mentions] = updateIds.length ? await Promise.all([
    sql`SELECT update_id, reaction, COUNT(*)::int AS count, BOOL_OR(principal_id = ${context.principalId}) AS reacted_by_me FROM work_flow.update_reactions WHERE update_id = ANY(${updateIds}::uuid[]) GROUP BY update_id, reaction ORDER BY reaction`,
    sql`SELECT mention.update_id, mention.mentioned_principal_id, principal.display_name FROM work_flow.update_mentions mention JOIN work_flow.principals principal ON principal.id = mention.mentioned_principal_id WHERE mention.update_id = ANY(${updateIds}::uuid[]) ORDER BY principal.display_name`,
  ]) : [[], []];
  const reactionMap = new Map(); const mentionMap = new Map();
  for (const reaction of reactions) { if (!reactionMap.has(reaction.update_id)) reactionMap.set(reaction.update_id, []); reactionMap.get(reaction.update_id).push({ reaction: reaction.reaction, count: Number(reaction.count), reactedByMe: reaction.reacted_by_me }); }
  for (const mention of mentions) { if (!mentionMap.has(mention.update_id)) mentionMap.set(mention.update_id, []); mentionMap.get(mention.update_id).push({ principalId: mention.mentioned_principal_id, displayName: mention.display_name }); }
  const candidates = await listWorkFlowMentionCandidates({ context, boardId });
  return {
    currentPrincipalId: context.principalId,
    mentionCandidates: candidates.map(({ id, displayName }) => ({ id, displayName })),
    threads: rows.map((row) => ({ id: row.id, boardId: row.board_id, targetKind: row.target_kind, targetId: row.target_id, title: row.title, state: row.state, createdByPrincipalId: row.created_by_principal_id, revision: String(row.revision), createdAt: row.created_at, updatedAt: row.updated_at, updates: (row.updates || []).map((update) => ({ ...displayUpdateAuthor(update), reactions: reactionMap.get(update.id) || [], mentions: mentionMap.get(update.id) || [] })) })),
  };
}

export async function createWorkFlowThread({ context, targetKind, targetId, input, mutationContext = null, idempotencyKey = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  const boardId = await authorizeTarget(context, targetKind, targetId, "item.update");
  const sql = getWorkFlowSql();
  if (idempotencyKey) {
    const existing = await sql`SELECT thread.*, update_record.id AS update_id, update_record.body_json, update_record.body_text FROM work_flow.threads thread JOIN work_flow.updates update_record ON update_record.thread_id = thread.id AND update_record.parent_update_id IS NULL WHERE thread.organization_id = ${context.organizationId} AND thread.idempotency_key = ${String(idempotencyKey)} ORDER BY update_record.created_at LIMIT 1`;
    if (existing[0]) return { thread: { id: existing[0].id, boardId: existing[0].board_id, targetKind: existing[0].target_kind, targetId: existing[0].target_id, title: existing[0].title, state: existing[0].state, revision: String(existing[0].revision), updates: [{ id: existing[0].update_id, authorPrincipalId: existing[0].created_by_principal_id, body: existing[0].body_json, bodyText: existing[0].body_text, state: "published", revision: "1" }] }, replayed: true };
  }
  const title = String(input?.title || "").trim().slice(0, 300);
  const bodyText = text(input?.bodyText, "bodyText", 50000);
  const body = input?.body && typeof input.body === "object" ? input.body : { type: "text", text: bodyText };
  const validMentions = await mentionRecipients({ context, boardId, input, bodyText });
  const mentionIds = validMentions.map((person) => person.id);
  const threadId = workFlowId();
  const updateId = workFlowId();
  const eventId = workFlowId();
  const correlationId = mutationContext?.correlationId || workFlowId();
  const queries = [
    sql`INSERT INTO work_flow.threads (id, organization_id, board_id, target_kind, target_id, title, created_by_principal_id, idempotency_key) VALUES (${threadId}, ${context.organizationId}, ${boardId}, ${targetKind}, ${targetId}, ${title}, ${context.principalId}, ${idempotencyKey ? String(idempotencyKey) : null})`,
    sql`INSERT INTO work_flow.updates (id, organization_id, thread_id, author_principal_id, body_json, body_text, idempotency_key) VALUES (${updateId}, ${context.organizationId}, ${threadId}, ${context.principalId}, ${JSON.stringify(body)}::jsonb, ${bodyText}, ${idempotencyKey ? `${String(idempotencyKey)}:first` : null})`,
    sql`INSERT INTO work_flow.activity_events (id, organization_id, board_id, target_kind, target_id, actor_principal_id, event_type, summary, details_json) VALUES (${eventId}, ${context.organizationId}, ${boardId}, ${targetKind}, ${targetId}, ${context.principalId}, 'thread.created', ${title || 'Discussion started'}, ${JSON.stringify({ threadId, updateId })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id, causation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'thread', ${threadId}, 1, 'workflow.update.posted', ${JSON.stringify({ boardId, threadId, updateId, targetKind, targetId, parentUpdateId: null, mentionPrincipalIds: mentionIds })}::jsonb, ${correlationId}, ${mutationContext?.causationId || null})`,
  ];
  if (mentionIds.length) queries.push(sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'thread', ${threadId}, 1, 'workflow.mention.posted', ${JSON.stringify({ boardId, threadId, updateId, targetKind, targetId, mentionPrincipalIds: mentionIds })}::jsonb, ${correlationId})`);
  appendMentionNotifications({ queries, sql, context, recipients: validMentions, boardId, targetKind, targetId, threadId, updateId, eventId, bodyText, correlationId });
  await sql.transaction(queries);
  if (validMentions.length) await dispatchWorkFlowMentionPushes({ organizationId: context.organizationId, updateId }).catch((error) => console.error("Mention push deferred to worker", { code: error.code || "DELIVERY_FAILED" }));
  return { thread: { id: threadId, boardId, targetKind, targetId, title, state: "open", revision: "1", updates: [{ id: updateId, authorPrincipalId: context.principalId, body, bodyText, state: "published", revision: "1" }] } };
}

export async function addWorkFlowUpdate({ context, threadId, input, mutationContext = null, idempotencyKey = null } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const threads = await sql`SELECT * FROM work_flow.threads WHERE id = ${threadId} AND organization_id = ${context.organizationId} AND state <> 'archived' LIMIT 1`;
  const thread = threads[0];
  if (!thread) throw Object.assign(new Error("Discussion not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: thread.board_id, permission: "item.update" });
  if (idempotencyKey) {
    const existing = await sql`SELECT * FROM work_flow.updates WHERE organization_id = ${context.organizationId} AND idempotency_key = ${String(idempotencyKey)} LIMIT 1`;
    if (existing[0]) return { update: { id: existing[0].id, threadId: existing[0].thread_id, parentUpdateId: existing[0].parent_update_id || null, authorPrincipalId: existing[0].author_principal_id, body: existing[0].body_json, bodyText: existing[0].body_text, state: existing[0].state, revision: String(existing[0].revision) }, threadRevision: String(thread.revision), replayed: true };
  }
  const bodyText = text(input?.bodyText, "bodyText", 50000);
  const body = input?.body && typeof input.body === "object" ? input.body : { type: "text", text: bodyText };
  if (input?.parentUpdateId) {
    const parents = await sql`SELECT id FROM work_flow.updates WHERE id = ${input.parentUpdateId} AND thread_id = ${threadId} AND organization_id = ${context.organizationId} AND state <> 'deleted' LIMIT 1`;
    if (!parents[0]) throw Object.assign(new Error("Reply target not found in this discussion."), { code: "VALIDATION_FAILED", status: 400 });
  }
  const validMentions = await mentionRecipients({ context, boardId: thread.board_id, input, bodyText });
  const mentionIds = validMentions.map((person) => person.id);
  const updateId = workFlowId();
  const eventId = workFlowId();
  const correlationId = mutationContext?.correlationId || workFlowId();
  const queries = [
    sql`INSERT INTO work_flow.updates (id, organization_id, thread_id, parent_update_id, author_principal_id, body_json, body_text, idempotency_key) VALUES (${updateId}, ${context.organizationId}, ${threadId}, ${input?.parentUpdateId || null}, ${context.principalId}, ${JSON.stringify(body)}::jsonb, ${bodyText}, ${idempotencyKey ? String(idempotencyKey) : null})`,
    sql`UPDATE work_flow.threads SET updated_at = NOW(), revision = revision + 1 WHERE id = ${threadId}`,
    sql`INSERT INTO work_flow.activity_events (id, organization_id, board_id, target_kind, target_id, actor_principal_id, event_type, summary, details_json) VALUES (${eventId}, ${context.organizationId}, ${thread.board_id}, ${thread.target_kind}, ${thread.target_id}, ${context.principalId}, ${input?.parentUpdateId ? 'reply.created' : 'update.created'}, ${bodyText.slice(0, 500)}, ${JSON.stringify({ threadId, updateId, parentUpdateId: input?.parentUpdateId || null })}::jsonb)`,
    sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id, causation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'thread', ${threadId}, ${Number(thread.revision) + 1}, 'workflow.update.posted', ${JSON.stringify({ boardId: thread.board_id, threadId, updateId, targetKind: thread.target_kind, targetId: thread.target_id, parentUpdateId: input?.parentUpdateId || null, mentionPrincipalIds: mentionIds })}::jsonb, ${correlationId}, ${mutationContext?.causationId || null})`,
  ];
  if (mentionIds.length) queries.push(sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'thread', ${threadId}, ${Number(thread.revision) + 1}, 'workflow.mention.posted', ${JSON.stringify({ boardId: thread.board_id, threadId, updateId, targetKind: thread.target_kind, targetId: thread.target_id, parentUpdateId: input?.parentUpdateId || null, mentionPrincipalIds: mentionIds })}::jsonb, ${correlationId})`);
  appendMentionNotifications({ queries, sql, context, recipients: validMentions, boardId: thread.board_id, targetKind: thread.target_kind, targetId: thread.target_id, threadId, updateId, eventId, bodyText, correlationId });
  await sql.transaction(queries);
  if (validMentions.length) await dispatchWorkFlowMentionPushes({ organizationId: context.organizationId, updateId }).catch((error) => console.error("Mention push deferred to worker", { code: error.code || "DELIVERY_FAILED" }));
  return { update: { id: updateId, threadId, parentUpdateId: input?.parentUpdateId || null, authorPrincipalId: context.principalId, body, bodyText, state: "published", revision: "1" }, threadRevision: String(Number(thread.revision) + 1) };
}

export async function editWorkFlowUpdate({ context, updateId, input, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const rows = await sql`SELECT update_record.*, thread.board_id, thread.target_kind, thread.target_id FROM work_flow.updates update_record JOIN work_flow.threads thread ON thread.id = update_record.thread_id WHERE update_record.id = ${updateId} AND update_record.organization_id = ${context.organizationId} LIMIT 1`;
  const update = rows[0];
  if (!update || update.state === "deleted") throw Object.assign(new Error("Update not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: update.board_id, permission: "item.update" });
  if (isMondayUpdate(update.body_json) || update.author_principal_id !== context.principalId) throw Object.assign(new Error("Only the update author can edit it."), { code: "ACCESS_DENIED", status: 403 });
  if (String(update.revision) !== String(expectedRevision)) throw Object.assign(new Error("The update changed after it was opened."), { code: "REVISION_CONFLICT", status: 409, details: { currentRevision: String(update.revision) } });
  const bodyText = text(input?.bodyText, "bodyText", 50000); const body = input?.body && typeof input.body === "object" ? input.body : { type: "text", text: bodyText };
  const validMentions = await mentionRecipients({ context, boardId: update.board_id, input, bodyText });
  const previous = await sql`SELECT mentioned_principal_id FROM work_flow.update_mentions WHERE update_id = ${updateId}`;
  const previousIds = new Set(previous.map((row) => row.mentioned_principal_id));
  const newlyMentioned = validMentions.filter((person) => !previousIds.has(person.id));
  const eventId = workFlowId(); const correlationId = workFlowId();
  const queries = [
    sql`UPDATE work_flow.updates SET body_json = ${JSON.stringify(body)}::jsonb, body_text = ${bodyText}, state = 'edited', edited_at = NOW(), updated_at = NOW(), revision = revision + 1 WHERE id = ${updateId} AND revision = ${Number(expectedRevision)}`,
    sql`UPDATE work_flow.threads SET updated_at = NOW(), revision = revision + 1 WHERE id = ${update.thread_id}`,
    sql`INSERT INTO work_flow.activity_events (id, organization_id, board_id, target_kind, target_id, actor_principal_id, event_type, summary, details_json) VALUES (${eventId}, ${context.organizationId}, ${update.board_id}, ${update.target_kind}, ${update.target_id}, ${context.principalId}, 'update.edited', 'Update edited', ${JSON.stringify({ threadId: update.thread_id, updateId })}::jsonb)`,
    sql`DELETE FROM work_flow.update_mentions WHERE update_id = ${updateId} AND NOT (mentioned_principal_id = ANY(${validMentions.map((person) => person.id)}::uuid[]))`,
  ];
  appendMentionNotifications({ queries, sql, context, recipients: newlyMentioned, boardId: update.board_id, targetKind: update.target_kind, targetId: update.target_id, threadId: update.thread_id, updateId, eventId, bodyText, correlationId });
  if (newlyMentioned.length) queries.push(sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${workFlowId()}, ${context.organizationId}, 'thread', ${update.thread_id}, ${Number(expectedRevision) + 1}, 'workflow.mention.posted', ${JSON.stringify({ boardId: update.board_id, threadId: update.thread_id, updateId, targetKind: update.target_kind, targetId: update.target_id, mentionPrincipalIds: newlyMentioned.map((person) => person.id) })}::jsonb, ${correlationId})`);
  await sql.transaction(queries);
  if (newlyMentioned.length) await dispatchWorkFlowMentionPushes({ organizationId: context.organizationId, updateId }).catch((error) => console.error("Mention push deferred to worker", { code: error.code || "DELIVERY_FAILED" }));
  return { update: { id: updateId, body, bodyText, state: "edited", revision: String(Number(update.revision) + 1) } };
}

export async function deleteWorkFlowUpdate({ context, updateId, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const rows = await sql`SELECT update_record.*, thread.board_id, thread.target_kind, thread.target_id FROM work_flow.updates update_record JOIN work_flow.threads thread ON thread.id = update_record.thread_id WHERE update_record.id = ${updateId} AND update_record.organization_id = ${context.organizationId} LIMIT 1`;
  const update = rows[0];
  if (!update || update.state === "deleted") throw Object.assign(new Error("Update not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: update.board_id, permission: "item.update" });
  if (isMondayUpdate(update.body_json) || update.author_principal_id !== context.principalId) throw Object.assign(new Error("Only the update author can delete it."), { code: "ACCESS_DENIED", status: 403 });
  if (String(update.revision) !== String(expectedRevision)) throw Object.assign(new Error("The update changed after it was opened."), { code: "REVISION_CONFLICT", status: 409 });
  await sql.transaction([
    sql`UPDATE work_flow.updates SET body_json = '{"type":"tombstone"}'::jsonb, body_text = '', state = 'deleted', deleted_at = NOW(), updated_at = NOW(), revision = revision + 1 WHERE id = ${updateId} AND revision = ${Number(expectedRevision)}`,
    sql`UPDATE work_flow.threads SET updated_at = NOW(), revision = revision + 1 WHERE id = ${update.thread_id}`,
    sql`INSERT INTO work_flow.activity_events (id, organization_id, board_id, target_kind, target_id, actor_principal_id, event_type, summary, details_json) VALUES (${workFlowId()}, ${context.organizationId}, ${update.board_id}, ${update.target_kind}, ${update.target_id}, ${context.principalId}, 'update.deleted', 'Update deleted', ${JSON.stringify({ threadId: update.thread_id, updateId })}::jsonb)`,
  ]);
  return { update: { id: updateId, state: "deleted", revision: String(Number(update.revision) + 1) } };
}

export async function toggleWorkFlowReaction({ context, updateId, reaction } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const rows = await sql`SELECT update_record.thread_id, thread.board_id FROM work_flow.updates update_record JOIN work_flow.threads thread ON thread.id = update_record.thread_id WHERE update_record.id = ${updateId} AND update_record.organization_id = ${context.organizationId} AND update_record.state <> 'deleted' LIMIT 1`;
  if (!rows[0]) throw Object.assign(new Error("Update not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: rows[0].board_id, permission: "item.read", mutation: true });
  const existing = await sql`SELECT 1 FROM work_flow.update_reactions WHERE update_id = ${updateId} AND principal_id = ${context.principalId} AND reaction = ${reaction} LIMIT 1`;
  if (existing[0]) await sql`DELETE FROM work_flow.update_reactions WHERE update_id = ${updateId} AND principal_id = ${context.principalId} AND reaction = ${reaction}`;
  else await sql`INSERT INTO work_flow.update_reactions (update_id, principal_id, reaction) VALUES (${updateId}, ${context.principalId}, ${reaction})`;
  const counts = await sql`SELECT reaction, COUNT(*)::int AS count, BOOL_OR(principal_id = ${context.principalId}) AS reacted_by_me FROM work_flow.update_reactions WHERE update_id = ${updateId} GROUP BY reaction ORDER BY reaction`;
  return { updateId, reactions: counts.map((row) => ({ reaction: row.reaction, count: Number(row.count), reactedByMe: row.reacted_by_me })) };
}

export async function setWorkFlowThreadResolved({ context, threadId, resolved, expectedRevision } = {}) {
  await ensureWorkFlowPlatformSchema(); const sql = getWorkFlowSql();
  const rows = await sql`SELECT * FROM work_flow.threads WHERE id = ${threadId} AND organization_id = ${context.organizationId} AND state <> 'archived' LIMIT 1`;
  const thread = rows[0]; if (!thread) throw Object.assign(new Error("Discussion not found."), { code: "NOT_FOUND", status: 404 });
  await assertWorkFlowBoardPermission({ ...context, boardId: thread.board_id, permission: "item.update" });
  if (String(thread.revision) !== String(expectedRevision)) throw Object.assign(new Error("The discussion changed after it was opened."), { code: "REVISION_CONFLICT", status: 409 });
  const state = resolved ? "resolved" : "open";
  await sql.transaction([
    sql`UPDATE work_flow.threads SET state = ${state}, resolved_by_principal_id = ${resolved ? context.principalId : null}, resolved_at = ${resolved ? new Date().toISOString() : null}, updated_at = NOW(), revision = revision + 1 WHERE id = ${threadId} AND revision = ${Number(expectedRevision)}`,
    sql`INSERT INTO work_flow.activity_events (id, organization_id, board_id, target_kind, target_id, actor_principal_id, event_type, summary, details_json) VALUES (${workFlowId()}, ${context.organizationId}, ${thread.board_id}, ${thread.target_kind}, ${thread.target_id}, ${context.principalId}, ${resolved ? 'thread.resolved' : 'thread.reopened'}, ${resolved ? 'Discussion resolved' : 'Discussion reopened'}, ${JSON.stringify({ threadId })}::jsonb)`,
  ]);
  return { thread: { id: threadId, state, revision: String(Number(thread.revision) + 1) } };
}
