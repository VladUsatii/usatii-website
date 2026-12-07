import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowPlatformSchema } from "@/lib/workflow-platform/schema";
import { WORK_FLOW_EVENT_TRIGGER_MAP, workFlowAutomationMatchesEvent, workFlowTriggerTypesForEvent } from "@/lib/workflow-platform/automation";
import { enqueueTriggeredWorkFlowAutomation, executeQueuedWorkFlowAutomation } from "@/lib/workflow-platform/definition-store";

import { WORK_FLOW_MENTION_PUSH_TOPIC } from "@/lib/workflow-platform/mentions";
import { deliverWorkFlowMentionPushEvent } from "@/lib/workflow-platform/notification-delivery";

const SUPPORTED_TOPICS = Object.freeze([...Object.keys(WORK_FLOW_EVENT_TRIGGER_MAP), WORK_FLOW_MENTION_PUSH_TOPIC]);

function deterministicUuid(value) {
  const hex = createHash("sha256").update(String(value)).digest("hex").slice(0, 32).split("");
  hex[12] = "4"; hex[16] = ((Number.parseInt(hex[16], 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8).join("")}-${hex.slice(8, 12).join("")}-${hex.slice(12, 16).join("")}-${hex.slice(16, 20).join("")}-${hex.slice(20).join("")}`;
}

export function workFlowRecurringScheduleIsDue(trigger, date = new Date()) {
  const timezone = String(trigger?.timezone || "UTC");
  let parts;
  try { parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date).filter((part) => part.type !== "literal").map((part) => [part.type, part.value])); }
  catch { return false; }
  const configuredTime = String(trigger?.time || "09:00").slice(0, 5);
  if (`${parts.hour}:${parts.minute}` !== configuredTime) return false;
  if (trigger.frequency === "weekly") return String(trigger.weekday || "Mon").slice(0, 3).toLocaleLowerCase() === String(parts.weekday).slice(0, 3).toLocaleLowerCase();
  if (trigger.frequency === "monthly") return Number(trigger.dayOfMonth || 1) === Number(parts.day);
  return trigger.frequency === "daily";
}

async function emitScheduledEvents() {
  const sql = getWorkFlowSql();
  const automations = await sql`
    SELECT automation.id, automation.organization_id, automation.board_id, version.trigger_json,
      organization.default_timezone
    FROM work_flow.automations automation
    JOIN work_flow.automation_versions version ON version.id = automation.active_version_id
    JOIN work_flow.organizations organization ON organization.id = automation.organization_id
    WHERE automation.state = 'active' AND automation.enabled = TRUE AND version.status = 'published'
      AND version.trigger_json->>'type' IN ('date.reached', 'schedule.recurring')
  `;
  let emitted = 0;
  const now = new Date();
  for (const automation of automations) {
    const trigger = automation.trigger_json || {};
    if (trigger.type === "schedule.recurring") {
      const normalized = { ...trigger, timezone: trigger.timezone || automation.default_timezone || "UTC" };
      if (!workFlowRecurringScheduleIsDue(normalized, now)) continue;
      const slot = now.toISOString().slice(0, 16);
      const eventId = deterministicUuid(`recurring:${automation.id}:${slot}`);
      const correlationId = deterministicUuid(`correlation:${eventId}`);
      const inserted = await sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${eventId}, ${automation.organization_id}, 'board', ${automation.board_id}, 1, 'workflow.schedule.recurring', ${JSON.stringify({ boardId: automation.board_id, automationId: automation.id, scheduledAt: now.toISOString(), slot })}::jsonb, ${correlationId}) ON CONFLICT (id) DO NOTHING RETURNING id`;
      emitted += inserted.length;
      continue;
    }
    if (!trigger.columnId) continue;
    const timezone = String(trigger.timezone || automation.default_timezone || "UTC");
    const time = /^\d{2}:\d{2}$/.test(String(trigger.time || "")) ? trigger.time : "09:00";
    const offset = Math.max(-525600, Math.min(525600, Number(trigger.offsetMinutes) || 0));
    const dueItems = await sql`
      SELECT item.id, cell.structured_value_json, column_version.field_type_key
      FROM work_flow.items item
      JOIN work_flow.cell_values cell ON cell.item_id = item.id AND cell.column_id = ${trigger.columnId}
      JOIN work_flow.boards board ON board.id = item.board_id
      JOIN work_flow.column_versions column_version ON column_version.column_id = cell.column_id AND column_version.schema_version_id = board.active_schema_version_id
      WHERE item.organization_id = ${automation.organization_id} AND item.board_id = ${automation.board_id}
        AND item.lifecycle_state = 'active' AND column_version.field_type_key IN ('date','datetime')
        AND CASE WHEN column_version.field_type_key = 'date'
          THEN (((cell.structured_value_json #>> '{}')::date + ${time}::time) AT TIME ZONE ${timezone}) - (${offset} * INTERVAL '1 minute')
          ELSE (cell.structured_value_json #>> '{}')::timestamptz - (${offset} * INTERVAL '1 minute') END
          > NOW() - INTERVAL '2 minutes'
        AND CASE WHEN column_version.field_type_key = 'date'
          THEN (((cell.structured_value_json #>> '{}')::date + ${time}::time) AT TIME ZONE ${timezone}) - (${offset} * INTERVAL '1 minute')
          ELSE (cell.structured_value_json #>> '{}')::timestamptz - (${offset} * INTERVAL '1 minute') END
          <= NOW()
      LIMIT 500
    `;
    for (const item of dueItems) {
      const dueValue = String(item.structured_value_json);
      const eventId = deterministicUuid(`date:${automation.id}:${item.id}:${dueValue}:${offset}:${time}:${timezone}`);
      const correlationId = deterministicUuid(`correlation:${eventId}`);
      const inserted = await sql`INSERT INTO work_flow.outbox_events (id, organization_id, aggregate_type, aggregate_id, aggregate_revision, topic, payload_json, correlation_id) VALUES (${eventId}, ${automation.organization_id}, 'item', ${item.id}, 1, 'workflow.schedule.date.reached', ${JSON.stringify({ boardId: automation.board_id, itemId: item.id, automationId: automation.id, columnId: trigger.columnId, value: item.structured_value_json, scheduledAt: now.toISOString() })}::jsonb, ${correlationId}) ON CONFLICT (id) DO NOTHING RETURNING id`;
      emitted += inserted.length;
    }
  }
  return emitted;
}

async function resumeDueDelayedExecutions() {
  const sql = getWorkFlowSql();
  const resumed = await sql`
    WITH due AS (
      SELECT step.id AS step_id, step.execution_id
      FROM work_flow.step_executions step
      JOIN work_flow.executions execution ON execution.id = step.execution_id
      WHERE step.status = 'waiting_delay' AND execution.status = 'waiting_delay'
        AND (step.output_json->>'resumeAt')::timestamptz <= NOW()
      ORDER BY (step.output_json->>'resumeAt')::timestamptz, step.id
      FOR UPDATE OF step SKIP LOCKED
      LIMIT 100
    ), completed_steps AS (
      UPDATE work_flow.step_executions step SET status = 'succeeded', finished_at = NOW(),
        output_json = step.output_json || jsonb_build_object('resumedAt', NOW())
      FROM due WHERE step.id = due.step_id RETURNING due.execution_id
    )
    UPDATE work_flow.executions execution SET status = 'queued', output_json = NULL
    FROM completed_steps WHERE execution.id = completed_steps.execution_id
    RETURNING execution.id, execution.organization_id, execution.execution_principal_id
  `;
  let executed = 0; let failed = 0;
  for (const execution of resumed) {
    const context = { organizationId: execution.organization_id, principalId: execution.execution_principal_id };
    const result = await executeQueuedWorkFlowAutomation({ context, executionId: execution.id, capabilities: null });
    if (result.execution.status === "succeeded") executed += 1;
    else if (result.execution.status === "failed") failed += 1;
  }
  return { resumed: resumed.length, executed, failed };
}

async function claimEvents(limit) {
  const sql = getWorkFlowSql();
  const boundedLimit = Math.max(1, Math.min(100, Number(limit) || 25));
  return sql`
    WITH candidates AS (
      SELECT id FROM work_flow.outbox_events
      WHERE topic = ANY(${SUPPORTED_TOPICS}::text[]) AND published_at IS NULL AND available_at <= NOW()
        AND (leased_at IS NULL OR leased_at < NOW() - INTERVAL '5 minutes')
      ORDER BY created_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT ${boundedLimit}
    )
    UPDATE work_flow.outbox_events event
    SET leased_at = NOW(), attempts = event.attempts + 1
    FROM candidates
    WHERE event.id = candidates.id
    RETURNING event.*
  `;
}

async function processEvent(event) {
  if (event.topic === WORK_FLOW_MENTION_PUSH_TOPIC) {
    await deliverWorkFlowMentionPushEvent(event);
    return { matched: 0, executed: 0, failed: 0 };
  }
  const sql = getWorkFlowSql();
  const triggerTypes = workFlowTriggerTypesForEvent(event.topic);
  const payload = event.payload_json || {};
  const boardId = payload.boardId || (event.aggregate_type === "board" ? event.aggregate_id : null);
  if (!boardId || !triggerTypes.length) return { matched: 0, executed: 0, failed: 0 };
  const automations = await sql`
    SELECT automation.id, automation.board_id, automation.owner_principal_id, version.id AS version_id,
      version.trigger_json, version.condition_json, version.steps_json, owner.source_id AS owner_source_id,
      actor.actor_principal_id
    FROM work_flow.automations automation
    JOIN work_flow.automation_versions version ON version.id = automation.active_version_id
    LEFT JOIN work_flow.principals owner ON owner.id = automation.owner_principal_id
    LEFT JOIN LATERAL (
      SELECT audit.actor_principal_id FROM work_flow.audit_events audit
      WHERE audit.organization_id = ${event.organization_id} AND audit.correlation_id = ${event.correlation_id}
      ORDER BY audit.created_at LIMIT 1
    ) actor ON TRUE
    WHERE automation.organization_id = ${event.organization_id} AND automation.board_id = ${boardId}
      AND automation.state = 'active' AND automation.enabled = TRUE
      AND version.status = 'published' AND version.trigger_json->>'type' = ANY(${triggerTypes}::text[])
      AND NOT EXISTS (
        SELECT 1 FROM work_flow.executions prior
        WHERE prior.organization_id = automation.organization_id AND prior.automation_id = automation.id
          AND prior.correlation_id = ${event.correlation_id} AND prior.trigger_event_id IS DISTINCT FROM ${event.id}
      )
  `;
  let executed = 0; let failed = 0; let matched = 0;
  for (const automation of automations) {
    const candidate = { id: automation.id, boardId: automation.board_id, versionId: automation.version_id, trigger: automation.trigger_json, condition: automation.condition_json, steps: automation.steps_json };
    const normalizedEvent = { id: event.id, topic: event.topic, payload, correlationId: event.correlation_id };
    if (!workFlowAutomationMatchesEvent(candidate, normalizedEvent)) continue;
    matched += 1;
    const context = { organizationId: event.organization_id, principalId: automation.owner_principal_id, sourceUserId: automation.owner_source_id || null };
    if (!context.principalId) { failed += 1; continue; }
    const queued = await enqueueTriggeredWorkFlowAutomation({ context, automation: candidate, event: normalizedEvent, actorPrincipalId: automation.actor_principal_id });
    const result = queued.execution.status === "queued" ? await executeQueuedWorkFlowAutomation({ context, executionId: queued.execution.id, capabilities: null }) : queued;
    if (result.execution.status === "succeeded") executed += 1; else if (result.execution.status === "failed") failed += 1;
  }
  return { matched, executed, failed };
}

export async function runWorkFlowAutomationWorker({ limit = 25 } = {}) {
  await ensureWorkFlowPlatformSchema();
  const sql = getWorkFlowSql();
  const delayed = await resumeDueDelayedExecutions();
  const scheduled = await emitScheduledEvents();
  const events = await claimEvents(limit);
  const summary = { scheduled, resumed: delayed.resumed, claimed: events.length, published: 0, matched: 0, executed: delayed.executed, failed: delayed.failed, retried: 0, deadLettered: 0 };
  for (const event of events) {
    try {
      const result = await processEvent(event);
      if (event.topic !== WORK_FLOW_MENTION_PUSH_TOPIC) {
        const { enqueueNativeBoardEvent } = await import('@/lib/automations/native-events');
        await enqueueNativeBoardEvent(event);
      }
      summary.matched += result.matched; summary.executed += result.executed; summary.failed += result.failed;
      await sql`UPDATE work_flow.outbox_events SET published_at = NOW(), leased_at = NULL, last_error = NULL WHERE id = ${event.id}`;
      summary.published += 1;
    } catch (error) {
      const message = String(error?.message || error).slice(0, 2000);
      if (Number(event.attempts || 0) >= 8) {
        await sql`UPDATE work_flow.outbox_events SET published_at = NOW(), leased_at = NULL, last_error = ${`DEAD_LETTER: ${message}`} WHERE id = ${event.id}`;
        summary.deadLettered += 1;
      } else {
        const delaySeconds = Math.min(3600, 2 ** Math.max(1, Number(event.attempts || 1)) * 15);
        await sql`UPDATE work_flow.outbox_events SET leased_at = NULL, available_at = NOW() + (${delaySeconds} * INTERVAL '1 second'), last_error = ${message} WHERE id = ${event.id}`;
        summary.retried += 1;
      }
    }
  }
  return summary;
}
