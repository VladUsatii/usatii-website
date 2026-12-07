import { WORK_OWNED_BOARD_IDS } from "./work-flow-table";
import 'server-only';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { executeMondayQuery } from '@/lib/monday-inventory';
import { getWorkFlowSql } from '@/lib/workflow-platform/db';
import { ensureWorkFlowPlatformSchema } from '@/lib/workflow-platform/schema';
import { putWorkFlowMigrationIdentity } from '@/lib/workflow-platform/migration-store';

export const MONDAY_WEBHOOK_EVENTS = Object.freeze([
  'create_item', 'change_column_value', 'change_name', 'item_moved_to_any_group',
  'item_archived', 'item_deleted', 'item_restored', 'create_subitem',
  'change_subitem_column_value', 'change_subitem_name', 'move_subitem',
  'subitem_archived', 'subitem_deleted', 'create_column',
  'create_update', 'edit_update', 'delete_update', 'create_subitem_update',
]);
const SUBITEM_EVENTS = new Set(['create_subitem', 'change_subitem_column_value', 'change_subitem_name', 'move_subitem', 'subitem_archived', 'subitem_deleted', 'create_subitem_update']);
const CORE_EVENTS = MONDAY_WEBHOOK_EVENTS.filter(event => !SUBITEM_EVENTS.has(event));
const COVERAGE_QUERY = 'query WorkFlowWebhookCoverage($board: ID!) { webhooks(board_id: $board) { id event } boards(ids: [$board], limit: 1) { id columns { id type } } }';
function eventsForBoard(result, sourceBoardId) {
  const board = result.boards?.find(board => String(board.id) === String(sourceBoardId));
  if (!Array.isArray(board?.columns)) throw failure('Monday did not return the board schema.', 503);
  return board.columns.some(column => column.type === 'subtasks') ? MONDAY_WEBHOOK_EVENTS : CORE_EVENTS;
}
function requiredEvents(metadata) {
  const events = metadata?.requiredEvents || MONDAY_WEBHOOK_EVENTS;
  if (!Array.isArray(events)) return null;
  const unique = new Set(events);
  if (unique.size !== events.length || !CORE_EVENTS.every(event => unique.has(event))) return null;
  if (events.some(event => !MONDAY_WEBHOOK_EVENTS.includes(event))) return null;
  return unique.size === CORE_EVENTS.length || unique.size === MONDAY_WEBHOOK_EVENTS.length ? events : null;
}
const hash = value => createHash('sha256').update(value).digest('hex');
const scope = boardId => `board:${boardId}`;
const failure = (message, status = 400, code = 'MONDAY_WEBHOOK_INVALID') => Object.assign(new Error(message), { status, code });

function secret() {
  const value = process.env.MONDAY_WEBHOOK_SECRET || '';
  if (value.length < 32) throw failure('Monday webhook delivery is not configured.', 503);
  return value;
}
export function mondayWebhookToken(organizationId, sourceBoardId) {
  return createHmac('sha256', secret()).update(`workflow-monday-webhook:v1:${organizationId}:${sourceBoardId}`).digest('base64url');
}
export function verifyMondayWebhookToken(organizationId, sourceBoardId, token) {
  const expected = mondayWebhookToken(organizationId, sourceBoardId);
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) && timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}
export function mondayWebhookURL(organizationId, sourceBoardId) {
  const base = new URL(process.env.MONDAY_WEBHOOK_BASE_URL || '');
  if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw failure('Configure an HTTPS origin for MONDAY_WEBHOOK_BASE_URL.', 503);
  const url = `${base.origin}/api/integrations/monday/${organizationId}/${sourceBoardId}/${mondayWebhookToken(organizationId, sourceBoardId)}/`;
  if (url.length > 255) throw failure('Monday webhook URL exceeds the provider limit.', 503);
  return url;
}
export function mondayWebhookCoverageReady(metadata, organizationId, sourceBoardId) {
  if (!metadata?.enabled || !Number.isFinite(Date.parse(metadata.verifiedAt || ''))) return false;
  try {
    const events = requiredEvents(metadata);
    return Boolean(events && metadata.receiverFingerprint === hash(mondayWebhookURL(organizationId, sourceBoardId)) && events.every(event => metadata.subscriptions?.[event]));
  } catch { return false; }
}
function receiptId(value) {
  const bytes = Buffer.from(hash(value).slice(0, 32), 'hex');
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

// Do not apply payload values. A webhook only requests an authenticated reread from Monday.
export async function receiveMondayWebhook({ organizationId, sourceBoardId, event }) {
  if (!event || typeof event !== 'object' || !/^\d+$/.test(String(event.subscriptionId || ''))) throw failure('Invalid Monday event.');
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  let [registration] = await sql`SELECT identity.destination_id, identity.metadata_json, job.requested_by_principal_id
    FROM work_flow.migration_identity_map identity
    JOIN work_flow.import_jobs job ON job.id = identity.last_import_job_id AND job.organization_id = identity.organization_id
    JOIN work_flow.boards board ON board.id::text = identity.destination_id AND board.organization_id = identity.organization_id AND board.state = 'active'
    WHERE identity.organization_id = ${organizationId} AND identity.source_system = 'monday'
      AND identity.source_scope = ${scope(sourceBoardId)} AND identity.source_kind = 'webhook'
      AND identity.state = 'active' AND identity.metadata_json->>'subscriptionId' = ${String(event.subscriptionId)} LIMIT 1`;
  const reconcile = !registration;
  if (reconcile) {
    // Monday's delivery subscriptionId is not always the API webhook ID saved
    // during setup. The route already authenticated this organization/board's
    // HMAC. Resolve its verified configuration and queue a source reread;
    // never infer an event type or apply values from an unknown subscription.
    [registration] = await sql`SELECT identity.destination_id, identity.metadata_json, job.requested_by_principal_id
      FROM work_flow.migration_identity_map identity
      JOIN work_flow.import_jobs job ON job.id = identity.last_import_job_id AND job.organization_id = identity.organization_id
      JOIN work_flow.boards board ON board.id::text = identity.destination_id AND board.organization_id = identity.organization_id AND board.state = 'active'
      WHERE identity.organization_id = ${organizationId} AND identity.source_system = 'monday'
        AND identity.source_scope = ${scope(sourceBoardId)} AND identity.source_kind = 'webhook_config'
        AND identity.source_id = ${String(sourceBoardId)} AND identity.state = 'active' LIMIT 1`;
    if (!registration || !mondayWebhookCoverageReady(registration.metadata_json, organizationId, sourceBoardId)) {
      throw failure('Webhook subscription is not registered.', 503, 'MONDAY_WEBHOOK_UNREGISTERED');
    }
  }
  if (registration.metadata_json.receiverFingerprint !== hash(mondayWebhookURL(organizationId, sourceBoardId))) throw failure('Webhook registration must be renewed.', 403);
  if (WORK_OWNED_BOARD_IDS.includes(registration.destination_id)) return { accepted: true, ignored: true };
  const eventType = reconcile ? 'reconcile' : registration.metadata_json.event;
  if (!reconcile && !MONDAY_WEBHOOK_EVENTS.includes(eventType)) throw failure('Unsupported subscription.', 403);
  const trigger = typeof event.triggerUuid === 'string' && event.triggerUuid.length > 0 && event.triggerUuid.length <= 200 ? event.triggerUuid : hash(JSON.stringify(event));
  const id = receiptId(`${organizationId}:${sourceBoardId}:${event.subscriptionId}:${trigger}`);
  // Item IDs are reread hints, never source values. Keep targeted refreshes for
  // reconciled deliveries too; events without an item request a full discovery.
  const itemId = String(event.parentItemId || event.parent_item_id || event.pulseId || event.itemId || '');
  // Some Monday delivery IDs differ from subscription IDs. The board HMAC and
  // verified config authenticate the callback. Payload hints choose what to
  // reread; every value and destination still comes from a scoped source read.
  const topLevel = !event.parentItemId && !event.parent_item_id && String(event.boardId || "") === String(sourceBoardId);
  const hint = reconcile && topLevel ? ({
    update_column_value: "change_column_value", change_column_value: "change_column_value",
    update_name: "change_name", change_name: "change_name",
  })[event.type] : null;
  const editType = hint || eventType;
  const options = { sourceBoardId, eventType, ...(hint ? { editType: hint } : {}), sourceItemId: /^\d+$/.test(itemId) ? itemId : null, ...(editType === "change_column_value" && typeof event.columnId === "string" ? { sourceColumnId: event.columnId } : {}) };
  const rows = await sql`INSERT INTO work_flow.import_jobs(id, organization_id, board_id, source_kind, requested_by_principal_id, status, options_json, available_at)
    VALUES (${id}, ${organizationId}, ${registration.destination_id}::uuid, 'monday_webhook', ${registration.requested_by_principal_id}, 'queued', ${JSON.stringify(options)}::jsonb, NOW())
    ON CONFLICT (id) DO NOTHING RETURNING id`;
  if (event.type === 'create_update') {
    const { importMondayLiveMention } = await import('./monday-live-mentions');
    await importMondayLiveMention({ organizationId, sourceBoardId, registration, receiptId:id, event });
  }
  return { accepted: true, duplicate: !rows.length };
}

// Leave receipts queued during an in-flight import: notifications arriving mid-import must get a later refresh.
export async function dispatchMondayWebhookEvents({ organizationId = null } = {}) {
  const sql = getWorkFlowSql();
  // Choose runnable boards before taking receipts. Old blocked or in-flight
  // boards must not occupy the front of the queue and starve every other board.
  // Coalesce a bounded backlog into one refresh per board, preserving the exact
  // receipt IDs so concurrent deliveries still receive their own later refresh.
  const events = await sql`WITH ready_boards AS (
    SELECT event.organization_id, event.board_id, event.options_json->>'sourceBoardId' AS source_board_id, MIN(event.created_at) AS oldest
    FROM work_flow.import_jobs event
    WHERE NOT (event.board_id = ANY(${WORK_OWNED_BOARD_IDS}::uuid[])) AND event.source_kind = 'monday_webhook' AND event.status = 'queued' AND event.available_at <= NOW()
      AND (${organizationId}::uuid IS NULL OR event.organization_id = ${organizationId}::uuid)
      AND NOT EXISTS (SELECT 1 FROM work_flow.import_jobs pending WHERE pending.organization_id = event.organization_id
        AND pending.source_kind = 'monday' AND pending.options_json->>'sourceBoardId' = event.options_json->>'sourceBoardId'
        AND pending.status IN ('queued','running','retrying'))
      AND EXISTS (SELECT 1 FROM work_flow.import_jobs baseline
        JOIN work_flow.boards board ON board.id = baseline.board_id AND board.organization_id = baseline.organization_id AND board.state = 'active'
        WHERE baseline.organization_id = event.organization_id AND baseline.board_id = event.board_id
          AND baseline.source_kind = 'monday' AND baseline.status = 'completed'
          AND baseline.options_json->>'sourceBoardId' = event.options_json->>'sourceBoardId'
          AND NOT EXISTS (SELECT 1 FROM work_flow.import_jobs blocked WHERE blocked.organization_id = baseline.organization_id
            AND blocked.source_kind = 'monday' AND blocked.options_json->>'sourceBoardId' = baseline.options_json->>'sourceBoardId'
            AND blocked.status = 'failed' AND blocked.finished_at >= baseline.finished_at
            AND blocked.error_json->>'code' IN ('MONDAY_MAPPING_REQUIRED', 'MONDAY_IDENTITY_MAPPING_REQUIRED', 'MONDAY_CONNECTION_MATCH_REQUIRED', 'DELTA_SCHEMA_REVIEW_REQUIRED')))
    GROUP BY event.organization_id, event.board_id, event.options_json->>'sourceBoardId'
    ORDER BY oldest, event.board_id LIMIT 20
  ) SELECT event.id, event.organization_id, event.board_id, event.options_json FROM work_flow.import_jobs event
    JOIN ready_boards ready ON ready.organization_id = event.organization_id AND ready.board_id = event.board_id
      AND ready.source_board_id = event.options_json->>'sourceBoardId'
    WHERE event.source_kind = 'monday_webhook' AND event.status = 'queued' AND event.available_at <= NOW()
    ORDER BY event.created_at, event.id LIMIT 20000`;
  const groups = new Map();
  for (const event of events) {
    const key = `${event.organization_id}:${event.options_json.sourceBoardId}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  let queued = 0;
  for (const batch of groups.values()) {
    const first = batch[0], sourceBoardId = first.options_json.sourceBoardId;
    const [baseline] = await sql`SELECT job.*, board.workspace_id, board.name AS board_name,
      EXISTS (SELECT 1 FROM work_flow.import_jobs blocked
        WHERE blocked.organization_id = job.organization_id AND blocked.source_kind = 'monday'
          AND blocked.options_json->>'sourceBoardId' = job.options_json->>'sourceBoardId'
          AND blocked.status = 'failed' AND blocked.finished_at >= job.finished_at
          AND blocked.error_json->>'code' IN ('MONDAY_MAPPING_REQUIRED', 'MONDAY_IDENTITY_MAPPING_REQUIRED', 'MONDAY_CONNECTION_MATCH_REQUIRED', 'DELTA_SCHEMA_REVIEW_REQUIRED')) AS sync_blocked FROM work_flow.import_jobs job
      JOIN work_flow.boards board ON board.id = job.board_id AND board.organization_id = job.organization_id AND board.state = 'active'
      WHERE job.organization_id = ${first.organization_id} AND job.board_id = ${first.board_id} AND job.source_kind = 'monday'
        AND job.status = 'completed' AND job.options_json->>'sourceBoardId' = ${sourceBoardId} ORDER BY job.finished_at DESC LIMIT 1`;
    if (!baseline || baseline.sync_blocked) continue;
    // Enabling subitems creates a column. Upgrade subscriptions before reading
    // the new item tree; failed setup retains ordinary polling.
    if (batch.some(event => event.options_json.eventType === 'create_column')) {
      await sql`UPDATE work_flow.migration_identity_map SET metadata_json = metadata_json || '{"enabled":false}'::jsonb WHERE organization_id = ${first.organization_id} AND source_system = 'monday' AND source_scope = ${scope(sourceBoardId)} AND source_kind = 'webhook_config'`;
      // Ordinary reconciliation covers changes until subscriptions are configured explicitly.
    }
    const id = randomUUID();
    const itemIds = [...new Set(batch.map(event => event.options_json.sourceItemId).filter(Boolean))];
    const edits = batch.map(({ options_json: edit }) => ({ ...edit, eventType: edit.editType || edit.eventType }));
    const targetedEdits = edits.length <= 100 && edits.every(edit => edit.sourceItemId && (edit.eventType === 'change_name' || (edit.eventType === 'change_column_value' && edit.sourceColumnId)))
      ? edits.map(({ sourceItemId, sourceColumnId }) => ({ item: sourceItemId, column: sourceColumnId || null })) : null;
    const options = { ...baseline.options_json, targetedEdits, sourceBoardId, workspaceId: baseline.workspace_id, automaticSync: true, webhookTriggered: true,
      webhookItemIds: itemIds, forceFullDiscovery: batch.some(event => !event.options_json.sourceItemId), includeHistory: false,
      syncPriority: baseline.board_name?.toLowerCase() === 'installs' ? 'high' : 'normal', migrationMode: 'delta', cutoverAcknowledged: true,
      missingItemPolicy: baseline.options_json.missingItemPolicy === 'archive' ? 'archive' : 'preserve', idempotencyKey: `webhook:${id}` };
    const results = await sql.transaction([
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`monday-sync:${first.organization_id}:${sourceBoardId}`}, 0))`,
      sql`INSERT INTO work_flow.import_jobs(id, organization_id, board_id, source_kind, requested_by_principal_id, status, mapping_json, options_json)
        SELECT ${id}, ${first.organization_id}, ${first.board_id}, 'monday', ${baseline.requested_by_principal_id}, 'queued', ${JSON.stringify(baseline.mapping_json)}::jsonb, ${JSON.stringify(options)}::jsonb
        WHERE NOT EXISTS (SELECT 1 FROM work_flow.import_jobs pending WHERE pending.organization_id = ${first.organization_id} AND pending.source_kind = 'monday'
          AND pending.options_json->>'sourceBoardId' = ${sourceBoardId} AND pending.status IN ('queued','running','retrying'))
          AND NOT EXISTS (SELECT 1 FROM work_flow.import_jobs blocked
        WHERE blocked.organization_id = ${first.organization_id} AND blocked.source_kind = 'monday'
          AND blocked.options_json->>'sourceBoardId' = ${sourceBoardId}
          AND blocked.status = 'failed' AND blocked.finished_at >= ${baseline.finished_at}::timestamptz
          AND blocked.error_json->>'code' IN ('MONDAY_MAPPING_REQUIRED', 'MONDAY_IDENTITY_MAPPING_REQUIRED', 'MONDAY_CONNECTION_MATCH_REQUIRED', 'DELTA_SCHEMA_REVIEW_REQUIRED'))
          AND EXISTS (SELECT 1 FROM work_flow.import_jobs receipt WHERE receipt.id = ANY(${batch.map(event => event.id)}::uuid[]) AND receipt.status = 'queued') RETURNING id`,
      sql`UPDATE work_flow.import_jobs SET status = 'completed', finished_at = NOW(), result_json = ${JSON.stringify({ refreshJobId: id })}::jsonb
        WHERE id = ANY(${batch.map(event => event.id)}::uuid[]) AND status = 'queued'
          AND EXISTS (SELECT 1 FROM work_flow.import_jobs refresh WHERE refresh.id = ${id} AND refresh.source_kind = 'monday')`,
    ]);
    if (results[1]?.length) queued++;
  }
  return { received: events.length, queued };
}

export async function verifyMondayWebhookCoverage({ organizationId, sourceBoardId, metadata }) {
  if (!mondayWebhookCoverageReady(metadata, organizationId, sourceBoardId)) return false;
  const result = await executeMondayQuery(COVERAGE_QUERY, { board: String(sourceBoardId) });
  if (!Array.isArray(result.webhooks)) throw failure('Monday did not return webhook subscriptions.', 503);
  const events = eventsForBoard(result, sourceBoardId);
  const storedEvents = requiredEvents(metadata);
  const enabled = storedEvents?.length === events.length && events.every(event => storedEvents.includes(event) && result.webhooks.some(hook => hook.event === event && String(hook.id) === String(metadata.subscriptions[event])));
  await getWorkFlowSql()`UPDATE work_flow.migration_identity_map SET metadata_json = metadata_json || ${JSON.stringify({ enabled, verifiedAt: new Date().toISOString() })}::jsonb
    WHERE organization_id = ${organizationId} AND source_system = 'monday' AND source_scope = ${scope(sourceBoardId)} AND source_kind = 'webhook_config' AND source_id = ${String(sourceBoardId)}`;
  return enabled;
}

// Run explicitly after deployment with production credentials. Never infer webhook coverage from configuration alone.
export async function registerMondayBoardWebhooks({ baseline }) {
  await ensureWorkFlowPlatformSchema();
  const organizationId = baseline.organization_id, sourceBoardId = String(baseline.options_json.sourceBoardId);
  const url = mondayWebhookURL(organizationId, sourceBoardId), receiverFingerprint = hash(url);
  const context = { organizationId, principalId: baseline.requested_by_principal_id };
  const sql = getWorkFlowSql();
  const stored = await sql`SELECT source_id, metadata_json FROM work_flow.migration_identity_map WHERE organization_id = ${organizationId}
    AND source_system = 'monday' AND source_scope = ${scope(sourceBoardId)} AND source_kind = 'webhook' AND state = 'active'`;
  const result = await executeMondayQuery(COVERAGE_QUERY, { board: sourceBoardId });
  if (!Array.isArray(result.webhooks)) throw failure('Monday did not return webhook subscriptions.', 503);
  const events = eventsForBoard(result, sourceBoardId);
  const common = { context, importJobId: baseline.id, sourceSystem: 'monday', sourceScope: scope(sourceBoardId), destinationKind: 'board', destinationId: baseline.board_id };
  await putWorkFlowMigrationIdentity({ ...common, sourceKind: 'webhook_config', sourceId: sourceBoardId, metadata: { enabled: false, receiverFingerprint, requiredEvents: events } });
  const subscriptions = {};
  for (const event of events) {
    const prior = stored.find(row => row.source_id === event && row.metadata_json.receiverFingerprint === receiverFingerprint);
    let id = prior?.metadata_json.subscriptionId;
    if (!id || !result.webhooks.some(hook => String(hook.id) === String(id) && hook.event === event)) {
      const created = await executeMondayQuery('mutation WorkFlowSubscribe($board: ID!, $url: String!, $event: WebhookEventType!) { create_webhook(board_id: $board, url: $url, event: $event) { id } }', { board: sourceBoardId, url, event });
      id = created.create_webhook?.id;
      if (!id) throw failure('Monday did not confirm webhook registration.', 503);
    }
    subscriptions[event] = String(id);
    await putWorkFlowMigrationIdentity({ ...common, sourceKind: 'webhook', sourceId: event, metadata: { subscriptionId: String(id), event, receiverFingerprint } });
  }
  await putWorkFlowMigrationIdentity({ ...common, sourceKind: 'webhook_config', sourceId: sourceBoardId, metadata: { enabled: true, receiverFingerprint, requiredEvents: events, subscriptions, verifiedAt: new Date().toISOString() } });
  return { sourceBoardId, subscribed: Object.keys(subscriptions).length };
}
