import { dashboardReviewTypes } from "@/lib/ai/mcp/codex-tools";
import "server-only";
import { withRealtimeSql } from "@/lib/realtime/server";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { hasFullStaffAccess } from "@/lib/staff-full-access";

import { randomUUID } from "node:crypto";
import { neon } from "@/lib/database";
import { timedSqlClient } from "@/lib/mobile/timing";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";
import { createStaffAccountChangeLog } from "@/lib/staff-account-security";

const AI_SCHEMA_LOCK_KEY = 8172342;
// Bump whenever this function's DDL changes.
const AI_SCHEMA_VERSION = 15;
export const DEFAULT_AI_DAILY_PROMPT_LIMIT = 100;
const DEFAULT_UNLIMITED_PROMPT_EMAILS = [];

let schemaReady = false;
let schemaReadyPromise = null;
let sqlClient = null;

function getSqlClient() {
  if (sqlClient) return sqlClient;
  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
  sqlClient = withRealtimeSql(timedSqlClient(neon(databaseUrl)));
  return sqlClient;
}

function userId(user) {
  return String(user?.id || "").trim();
}

export function hasUnlimitedAiPromptQuota(user) {
  if (String(user?.role || "").trim().toLowerCase() === "admin" && String(user?.status || "").trim().toLowerCase() === "active") return true;
  const email=String(user?.email||"").trim().toLowerCase();
  if(!email)return false;
  const configured=String(process.env.AI_UNLIMITED_PROMPT_EMAILS||"").split(",").map((value)=>value.trim().toLowerCase()).filter(Boolean);
  return new Set([...DEFAULT_UNLIMITED_PROMPT_EMAILS,...configured]).has(email);
}

function promptUsageDate(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function aiDailyPromptLimit() {
  return Math.max(20, Math.min(1000, Number(process.env.AI_DAILY_PROMPT_LIMIT || DEFAULT_AI_DAILY_PROMPT_LIMIT) || DEFAULT_AI_DAILY_PROMPT_LIMIT));
}

function promptUsageResetAt(now = new Date()) {
  const reset = new Date(now);
  reset.setUTCHours(24, 0, 0, 0);
  return reset.toISOString();
}

function mapPromptQuota(row, now = new Date()) {
  const used = Math.max(0, Number(row?.prompt_count || 0) || 0);
  const limit = aiDailyPromptLimit();
  return {
    limit,
    used: Math.min(used, limit),
    remaining: Math.max(0, limit - used),
    resetAt: promptUsageResetAt(now),
    usageDate: promptUsageDate(now),
  };
}

function unlimitedPromptQuota(now = new Date()) {
  return {unlimited:true,limit:null,used:0,remaining:null,resetAt:null,usageDate:promptUsageDate(now)};
}

function mapConversation(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: row.title || "New chat",
    starred: Boolean(row.starred),
    retainedUntil: null,
    archivedAt: row.archived_at,
    summary: row.summary || "",
    state: row.state_json || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastMessageAt: row.last_message_at,
    access: row.access_permission || "owner",
    isOwner: row.is_owner === undefined ? true : Boolean(row.is_owner),
  };
}

function mapConversationShare(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    email: row.invitee_email,
    permission: row.permission,
    status: row.status,
    invitedByUserId: String(row.invited_by_user_id),
    inviteeUserId: row.invitee_user_id ? String(row.invitee_user_id) : null,
    emailDeliveryId: row.email_delivery_id || null,
    emailDeliveryError: row.email_delivery_error || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapAiMessage(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    role: row.role,
    content: row.content || "",
    status: row.status || "complete",
    modelId: row.model_id || null,
    openRouterResponseId: row.openrouter_response_id || null,
    usage: row.usage_json || null,
    trace: row.trace_json || [],
    sources: row.sources_json || [],
    attachments: row.attachments_json || [],
    blocks: row.blocks_json || [],
    parentMessageId: row.parent_message_id ? String(row.parent_message_id) : null,
    revisionIndex: Number(row.revision_index || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function publicProposalPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload || null;
  const { _salesPipeline, _execution, ...publicPayload } = payload;
  void _salesPipeline;
  void _execution;
  return publicPayload;
}

function mapActionProposal(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    messageId: row.message_id ? String(row.message_id) : null,
    actionType: row.action_type,
    entityType: row.entity_type,
    entityId: row.entity_id || null,
    proposedPayload: publicProposalPayload(row.proposed_payload_json),
    beforePayload: row.before_payload_json || null,
    diff: row.diff_json || null,
    riskLevel: row.risk_level,
    status: row.status,
    confirmationRequired: Boolean(row.confirmation_required),
    confirmedByUserId: row.confirmed_by_user_id ? String(row.confirmed_by_user_id) : null,
    confirmedAt: row.confirmed_at || null,
    executedAt: row.executed_at || null,
    branchPrunedAt: row.branch_pruned_at || null,
    createdAt: row.created_at,
  };
}

export async function ensureAiSchema() {
  if (schemaReady) return;
  if (schemaReadyPromise) {
    await schemaReadyPromise;
    return;
  }

  schemaReadyPromise = (async () => {
    const sql = getSqlClient();
    if (await isRuntimeSchemaCurrent(sql, "ai", AI_SCHEMA_VERSION)) {
      schemaReady = true;
      return;
    }
    await sql.transaction((txn) => [
      txn`SELECT pg_advisory_xact_lock(${AI_SCHEMA_LOCK_KEY})`,
      txn`
        CREATE TABLE IF NOT EXISTS ai_conversations (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          title TEXT NOT NULL DEFAULT 'New chat',
          starred BOOLEAN NOT NULL DEFAULT FALSE,
          summary TEXT NOT NULL DEFAULT '',
          state_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          retained_until TIMESTAMPTZ NOT NULL,
          archived_at TIMESTAMPTZ NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_message_at TIMESTAMPTZ NULL
        )
      `,
      txn`ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT ''`,
      txn`ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS state_json JSONB NOT NULL DEFAULT '{}'::jsonb`,
      txn`ALTER TABLE ai_conversations ADD COLUMN IF NOT EXISTS codex_review BOOLEAN NOT NULL DEFAULT FALSE`,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS ai_conversations_codex_review_owner_idx
        ON ai_conversations (user_id) WHERE codex_review AND archived_at IS NULL`,
      txn`CREATE TABLE IF NOT EXISTS ai_chat_folders (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      txn`CREATE INDEX IF NOT EXISTS ai_chat_folders_owner_idx ON ai_chat_folders(user_id, name)`,
      txn`CREATE TABLE IF NOT EXISTS ai_agent_runs (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
        actor_user_id TEXT NOT NULL, mode TEXT NOT NULL, objective TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','waiting_for_user','waiting_for_approval','waiting_for_auth','waiting_for_browser','paused','completed','failed','cancelled')),
        checkpoint_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        lease_token TEXT, lease_until TIMESTAMPTZ, revision INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      txn`CREATE INDEX IF NOT EXISTS ai_agent_runs_ready_idx ON ai_agent_runs(status,lease_until,created_at)`,
      txn`ALTER TABLE ai_agent_runs DROP CONSTRAINT IF EXISTS ai_agent_runs_status_check`,
      txn`ALTER TABLE ai_agent_runs ADD CONSTRAINT ai_agent_runs_status_check CHECK(status IN ('queued','running','waiting_for_user','waiting_for_approval','waiting_for_auth','waiting_for_browser','paused','completed','failed','cancelled'))`,
      txn`CREATE TABLE IF NOT EXISTS ai_agent_run_steps (
        run_id TEXT NOT NULL REFERENCES ai_agent_runs(id) ON DELETE CASCADE,
        step_key TEXT NOT NULL, operation TEXT NOT NULL, arguments_json JSONB NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('started','completed','failed','uncertain')),
        result_json JSONB, error_json JSONB,
        lease_token TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(run_id,step_key)
      )`,
      txn`CREATE TABLE IF NOT EXISTS ai_chat_placements (
        user_id TEXT NOT NULL, conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
        folder_id TEXT NOT NULL REFERENCES ai_chat_folders(id) ON DELETE CASCADE,
        PRIMARY KEY(user_id, conversation_id)
      )`,
      txn`
        CREATE INDEX IF NOT EXISTS ai_conversations_user_visible_idx
        ON ai_conversations (user_id, archived_at, starred, retained_until DESC, updated_at DESC)
      `,
      txn`
        CREATE TABLE IF NOT EXISTS ai_messages (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
          content TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'complete',
          model_id TEXT NULL,
          openrouter_response_id TEXT NULL,
          usage_json JSONB NULL,
          trace_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          sources_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          attachments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          blocks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          parent_message_id TEXT NULL REFERENCES ai_messages(id) ON DELETE SET NULL,
          revision_index INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS attachments_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
      txn`ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS blocks_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
      txn`
        CREATE INDEX IF NOT EXISTS ai_messages_conversation_created_idx
        ON ai_messages (conversation_id, created_at ASC)
      `,
      txn`
        CREATE TABLE IF NOT EXISTS ai_tool_calls (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          message_id TEXT NULL REFERENCES ai_messages(id) ON DELETE SET NULL,
          user_id TEXT NOT NULL,
          tool_name TEXT NOT NULL,
          arguments_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          result_json JSONB NULL,
          risk_level TEXT NOT NULL DEFAULT 'READ_ONLY',
          status TEXT NOT NULL DEFAULT 'pending',
          error_message TEXT NULL,
          started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          finished_at TIMESTAMPTZ NULL
        )
      `,
      txn`
        CREATE TABLE IF NOT EXISTS ai_action_proposals (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          message_id TEXT NULL REFERENCES ai_messages(id) ON DELETE SET NULL,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          user_id TEXT NOT NULL,
          action_type TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NULL,
          proposed_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          before_payload_json JSONB NULL,
          diff_json JSONB NULL,
          risk_level TEXT NOT NULL DEFAULT 'MEDIUM_WRITE',
          status TEXT NOT NULL DEFAULT 'pending',
          confirmation_required BOOLEAN NOT NULL DEFAULT TRUE,
          confirmed_by_user_id TEXT NULL,
          confirmed_at TIMESTAMPTZ NULL,
          executed_at TIMESTAMPTZ NULL,
          audit_event_id TEXT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`
        CREATE INDEX IF NOT EXISTS ai_action_proposals_conversation_idx
        ON ai_action_proposals (conversation_id, status, created_at DESC)
      `,
      txn`ALTER TABLE ai_action_proposals ADD COLUMN IF NOT EXISTS codex_review_key TEXT`,
      txn`
        CREATE TABLE IF NOT EXISTS ai_conversation_continuations (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL,
          proposal_id TEXT NULL,
          customer_id TEXT NULL,
          reason TEXT NOT NULL DEFAULT 'approved_action',
          instruction TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed','cancelled')),
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT NULL,
          available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          claimed_at TIMESTAMPTZ NULL,
          completed_at TIMESTAMPTZ NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`
        CREATE INDEX IF NOT EXISTS ai_conversation_continuations_ready_idx
        ON ai_conversation_continuations (status, available_at, created_at)
      `,
      txn`ALTER TABLE ai_conversation_continuations DROP CONSTRAINT IF EXISTS ai_conversation_continuations_status_check`,
      txn`ALTER TABLE ai_conversation_continuations ADD CONSTRAINT ai_conversation_continuations_status_check CHECK (status IN ('pending','processing','completed','failed','cancelled'))`,
      txn`ALTER TABLE ai_action_proposals ADD COLUMN IF NOT EXISTS branch_pruned_at TIMESTAMPTZ NULL`,
      txn`CREATE UNIQUE INDEX IF NOT EXISTS ai_action_proposals_codex_review_idx
        ON ai_action_proposals (conversation_id, codex_review_key)
        WHERE codex_review_key IS NOT NULL AND branch_pruned_at IS NULL
          AND status IN ('pending', 'approved', 'executed')`,
      txn`
        CREATE TABLE IF NOT EXISTS ai_audit_events (
          id TEXT PRIMARY KEY,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          user_id TEXT NOT NULL,
          conversation_id TEXT NULL,
          message_id TEXT NULL,
          event_type TEXT NOT NULL,
          entity_type TEXT NULL,
          entity_id TEXT NULL,
          action_type TEXT NULL,
          risk_level TEXT NULL,
          before_payload_json JSONB NULL,
          after_payload_json JSONB NULL,
          tool_name TEXT NULL,
          tool_args_json JSONB NULL,
          model_id TEXT NULL,
          openrouter_response_id TEXT NULL,
          token_usage_json JSONB NULL,
          cost_reported NUMERIC NULL,
          permission_snapshot_json JSONB NULL,
          ip_address TEXT NULL,
          user_agent TEXT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`
        CREATE INDEX IF NOT EXISTS ai_audit_events_conversation_idx
        ON ai_audit_events (conversation_id, created_at DESC)
      `,
      txn`
        CREATE TABLE IF NOT EXISTS ai_conversation_shares (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          invited_by_user_id TEXT NOT NULL,
          invitee_email TEXT NOT NULL,
          invitee_user_id TEXT NULL,
          permission TEXT NOT NULL CHECK (permission IN ('read','write','read_write')),
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
          invite_token TEXT NOT NULL UNIQUE,
          email_delivery_id TEXT NULL,
          email_delivery_error TEXT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (conversation_id, invitee_email)
        )
      `,
      txn`UPDATE ai_conversation_shares SET permission='read_write',updated_at=NOW() WHERE permission='write'`,
      txn`ALTER TABLE ai_conversation_shares DROP CONSTRAINT IF EXISTS ai_conversation_shares_permission_check`,
      txn`ALTER TABLE ai_conversation_shares ADD CONSTRAINT ai_conversation_shares_permission_check CHECK (permission IN ('read','read_write'))`,
      txn`CREATE INDEX IF NOT EXISTS ai_conversation_shares_recipient_idx ON ai_conversation_shares(invitee_email,status,updated_at DESC)`,
      txn`
        CREATE TABLE IF NOT EXISTS ai_model_registry (
          id TEXT PRIMARY KEY,
          model_id TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          is_free_verified BOOLEAN NOT NULL DEFAULT FALSE,
          prompt_price TEXT NULL,
          completion_price TEXT NULL,
          supports_tools BOOLEAN NOT NULL DEFAULT FALSE,
          supports_structured_outputs BOOLEAN NOT NULL DEFAULT FALSE,
          supports_reasoning BOOLEAN NOT NULL DEFAULT FALSE,
          context_length INTEGER NULL,
          max_completion_tokens INTEGER NULL,
          raw_metadata_json JSONB NULL,
          last_verified_at TIMESTAMPTZ NULL,
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`ALTER TABLE ai_model_registry ADD COLUMN IF NOT EXISTS max_completion_tokens INTEGER NULL`,
      txn`ALTER TABLE ai_model_registry ADD COLUMN IF NOT EXISTS last_verified_at TIMESTAMPTZ NULL`,
      txn`ALTER TABLE ai_model_registry ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT TRUE`,
      txn`
        CREATE TABLE IF NOT EXISTS ai_message_feedback (
          id TEXT PRIMARY KEY,
          message_id TEXT NOT NULL REFERENCES ai_messages(id) ON DELETE CASCADE,
          conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL,
          feedback_type TEXT NOT NULL,
          feedback_text TEXT NULL,
          has_workflow_effect BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`
        CREATE TABLE IF NOT EXISTS ai_exports (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          message_id TEXT NULL REFERENCES ai_messages(id) ON DELETE CASCADE,
          org_id TEXT NOT NULL DEFAULT 'usatii',
          user_id TEXT NOT NULL,
          export_type TEXT NOT NULL,
          export_payload_json JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`
        CREATE TABLE IF NOT EXISTS ai_daily_prompt_usage (
          user_id TEXT NOT NULL,
          usage_date TEXT NOT NULL,
          prompt_count INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, usage_date)
        )
      `,
      txn`
        CREATE TABLE IF NOT EXISTS ai_sales_photos (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL,
          storage_key TEXT NOT NULL UNIQUE,
          mime_type TEXT NOT NULL,
          size_bytes BIGINT NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`CREATE INDEX IF NOT EXISTS ai_sales_photos_conversation_idx ON ai_sales_photos(conversation_id,created_at ASC)`,
    ]);
    await markRuntimeSchemaCurrent(sql, "ai", AI_SCHEMA_VERSION);
    schemaReady = true;
  })().catch((error) => {
    schemaReadyPromise = null;
    throw error;
  });

  await schemaReadyPromise;
}

export async function getAiPromptQuota({ user, now = new Date() } = {}) {
  if(hasUnlimitedAiPromptQuota(user))return unlimitedPromptQuota(now);
  const normalizedUserId = userId(user);
  if (!normalizedUserId) return mapPromptQuota(null, now);
  await ensureAiSchema();
  const sql = getSqlClient();
  const usageDate = promptUsageDate(now);
  const rows = await sql`
    SELECT prompt_count
    FROM ai_daily_prompt_usage
    WHERE user_id = ${normalizedUserId}
      AND usage_date = ${usageDate}
    LIMIT 1
  `;
  return mapPromptQuota(rows[0], now);
}

export async function consumeAiPromptQuota({ user, now = new Date() } = {}) {
  if(hasUnlimitedAiPromptQuota(user))return {...unlimitedPromptQuota(now),allowed:true};
  const normalizedUserId = userId(user);
  if (!normalizedUserId) return { ...mapPromptQuota(null, now), allowed: false };
  await ensureAiSchema();
  const sql = getSqlClient();
  const usageDate = promptUsageDate(now);
  const limit = aiDailyPromptLimit();
  const rows = await sql`
    INSERT INTO ai_daily_prompt_usage (user_id, usage_date, prompt_count)
    VALUES (${normalizedUserId}, ${usageDate}, 1)
    ON CONFLICT (user_id, usage_date) DO UPDATE SET
      prompt_count = ai_daily_prompt_usage.prompt_count + 1,
      updated_at = NOW()
    WHERE ai_daily_prompt_usage.prompt_count < ${limit}
    RETURNING prompt_count
  `;
  if (rows[0]) return { ...mapPromptQuota(rows[0], now), allowed: true };
  const quota = await getAiPromptQuota({ user, now });
  return { ...quota, allowed: false };
}

export async function upsertAiModelRegistryEntries({ entries = [] } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return;
  await ensureAiSchema();
  const sql = getSqlClient();
  for (const entry of entries) {
    const modelId = String(entry.modelId || entry.id || "").trim();
    if (!modelId) continue;
    await sql`
      INSERT INTO ai_model_registry (
        id,
        model_id,
        name,
        is_free_verified,
        prompt_price,
        completion_price,
        supports_tools,
        supports_structured_outputs,
        supports_reasoning,
        context_length,
        max_completion_tokens,
        raw_metadata_json,
        last_verified_at,
        enabled,
        fetched_at,
        updated_at
      )
      VALUES (
        ${modelId},
        ${modelId},
        ${String(entry.name || modelId).slice(0, 240)},
        ${Boolean(entry.isFreeVerified)},
        ${entry.promptPrice == null ? null : String(entry.promptPrice)},
        ${entry.completionPrice == null ? null : String(entry.completionPrice)},
        ${Boolean(entry.supportsTools)},
        ${Boolean(entry.supportsStructuredOutputs)},
        ${Boolean(entry.supportsReasoning)},
        ${entry.contextLength == null ? null : Number(entry.contextLength) || null},
        ${entry.maxCompletionTokens == null ? null : Number(entry.maxCompletionTokens) || null},
        ${entry.rawMetadata ? JSON.stringify(entry.rawMetadata) : null},
        ${Boolean(entry.isFreeVerified) ? new Date().toISOString() : null},
        ${entry.enabled === undefined ? true : Boolean(entry.enabled)},
        NOW(),
        NOW()
      )
      ON CONFLICT (model_id) DO UPDATE SET
        name = EXCLUDED.name,
        is_free_verified = EXCLUDED.is_free_verified,
        prompt_price = EXCLUDED.prompt_price,
        completion_price = EXCLUDED.completion_price,
        supports_tools = EXCLUDED.supports_tools,
        supports_structured_outputs = EXCLUDED.supports_structured_outputs,
        supports_reasoning = EXCLUDED.supports_reasoning,
        context_length = EXCLUDED.context_length,
        max_completion_tokens = EXCLUDED.max_completion_tokens,
        raw_metadata_json = EXCLUDED.raw_metadata_json,
        last_verified_at = EXCLUDED.last_verified_at,
        enabled = EXCLUDED.enabled,
        fetched_at = EXCLUDED.fetched_at,
        updated_at = NOW()
    `;
  }
}

export async function getRecentAiModelRegistryEntries({ modelIds = [], maxAgeHours = 6 } = {}) {
  const ids = [...new Set((modelIds || []).map(String).map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return [];
  await ensureAiSchema();
  const sql = getSqlClient();
  const hours = Math.max(1, Math.min(24, Number(maxAgeHours) || 6));
  return sql`
    SELECT model_id, raw_metadata_json, last_verified_at
    FROM ai_model_registry
    WHERE model_id = ANY(${ids})
      AND is_free_verified = TRUE
      AND enabled = TRUE
      AND last_verified_at >= NOW() - (${hours}::TEXT || ' hours')::INTERVAL
  `;
}

export async function createAiConversation({ user, title = "New chat" } = {}) {
  const normalizedUserId = userId(user);
  if (!normalizedUserId) throw new Error("User id is required.");
  await ensureAiSchema();
  const sql = getSqlClient();
  const id = randomUUID();
  const rows = await sql`
    INSERT INTO ai_conversations (id, user_id, title, retained_until)
    VALUES (${id}, ${normalizedUserId}, ${String(title || "New chat").slice(0, 160)}, 'infinity'::timestamptz)
    RETURNING *
  `;
  const conversation = mapConversation(rows[0]);
  await recordAiAuditEvent({
    user,
    conversationId: conversation.id,
    eventType: "conversation_created",
  });
  return conversation;
}

export async function getAiRuntimeSql() {
  await ensureAiSchema();
  return getSqlClient();
}

export async function getOrCreateCodexReviewConversation(user) {
  await ensureAiSchema();
  const sql = getSqlClient();
  const [row] = await sql`
    INSERT INTO ai_conversations (id, user_id, title, retained_until, codex_review)
    VALUES (${randomUUID()}, ${userId(user)}, 'Codex action review',
      'infinity'::timestamptz, TRUE)
    ON CONFLICT (user_id) WHERE codex_review AND archived_at IS NULL
    DO UPDATE SET retained_until = EXCLUDED.retained_until, updated_at = NOW()
    RETURNING id
  `;
  return String(row.id);
}

export async function getCodexActionReview(user, proposalId) {
  await ensureAiSchema();
  const sql = getSqlClient();
  const [row] = await sql`
    SELECT p.*, p.proposed_payload_json #>> '{_execution,code}' AS execution_code,
      p.proposed_payload_json #>> '{_execution,executionUncertain}' AS execution_uncertain
    FROM ai_action_proposals p
    JOIN ai_conversations c ON c.id = p.conversation_id
    WHERE p.id = ${proposalId} AND p.user_id = ${userId(user)} AND c.user_id = p.user_id
      AND c.codex_review AND p.codex_review_key IS NOT NULL
      AND c.archived_at IS NULL
      AND p.branch_pruned_at IS NULL
  `;
  return row ? {
    id: String(row.id), conversationId: String(row.conversation_id),
    entityType: row.entity_type, entityId: row.entity_id,
    status: row.status, executedAt: row.executed_at,
    ...(row.entity_type === "automation_live_run" && row.status === "executed" ? { runId: row.proposed_payload_json?._execution?.runId } : {}),
    ...(row.entity_type === "recruiting_approval" && row.status === "executed" ? { passwordSetupEmailStatus: row.proposed_payload_json?._execution?.passwordSetupEmailStatus } : {}),
    ...(row.entity_type === "library_file_delete" && row.status === "executed" ? { storageCleanup: row.proposed_payload_json?._execution?.storageCleanup } : {}),
    ...(row.entity_type === "invoice_post" && row.status === "executed" ? { qboInvoiceId: row.proposed_payload_json?._execution?.qboInvoiceId } : {}),
    ...(row.entity_type === "invoice_customer_create" && row.status === "executed" ? { qboCustomerId: row.proposed_payload_json?._execution?.qboCustomerId } : {}),
    ...(row.entity_type === "adp_export" && row.status === "executed" ? { jobs: row.proposed_payload_json?._execution?.jobs } : {}),
    ...(row.entity_type === "quickbooks_approval" && row.status === "executed" ? { approvalId: row.proposed_payload_json?._execution?.approvalId } : {}),
    ...(dashboardReviewTypes.includes(row.entity_type) && row.status === "executed" ? { result: row.proposed_payload_json?._execution } : {}),
    executionCode: row.execution_code, executionUncertain: row.execution_uncertain === "true",
  } : null;
}

export async function listAiChatFolders({ user } = {}) {
  const actor = userId(user);
  if (!actor) throw new Error("User is required.");
  await ensureAiSchema();
  const sql = getSqlClient();
  const [folders, placements] = await Promise.all([
    sql`SELECT id, name FROM ai_chat_folders WHERE user_id=${actor} ORDER BY name, id`,
    sql`SELECT p.conversation_id, p.folder_id FROM ai_chat_placements p JOIN ai_chat_folders f ON f.id=p.folder_id AND f.user_id=p.user_id WHERE p.user_id=${actor}`,
  ]);
  return { folders, placements: placements.map((row) => ({ conversationId: row.conversation_id, folderId: row.folder_id })) };
}

export async function manageAiChatFolder({ user, action, folderId, name, conversationId } = {}) {
  const actor = userId(user);
  if (!actor) throw new Error("User is required.");
  await ensureAiSchema();
  const sql = getSqlClient();
  const title = String(name || "").trim();
  if (["create", "rename"].includes(action) && (!title || title.length > 160)) throw Object.assign(new Error("Folder name must contain 1–160 characters."), { status: 400 });
  if (action === "create") {
    const rows = await sql`INSERT INTO ai_chat_folders(id,user_id,name) VALUES(${randomUUID()},${actor},${title}) RETURNING id,name`;
    return { folder: rows[0] };
  }
  if (action === "rename" || action === "delete") {
    const rows = action === "rename"
      ? await sql`UPDATE ai_chat_folders SET name=${title},updated_at=NOW() WHERE id=${folderId} AND user_id=${actor} RETURNING id,name`
      : await sql`DELETE FROM ai_chat_folders WHERE id=${folderId} AND user_id=${actor} RETURNING id`;
    if (!rows.length) throw Object.assign(new Error("Folder not found."), { status: 404 });
    return { folder: rows[0] };
  }
  if (action === "move") {
    if (!await getAiConversationForUser({ user, conversationId })) throw Object.assign(new Error("Chat not found."), { status: 404 });
    if (!folderId) {
      await sql`DELETE FROM ai_chat_placements WHERE user_id=${actor} AND conversation_id=${conversationId}`;
    } else {
      const rows = await sql`INSERT INTO ai_chat_placements(user_id,conversation_id,folder_id)
        SELECT ${actor},${conversationId},id FROM ai_chat_folders WHERE id=${folderId} AND user_id=${actor}
        ON CONFLICT(user_id,conversation_id) DO UPDATE SET folder_id=EXCLUDED.folder_id RETURNING folder_id`;
      if (!rows.length) throw Object.assign(new Error("Folder not found."), { status: 404 });
    }
    return { conversationId, folderId: folderId || null };
  }
  throw Object.assign(new Error("Unsupported folder action."), { status: 400 });
}

async function pmDigestAccess(user,conversations){
  return new Set();
}

export async function listAiConversations({ user, includeArchived = false, query = "", limit = 80 } = {}) {
  const normalizedUserId = userId(user);
  if (!normalizedUserId) return [];
  await ensureAiSchema();
  const sql = getSqlClient();
  const normalizedLimit = limit === null ? null : Math.max(1, Math.min(200, Number(limit) || 80));
  const rows = await sql`
    SELECT c.*,
      CASE WHEN c.user_id=${normalizedUserId} THEN 'owner' ELSE s.permission END AS access_permission,
      (c.user_id=${normalizedUserId}) AS is_owner
    FROM ai_conversations c
    LEFT JOIN ai_conversation_shares s ON s.conversation_id=c.id
      AND s.status='active'
      AND (s.invitee_user_id=${normalizedUserId} OR LOWER(s.invitee_email)=LOWER(${String(user?.email || "").trim()}))
    WHERE (c.user_id = ${normalizedUserId} OR s.id IS NOT NULL)
      AND (c.archived_at IS NULL OR (${Boolean(includeArchived)} AND c.user_id = ${normalizedUserId}))
      AND strpos(lower(coalesce(c.title,'')),lower(${String(query).slice(0,180)})) > 0
    ORDER BY (c.state_json ? 'pmDigest' AND c.starred) DESC, c.starred DESC, COALESCE(c.last_message_at, c.updated_at, c.created_at) DESC
    LIMIT ${normalizedLimit}
  `;
  const conversations=rows.map(mapConversation),allowed=await pmDigestAccess(user,conversations);
  return conversations.filter(c=>!c.state?.pmDigest||allowed.has(c.id));
}

export async function getAiConversationForUser({ user, conversationId, includeOwnedArchived = false } = {}) {
  const normalizedUserId = userId(user);
  const normalizedConversationId = String(conversationId || "").trim();
  if (!normalizedUserId || !normalizedConversationId) return null;
  await ensureAiSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT c.*,
      CASE WHEN c.user_id=${normalizedUserId} THEN 'owner' ELSE s.permission END AS access_permission,
      (c.user_id=${normalizedUserId}) AS is_owner
    FROM ai_conversations c
    LEFT JOIN ai_conversation_shares s ON s.conversation_id=c.id
      AND s.status='active'
      AND (s.invitee_user_id=${normalizedUserId} OR LOWER(s.invitee_email)=LOWER(${String(user?.email || "").trim()}))
    WHERE c.id = ${normalizedConversationId}
      AND (c.user_id = ${normalizedUserId} OR s.id IS NOT NULL)
      AND (c.archived_at IS NULL OR (${Boolean(includeOwnedArchived)} AND c.user_id = ${normalizedUserId}))
    LIMIT 1
  `;
  const conversation=mapConversation(rows[0]);
  if(conversation?.state?.pmDigest&&!(await pmDigestAccess(user,[conversation])).has(conversation.id))return null;
  return conversation;
}

export async function updateAiConversation({ user, conversationId, patch = {} } = {}) {
  const existing = await getAiConversationForUser({ user, conversationId });
  if (!existing || !["owner","read_write"].includes(existing.access)) return null;
  const sql = getSqlClient();
  const title = patch.title === undefined ? existing.title : String(patch.title || "New chat").slice(0, 160);
  const starred = patch.starred === undefined ? existing.starred : Boolean(patch.starred);
  const rows = await sql`
    UPDATE ai_conversations
    SET title = ${title},
        starred = ${starred},
        updated_at = NOW()
    WHERE id = ${existing.id}
    RETURNING *
  `;
  const conversation = {...mapConversation(rows[0]),access:existing.access,isOwner:existing.isOwner};
  if (patch.title !== undefined && title !== existing.title) {
    await recordAiAuditEvent({user,conversationId:existing.id,eventType:"conversation_title_changed",beforePayload:{title:existing.title},afterPayload:{title}});
  }
  if (patch.starred !== undefined && Boolean(patch.starred) !== existing.starred) {
    await recordAiAuditEvent({
      user,
      conversationId: conversation.id,
      eventType: Boolean(patch.starred) ? "chat_starred" : "chat_unstarred",
      beforePayload: { starred: existing.starred, retainedUntil: existing.retainedUntil },
      afterPayload: { starred: conversation.starred, retainedUntil: conversation.retainedUntil },
    });
  }
  return conversation;
}

export async function updateAiConversationState({user,conversationId,state={}}={}) {
  const existing=await getAiConversationForUser({user,conversationId});
  if(!existing||!["owner","read_write"].includes(existing.access))return null;
  const sql=getSqlClient(),next=state&&typeof state==="object"&&!Array.isArray(state)?state:{};
  const rows=await sql`
    UPDATE ai_conversations
    SET state_json=${JSON.stringify(next)}::jsonb,updated_at=NOW()
    WHERE id=${existing.id}
    RETURNING *
  `;
  return mapConversation(rows[0]);
}

export async function setAiConversationActiveTurn({user,conversationId,turn=null}={}) {
  const existing=await getAiConversationForUser({user,conversationId});
  if(!existing)return null;
  const sql=getSqlClient();
  const rows=turn?await sql`
    UPDATE ai_conversations
    SET state_json=jsonb_set(COALESCE(state_json,'{}'::jsonb),'{activeTurn}',${JSON.stringify(turn)}::jsonb,true),updated_at=NOW()
    WHERE id=${existing.id} AND user_id=${userId(user)}
    RETURNING *
  `:await sql`
    UPDATE ai_conversations
    SET state_json=COALESCE(state_json,'{}'::jsonb)-'activeTurn',updated_at=NOW()
    WHERE id=${existing.id} AND user_id=${userId(user)}
    RETURNING *
  `;
  return mapConversation(rows[0]);
}

export async function enqueueAiConversationContinuation({user,conversationId,continuation={}}={}){
  const existing=await getAiConversationForUser({user,conversationId});
  if(!existing)return null;
  const event={
    id:String(continuation.id||randomUUID()),
    status:"pending",
    reason:String(continuation.reason||"approved_action").slice(0,120),
    proposalId:String(continuation.proposalId||"").slice(0,160),
    customerId:String(continuation.customerId||"").slice(0,160),
    instruction:String(continuation.instruction||"").slice(0,12000),
    attempts:0,
    createdAt:new Date().toISOString(),
  };
  const sql=getSqlClient();
  await sql.transaction((txn)=>[
    txn`
      INSERT INTO ai_conversation_continuations
        (id,conversation_id,user_id,proposal_id,customer_id,reason,instruction,status,attempts)
      VALUES
        (${event.id},${existing.id},${userId(user)},${event.proposalId||null},${event.customerId||null},${event.reason},${event.instruction},'pending',0)
      ON CONFLICT (id) DO NOTHING
    `,
    txn`
      UPDATE ai_conversations
      SET state_json=jsonb_set(COALESCE(state_json,'{}'::jsonb),'{pendingContinuation}',${JSON.stringify(event)}::jsonb,true),
          updated_at=NOW()
      WHERE id=${existing.id}
    `,
  ]);
  await recordAiAuditEvent({user,conversationId:existing.id,eventType:"sales_continuation_queued",entityId:event.proposalId,afterPayload:event});
  return event;
}

export async function claimAiConversationContinuation({user,conversationId,eventId}={}){
  const existing=await getAiConversationForUser({user,conversationId});
  if(!existing)return null;
  const sql=getSqlClient(),claimedAt=new Date().toISOString();
  const rows=await sql`
    UPDATE ai_conversation_continuations
    SET status='processing',claimed_at=${claimedAt},updated_at=NOW()
    WHERE id=${String(eventId||"")}
      AND conversation_id=${existing.id}
      AND user_id=${userId(user)}
      AND (
        (status='pending' AND available_at<=NOW())
        OR (status='processing' AND claimed_at<NOW()-INTERVAL '5 minutes')
      )
    RETURNING *
  `;
  const row=rows[0];
  if(!row)return null;
  const event={id:String(row.id),status:"processing",reason:row.reason,proposalId:row.proposal_id||"",customerId:row.customer_id||"",instruction:row.instruction,attempts:Number(row.attempts||0),createdAt:row.created_at,claimedAt};
  await sql`
    UPDATE ai_conversations
    SET state_json=jsonb_set(COALESCE(state_json,'{}'::jsonb),'{pendingContinuation}',${JSON.stringify(event)}::jsonb,true),updated_at=NOW()
    WHERE id=${existing.id}
  `;
  return event;
}

export async function finishAiConversationContinuation({user,conversationId,eventId,error=""}={}){
  const existing=await getAiConversationForUser({user,conversationId});
  if(!existing)return null;
  const sql=getSqlClient();
  if(error){
    const rows=await sql`
      UPDATE ai_conversation_continuations
      SET status=CASE WHEN attempts+1>=5 THEN 'failed' ELSE 'pending' END,
          attempts=attempts+1,
          last_error=${String(error).slice(0,1000)},
          available_at=NOW()+make_interval(secs=>LEAST(300,15*POWER(2,attempts)::int)),
          updated_at=NOW()
      WHERE id=${String(eventId||"")} AND conversation_id=${existing.id} AND user_id=${userId(user)}
        AND status<>'cancelled'
      RETURNING *
    `;
    const row=rows[0];
    if(!row)return null;
    const event={id:String(row.id),status:row.status,reason:row.reason,proposalId:row.proposal_id||"",customerId:row.customer_id||"",instruction:row.instruction,attempts:Number(row.attempts||0),lastError:row.last_error,lastFailedAt:row.updated_at,createdAt:row.created_at};
    await sql`
      UPDATE ai_conversations
      SET state_json=jsonb_set(COALESCE(state_json,'{}'::jsonb),'{pendingContinuation}',${JSON.stringify(event)}::jsonb,true),updated_at=NOW()
      WHERE id=${existing.id} AND state_json#>>'{pendingContinuation,id}'=${String(eventId||"")}
    `;
    return event;
  }
  await sql.transaction((txn)=>[
    txn`
      UPDATE ai_conversation_continuations
      SET status='completed',completed_at=NOW(),updated_at=NOW()
      WHERE id=${String(eventId||"")} AND conversation_id=${existing.id} AND user_id=${userId(user)}
        AND status<>'cancelled'
    `,
    txn`
      UPDATE ai_conversations
      SET state_json=state_json-'pendingContinuation',updated_at=NOW()
      WHERE id=${existing.id} AND state_json#>>'{pendingContinuation,id}'=${String(eventId||"")}
    `,
  ]);
  return {id:String(eventId||"")};
}

export async function cancelAiConversationContinuation({user,conversationId,eventId}={}){
  const existing=await getAiConversationForUser({user,conversationId});
  if(!existing)return null;
  const id=String(eventId||existing.state?.pendingContinuation?.id||"").trim();
  if(!id)return null;
  const sql=getSqlClient(),cancelledAt=new Date().toISOString();
  const rows=await sql`
    UPDATE ai_conversation_continuations
    SET status='cancelled',last_error='Cancelled by user.',updated_at=NOW()
    WHERE id=${id} AND conversation_id=${existing.id} AND user_id=${userId(user)}
      AND status IN ('pending','processing')
    RETURNING id
  `;
  await sql`
    UPDATE ai_conversations
    SET state_json=(COALESCE(state_json,'{}'::jsonb)-'pendingContinuation')
      || jsonb_build_object('salesPipeline',
        COALESCE(state_json->'salesPipeline','{}'::jsonb)
        || jsonb_build_object('status','cancelled','cancelledAt',${cancelledAt})
      ),
      updated_at=NOW()
    WHERE id=${existing.id} AND user_id=${userId(user)}
      AND state_json#>>'{pendingContinuation,id}'=${id}
  `;
  return rows[0]?{id,cancelledAt}:null;
}

export async function listReadyAiConversationContinuations({limit=10}={}){
  await ensureAiSchema();
  const sql=getSqlClient(),normalizedLimit=Math.max(1,Math.min(50,Number(limit)||10));
  const rows=await sql`
    SELECT id,conversation_id,user_id
    FROM ai_conversation_continuations
    WHERE attempts<5
      AND (
        (status='pending' AND available_at<=NOW())
        OR (status='processing' AND claimed_at<NOW()-INTERVAL '5 minutes')
      )
    ORDER BY available_at ASC,created_at ASC
    LIMIT ${normalizedLimit}
  `;
  return rows.map((row)=>({id:String(row.id),conversationId:String(row.conversation_id),userId:String(row.user_id)}));
}

export async function archiveAiConversation({ user, conversationId } = {}) {
  const existing = await getAiConversationForUser({ user, conversationId });
  if (!existing || !existing.isOwner) return false;
  const sql = getSqlClient();
  await sql`
    UPDATE ai_conversations
    SET archived_at = NOW(), updated_at = NOW()
    WHERE id = ${existing.id}
  `;
  await recordAiAuditEvent({
    user,
    conversationId: existing.id,
    eventType: "chat_archived",
  });
  return true;
}

export async function restoreAiConversation({ user, conversationId } = {}) {
  const existing = await getAiConversationForUser({ user, conversationId, includeOwnedArchived: true });
  if (!existing?.isOwner || !existing.archivedAt) return null;
  const actor = userId(user);
  const sql = getSqlClient();
  const [restored] = await sql`
    UPDATE ai_conversations c
    SET archived_at = NULL, updated_at = NOW(),
      codex_review = c.codex_review AND NOT EXISTS (
        SELECT 1 FROM ai_conversations active
        WHERE active.user_id = c.user_id AND active.codex_review AND active.archived_at IS NULL
      )
    WHERE c.id = ${conversationId} AND c.user_id = ${actor} AND c.archived_at IS NOT NULL
    RETURNING c.id
  `;
  if (!restored) return null;
  await recordAiAuditEvent({ user, conversationId, eventType: "chat_restored" });
  return getAiConversationForUser({ user, conversationId });
}

export async function listAiMessages({ user, conversationId, limit = 120 } = {}) {
  const conversation = await getAiConversationForUser({ user, conversationId });
  if (!conversation || !["owner","read","read_write"].includes(conversation.access)) return [];
  const sql = getSqlClient();
  const normalizedLimit = limit === null ? null : Math.max(1, Math.min(300, Number(limit) || 120));
  const rows = await sql`
    SELECT * FROM (
      SELECT *
      FROM ai_messages
      WHERE conversation_id = ${conversation.id}
        AND role IN ('user', 'assistant')
      ORDER BY created_at DESC, id DESC
      LIMIT ${normalizedLimit}
    ) recent
    ORDER BY created_at ASC, id ASC
  `;
  return rows.map(mapAiMessage);
}

export async function reviseAiUserMessageAndPrune({user,messageId,content,durableMode=null,workspaceScope="workspace",expectedConversationId=null}={}) {
  const normalizedUserId=userId(user),normalizedMessageId=String(messageId||"").trim(),normalizedContent=String(content||"").trim();
  if(!normalizedUserId||!normalizedMessageId)throw Object.assign(new Error("User message is required."),{code:"VALIDATION"});
  if(!normalizedContent)throw Object.assign(new Error("Edited message cannot be empty."),{code:"VALIDATION"});
  if(normalizedContent.length>50000)throw Object.assign(new Error("Edited message is too long."),{code:"VALIDATION"});
  if(durableMode!==null&&!["assistant","sales_expert","bid"].includes(durableMode))throw Object.assign(new Error("Unknown workflow mode."),{code:"VALIDATION"});
  const newRunId=durableMode===null?null:randomUUID();
  await ensureAiSchema();const sql=getSqlClient();
  const rows=await sql`
    WITH target AS (
      SELECT m.id,m.conversation_id,m.content,m.created_at,m.parent_message_id
      FROM ai_messages m
      INNER JOIN ai_conversations c ON c.id=m.conversation_id
      WHERE m.id=${normalizedMessageId} AND m.user_id=${normalizedUserId} AND m.role='user' AND c.user_id=${normalizedUserId} AND c.archived_at IS NULL
        AND (${expectedConversationId}::text IS NULL OR m.conversation_id=${expectedConversationId})
      LIMIT 1
    ), proposal_counts AS (
      SELECT COUNT(*)::int AS pruned_count,COUNT(*) FILTER (WHERE p.status='executed')::int AS executed_count
      FROM ai_action_proposals p,target t
      WHERE p.conversation_id=t.conversation_id AND (p.created_at,p.id)>(t.created_at,t.id) AND p.branch_pruned_at IS NULL
    ), pruned_proposals AS (
      UPDATE ai_action_proposals p SET branch_pruned_at=NOW()
      FROM target t
      WHERE p.conversation_id=t.conversation_id AND (p.created_at,p.id)>(t.created_at,t.id) AND p.branch_pruned_at IS NULL
      RETURNING p.id
    ), cancelled_runs AS (
      UPDATE ai_agent_runs r SET status='cancelled',lease_token=NULL,lease_until=NULL,
        revision=r.revision+1,updated_at=NOW()
      FROM target t WHERE r.conversation_id=t.conversation_id
        AND (r.created_at>=t.created_at OR t.id='user-run-'||r.id OR t.parent_message_id='user-run-'||r.id)
        AND r.status<>'cancelled' RETURNING r.id
    ), uncertain_steps AS (
      UPDATE ai_agent_run_steps s SET status='uncertain',
        error_json=jsonb_build_object('code','BRANCH_EDIT_INTERRUPTED','message','The chat was edited while this action may have been in progress.'),updated_at=NOW()
      FROM cancelled_runs r WHERE s.run_id=r.id AND s.status='started' RETURNING s.run_id,s.step_key
    ), pruned_photos AS (
      DELETE FROM ai_sales_photos p USING target t
      WHERE p.conversation_id=t.conversation_id AND p.user_id=${normalizedUserId} AND p.created_at>t.created_at
      RETURNING p.id,p.storage_key
    ), deleted_messages AS (
      DELETE FROM ai_messages m USING target t
      WHERE m.conversation_id=t.conversation_id AND (m.created_at,m.id)>(t.created_at,t.id)
      RETURNING m.id
    ), updated_message AS (
      UPDATE ai_messages m SET content=${normalizedContent},revision_index=m.revision_index+1,updated_at=NOW()
      FROM target t WHERE m.id=t.id
      RETURNING m.*
    ), queued_run AS (
      INSERT INTO ai_agent_runs(id,conversation_id,actor_user_id,mode,objective,checkpoint_json)
      SELECT ${newRunId},m.conversation_id,${normalizedUserId},${durableMode},m.content,
        jsonb_build_object('sourceMessageId',m.id,'imageIds',COALESCE((
          SELECT jsonb_agg(item->>'id') FROM jsonb_array_elements(m.attachments_json) item
          WHERE item->>'type'='sales_before_photo' AND item->>'id' IS NOT NULL
        ),'[]'::jsonb),'workspaceScope',${workspaceScope}::text,'branchEdit',true,'interruptedActionCount',(SELECT COUNT(*) FROM uncertain_steps))
      FROM updated_message m WHERE ${newRunId}::text IS NOT NULL RETURNING *
    ), updated_conversation AS (
      UPDATE ai_conversations c SET last_message_at=t.created_at,updated_at=NOW(),summary='',state_json='{}'::jsonb
      FROM target t WHERE c.id=t.conversation_id
      RETURNING c.id
    )
    SELECT updated_message.*,
      (SELECT content FROM target) AS previous_content,
      (SELECT COUNT(*)::int FROM deleted_messages) AS pruned_message_count,
      (SELECT pruned_count FROM proposal_counts) AS pruned_proposal_count,
      (SELECT executed_count FROM proposal_counts) AS preserved_executed_action_count,
      COALESCE((SELECT json_agg(json_build_object('id',id,'storageKey',storage_key)) FROM pruned_photos),'[]'::json) AS pruned_photos,
      (SELECT row_to_json(queued_run) FROM queued_run) AS queued_run
    FROM updated_message
  `;
  if(!rows[0])throw Object.assign(new Error("Editable user message not found."),{code:"NOT_FOUND",status:404});
  const row=rows[0],message=mapAiMessage(row);await updateConversationSummary({conversationId:message.conversationId});
  await recordAiAuditEvent({user,conversationId:message.conversationId,messageId:message.id,eventType:"user_message_revised",beforePayload:{content:String(row.previous_content||""),revisionIndex:Math.max(0,message.revisionIndex-1)},afterPayload:{content:message.content,revisionIndex:message.revisionIndex,prunedMessageCount:Number(row.pruned_message_count||0),prunedProposalCount:Number(row.pruned_proposal_count||0),preservedExecutedActionCount:Number(row.preserved_executed_action_count||0)}});
  return {message,queuedRun:row.queued_run||null,prunedMessageCount:Number(row.pruned_message_count||0),prunedProposalCount:Number(row.pruned_proposal_count||0),preservedExecutedActionCount:Number(row.preserved_executed_action_count||0),prunedPhotos:Array.isArray(row.pruned_photos)?row.pruned_photos:[]};
}

export async function appendAiMessage({
  user,
  conversationId,
  role,
  content = "",
  status = "complete",
  modelId = null,
  openRouterResponseId = null,
  usage = null,
  trace = [],
  sources = [],
  attachments = [],
  blocks = [],
  parentMessageId = null,
  revisionIndex = 0,
} = {}) {
  const normalizedUserId = userId(user);
  if (!normalizedUserId) throw new Error("User id is required.");
  const conversation = await getAiConversationForUser({ user, conversationId });
  if (!conversation) throw new Error("Conversation not found.");
  if (!["owner","read_write"].includes(conversation.access)) throw Object.assign(new Error("This chat is read-only."),{code:"FORBIDDEN"});
  const sql = getSqlClient();
  const id = randomUUID();
  const rows = await sql`
    INSERT INTO ai_messages (
      id,
      conversation_id,
      user_id,
      role,
      content,
      status,
      model_id,
      openrouter_response_id,
      usage_json,
      trace_json,
      sources_json,
      attachments_json,
      blocks_json,
      parent_message_id,
      revision_index
    )
    VALUES (
      ${id},
      ${conversation.id},
      ${normalizedUserId},
      ${role},
      ${String(content || "")},
      ${status},
      ${modelId},
      ${openRouterResponseId},
      ${usage ? JSON.stringify(usage) : null},
      ${JSON.stringify(trace || [])},
      ${JSON.stringify(sources || [])},
      ${JSON.stringify(attachments || [])},
      ${JSON.stringify(blocks || [])},
      ${parentMessageId},
      ${Number(revisionIndex) || 0}
    )
    RETURNING *
  `;
  await sql`
    UPDATE ai_conversations
    SET
      title = CASE
        WHEN title = 'New chat' AND ${role} = 'user' THEN ${String(content || "New chat").replace(/\s+/g, " ").slice(0, 72)}
        ELSE title
      END,
      updated_at = NOW(),
      last_message_at = NOW()
    WHERE id = ${conversation.id}
  `;
  await updateConversationSummary({ conversationId: conversation.id });
  await recordAiAuditEvent({
    user,
    conversationId: conversation.id,
    messageId: id,
    eventType: role === "assistant" ? "model_call_completed" : "user_message_submitted",
    afterPayload: {role,content:String(content||""),status},
    modelId,
    openRouterResponseId,
    tokenUsage: usage,
    costReported: Number(usage?.cost || 0) || 0,
  });
  if (role === "assistant" && /^\d+$/.test(normalizedUserId)) {
    await createStaffAccountChangeLog({
      targetUserId: normalizedUserId,
      eventType: "ai_response_ready",
      summary: String(content || "Your USATII AI response is ready.").replace(/\s+/g, " ").slice(0, 180),
      fieldDiff: { conversationId: conversation.id, messageId: id },
    });
  }
  return mapAiMessage(rows[0]);
}

export async function bindAiTurnArtifactsToMessage({user,conversationId,messageId,proposalIds=[],toolCallIds=[]}={}) {
  const normalizedUserId=userId(user),normalizedConversationId=String(conversationId||"").trim(),normalizedMessageId=String(messageId||"").trim();
  if(!normalizedUserId||!normalizedConversationId||!normalizedMessageId)return {proposalCount:0,toolCallCount:0};
  await ensureAiSchema();
  const sql=getSqlClient(),proposals=[...new Set((proposalIds||[]).map(String).filter(Boolean))],toolCalls=[...new Set((toolCallIds||[]).map(String).filter(Boolean))];
  const proposalRows=proposals.length?await sql`
    UPDATE ai_action_proposals
    SET message_id=${normalizedMessageId}
    WHERE conversation_id=${normalizedConversationId}
      AND user_id=${normalizedUserId}
      AND id=ANY(${proposals})
      AND message_id IS NULL
    RETURNING id
  `:[];
  const toolRows=toolCalls.length?await sql`
    UPDATE ai_tool_calls
    SET message_id=${normalizedMessageId}
    WHERE conversation_id=${normalizedConversationId}
      AND user_id=${normalizedUserId}
      AND id=ANY(${toolCalls})
      AND message_id IS NULL
    RETURNING id
  `:[];
  return {proposalCount:proposalRows.length,toolCallCount:toolRows.length};
}

async function updateConversationSummary({ conversationId } = {}) {
  const normalizedConversationId = String(conversationId || "").trim();
  if (!normalizedConversationId) return;
  const sql = getSqlClient();
  const earliest = await sql`
    SELECT role, content
    FROM ai_messages
    WHERE conversation_id = ${normalizedConversationId}
      AND role IN ('user', 'assistant')
    ORDER BY created_at ASC, id ASC
    LIMIT 6
  `;
  const latest = await sql`
    SELECT role, content
    FROM ai_messages
    WHERE conversation_id = ${normalizedConversationId}
      AND role IN ('user', 'assistant')
    ORDER BY created_at DESC, id DESC
    LIMIT 14
  `;
  const rows = [...earliest, ...latest.reverse()].filter((row, index, items) => items.findIndex((candidate) => candidate.role === row.role && candidate.content === row.content) === index);
  const summary = rows
    .map((row) => `${row.role}: ${String(row.content || "").replace(/\s+/g, " ").slice(0, 240)}`)
    .join("\n")
    .slice(0, 6000);
  await sql`
    UPDATE ai_conversations
    SET summary = ${summary}, updated_at = NOW()
    WHERE id = ${normalizedConversationId}
  `;
}

export async function recordAiToolCall({
  user,
  conversationId,
  messageId = null,
  toolName,
  args = {},
  result = null,
  riskLevel = "READ_ONLY",
  status = "complete",
  errorMessage = null,
} = {}) {
  const normalizedUserId = userId(user);
  if (!normalizedUserId) return null;
  await ensureAiSchema();
  const sql = getSqlClient();
  const id = randomUUID();
  const rows = await sql`
    INSERT INTO ai_tool_calls (
      id,
      conversation_id,
      message_id,
      user_id,
      tool_name,
      arguments_json,
      result_json,
      risk_level,
      status,
      error_message,
      finished_at
    )
    VALUES (
      ${id},
      ${conversationId},
      ${messageId},
      ${normalizedUserId},
      ${toolName},
      ${JSON.stringify(args || {})},
      ${result ? JSON.stringify(result) : null},
      ${riskLevel},
      ${status},
      ${errorMessage},
      NOW()
    )
    RETURNING *
  `;
  await recordAiAuditEvent({
    user,
    conversationId,
    messageId,
    eventType: status === "failed" ? "tool_call_failed" : "tool_call_executed",
    toolName,
    toolArgs: args,
    riskLevel,
    afterPayload: result,
  });
  return rows[0] || null;
}

export async function createAiActionProposal({
  user,
  conversationId,
  messageId = null,
  actionType,
  entityType,
  entityId = null,
  proposedPayload = {},
  beforePayload = null,
  diff = null,
  riskLevel = "MEDIUM_WRITE",
  confirmationRequired = true,
} = {}) {
  const normalizedUserId = userId(user);
  if (!normalizedUserId) throw new Error("User id is required.");
  await ensureAiSchema();
  const sql = getSqlClient();
  const conversation = await getAiConversationForUser({ user, conversationId }).catch(() => null);
  const pipelineRequestId = String(conversation?.state?.salesPipeline?.requestId || "").trim();
  const effectivePayload =
    pipelineRequestId && proposedPayload && typeof proposedPayload === "object" && !Array.isArray(proposedPayload)
      ? {
          ...proposedPayload,
          _salesPipeline: {
            requestId: pipelineRequestId,
            planHash: String(conversation.state.salesPipeline.planHash || ""),
          },
        }
      : proposedPayload || {};
  const serializedPayload = JSON.stringify(effectivePayload);
  const findExisting = () => sql`
    SELECT *
    FROM ai_action_proposals
    WHERE conversation_id = ${conversationId}
      AND user_id = ${normalizedUserId}
      AND action_type = ${actionType}
      AND entity_type = ${entityType}
      AND entity_id IS NOT DISTINCT FROM ${entityId}
      AND (proposed_payload_json - '_execution') = ${serializedPayload}::jsonb
      AND (status IN ('pending','executed') OR (codex_review_key IS NOT NULL AND status = 'approved'))
      AND branch_pruned_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1
  `;
  const existingRows = await findExisting();
  if (existingRows[0]) return mapActionProposal(existingRows[0]);
  const id = randomUUID();
  const rows = await sql`
    INSERT INTO ai_action_proposals (
      id,
      conversation_id,
      message_id,
      user_id,
      action_type,
      entity_type,
      entity_id,
      proposed_payload_json,
      before_payload_json,
      diff_json,
      risk_level,
      confirmation_required,
      codex_review_key
    )
    VALUES (
      ${id},
      ${conversationId},
      ${messageId},
      ${normalizedUserId},
      ${actionType},
      ${entityType},
      ${entityId},
      ${serializedPayload},
      ${beforePayload ? JSON.stringify(beforePayload) : null},
      ${diff ? JSON.stringify(diff) : null},
      ${riskLevel},
      ${Boolean(confirmationRequired)},
      CASE WHEN EXISTS (SELECT 1 FROM ai_conversations WHERE id = ${conversationId} AND codex_review)
        THEN encode(sha256(convert_to(jsonb_build_array(${actionType}::text, ${entityType}::text,
          ${entityId}::text, ${serializedPayload}::jsonb)::text, 'UTF8')), 'hex')
      END
    )
    ON CONFLICT (conversation_id, codex_review_key)
      WHERE codex_review_key IS NOT NULL AND branch_pruned_at IS NULL
        AND status IN ('pending', 'approved', 'executed')
    DO NOTHING
    RETURNING *
  `;
  if (!rows[0]) {
    const [existing] = await findExisting();
    if (existing) return mapActionProposal(existing);
    throw new Error("The action proposal changed while it was being prepared. Retry the request.");
  }
  await recordAiAuditEvent({
    user,
    conversationId,
    messageId,
    eventType: actionType === "delete" ? "delete_proposed" : "action_proposal_created",
    entityType,
    entityId,
    actionType,
    riskLevel,
    beforePayload,
    afterPayload: effectivePayload,
  });
  return mapActionProposal(rows[0]);
}

export async function listAiActionProposals({ user, conversationId, limit = 50 } = {}) {
  const conversation = await getAiConversationForUser({ user, conversationId });
  if (!conversation) return [];
  const sql = getSqlClient();
  const normalizedLimit = Math.max(1, Math.min(100, Number(limit) || 50));
  const rows = await sql`
    SELECT *
    FROM ai_action_proposals
    WHERE conversation_id = ${conversation.id}
      AND branch_pruned_at IS NULL
    ORDER BY created_at DESC
    LIMIT ${normalizedLimit}
  `;
  return rows.map(mapActionProposal);
}

export async function getAiActionProposalForUser({ user, proposalId } = {}) {
  const normalizedUserId = userId(user);
  const normalizedProposalId = String(proposalId || "").trim();
  if (!normalizedUserId || !normalizedProposalId) return null;
  await ensureAiSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT p.*
    FROM ai_action_proposals p
    INNER JOIN ai_conversations c ON c.id = p.conversation_id
    WHERE p.id = ${normalizedProposalId}
      AND c.user_id = ${normalizedUserId}
      AND c.archived_at IS NULL
      AND p.branch_pruned_at IS NULL
    LIMIT 1
  `;
  return mapActionProposal(rows[0]);
}

export async function decideAiActionProposal({ user, proposalId, decision, note = "" } = {}) {
  const proposal = await getAiActionProposalForUser({ user, proposalId });
  if (!proposal) return null;
  const normalizedDecision = String(decision || "").trim().toLowerCase();
  if (!["approved", "rejected"].includes(normalizedDecision)) {
    throw new Error("Unsupported action proposal decision.");
  }
  if (proposal.status !== "pending") {
    const error = new Error("Action proposal has already been reviewed.");
    error.code = "AI_PROPOSAL_ALREADY_REVIEWED";
    throw error;
  }
  const normalizedUserId = userId(user);
  const sql = getSqlClient();
  const auditEvent = await recordAiAuditEvent({
    user,
    conversationId: proposal.conversationId,
    messageId: proposal.messageId,
    eventType: normalizedDecision === "approved" ? "action_proposal_approved" : "action_proposal_rejected",
    entityType: proposal.entityType,
    entityId: proposal.entityId,
    actionType: proposal.actionType,
    riskLevel: proposal.riskLevel,
    beforePayload: proposal.beforePayload,
    afterPayload: {
      proposedPayload: proposal.proposedPayload,
      decision: normalizedDecision,
      note: String(note || "").slice(0, 2000),
      executed: false,
    },
  });
  const rows = await sql`
    UPDATE ai_action_proposals
    SET status = ${normalizedDecision},
        confirmed_by_user_id = CASE WHEN ${normalizedDecision} = 'approved' THEN ${normalizedUserId} ELSE confirmed_by_user_id END,
        confirmed_at = CASE WHEN ${normalizedDecision} = 'approved' THEN NOW() ELSE confirmed_at END,
        audit_event_id = ${auditEvent?.id || null}
    WHERE id = ${proposal.id}
      AND user_id = ${normalizedUserId}
      AND status = 'pending'
    RETURNING *
  `;
  return mapActionProposal(rows[0]);
}

export async function markAiActionProposalExecuted({
  user,
  proposalId,
  beforePayload = null,
  afterPayload = null,
} = {}) {
  const proposal = await getAiActionProposalForUser({ user, proposalId });
  if (!proposal) return null;
  if (proposal.status !== "approved") {
    const error = new Error("Action proposal must be approved before execution.");
    error.code = "AI_PROPOSAL_NOT_APPROVED";
    throw error;
  }
  const auditEvent = await recordAiAuditEvent({
    user,
    conversationId: proposal.conversationId,
    messageId: proposal.messageId,
    eventType: proposal.actionType === "delete" ? "delete_executed" : "action_executed",
    entityType: proposal.entityType,
    entityId: proposal.entityId,
    actionType: proposal.actionType,
    riskLevel: proposal.riskLevel,
    beforePayload: beforePayload || proposal.beforePayload,
    afterPayload,
  });
  const sql = getSqlClient();
  const executedEntityId = afterPayload?.customerId || afterPayload?.customer?.id || afterPayload?.entityId || null;
  const rows = await sql`
    UPDATE ai_action_proposals
    SET status = 'executed',
        executed_at = NOW(),
        entity_id = COALESCE(entity_id, ${executedEntityId ? String(executedEntityId) : null}),
        proposed_payload_json = COALESCE(proposed_payload_json, '{}'::jsonb)
          || jsonb_build_object('_execution', ${JSON.stringify(afterPayload || {})}::jsonb),
        audit_event_id = ${auditEvent?.id || null}
    WHERE id = ${proposal.id}
      AND user_id = ${userId(user)}
      AND status = 'approved'
    RETURNING *
  `;
  return mapActionProposal(rows[0]);
}

export async function markAiActionProposalFailed({user,proposalId,code,message,executionUncertain=false}={}){
  const proposal=await getAiActionProposalForUser({user,proposalId});
  if(!proposal||proposal.status!=="approved")return null;
  const sql=getSqlClient();
  const failure={code:String(code||"AI_ACTION_NOT_EXECUTED").slice(0,120),message:String(message||"The approved action could not be executed.").slice(0,2000),notExecuted:!executionUncertain,executionUncertain:Boolean(executionUncertain)};
  const rows=await sql`UPDATE ai_action_proposals SET status='failed',
    proposed_payload_json=proposed_payload_json||jsonb_build_object('_execution',${JSON.stringify(failure)}::jsonb)
    WHERE id=${proposalId} AND user_id=${userId(user)} AND status='approved' RETURNING *`;
  if(rows[0])await recordAiAuditEvent({user,conversationId:proposal.conversationId,messageId:proposal.messageId,eventType:"action_execution_failed",entityType:proposal.entityType,entityId:proposal.entityId,actionType:proposal.actionType,riskLevel:proposal.riskLevel,beforePayload:proposal.beforePayload,afterPayload:failure});
  return mapActionProposal(rows[0]);
}

export async function recordAiAuditEvent({
  user,
  conversationId = null,
  messageId = null,
  eventType,
  entityType = null,
  entityId = null,
  actionType = null,
  riskLevel = null,
  beforePayload = null,
  afterPayload = null,
  toolName = null,
  toolArgs = null,
  modelId = null,
  openRouterResponseId = null,
  tokenUsage = null,
  costReported = null,
  permissionSnapshot = null,
  request = null,
} = {}) {
  const normalizedUserId = userId(user);
  const normalizedEventType = String(eventType || "").trim();
  if (!normalizedUserId || !normalizedEventType) return null;
  await ensureAiSchema();
  const sql = getSqlClient();
  const id = randomUUID();
  const ipAddress = request?.headers?.get?.("x-forwarded-for") || request?.headers?.get?.("x-real-ip") || null;
  const userAgent = request?.headers?.get?.("user-agent") || null;
  await sql`
    INSERT INTO ai_audit_events (
      id,
      user_id,
      conversation_id,
      message_id,
      event_type,
      entity_type,
      entity_id,
      action_type,
      risk_level,
      before_payload_json,
      after_payload_json,
      tool_name,
      tool_args_json,
      model_id,
      openrouter_response_id,
      token_usage_json,
      cost_reported,
      permission_snapshot_json,
      ip_address,
      user_agent
    )
    VALUES (
      ${id},
      ${normalizedUserId},
      ${conversationId},
      ${messageId},
      ${normalizedEventType},
      ${entityType},
      ${entityId},
      ${actionType},
      ${riskLevel},
      ${beforePayload ? JSON.stringify(beforePayload) : null},
      ${afterPayload ? JSON.stringify(afterPayload) : null},
      ${toolName},
      ${toolArgs ? JSON.stringify(toolArgs) : null},
      ${modelId},
      ${openRouterResponseId},
      ${tokenUsage ? JSON.stringify(tokenUsage) : null},
      ${costReported},
      ${permissionSnapshot ? JSON.stringify(permissionSnapshot) : null},
      ${ipAddress},
      ${userAgent}
    )
  `;
  return { id };
}

export async function listAiConversationShares({user,conversationId}={}){
  const conversation=await getAiConversationForUser({user,conversationId});
  if(!conversation||!conversation.isOwner)return null;
  const sql=getSqlClient();
  const rows=await sql`SELECT * FROM ai_conversation_shares WHERE conversation_id=${conversation.id} AND status='active' ORDER BY created_at ASC`;
  return rows.map(mapConversationShare);
}

export async function upsertAiConversationShare({user,conversationId,email,permission="read"}={}){
  const conversation=await getAiConversationForUser({user,conversationId});
  if(conversation?.state?.pmDigest)throw Object.assign(new Error("PM digests are private to their authorized recipient."),{code:"FORBIDDEN",status:403});
  if(!conversation||!conversation.isOwner)return null;
  const normalizedEmail=String(email||"").trim().toLowerCase();
  const normalizedPermission=["read","read_write"].includes(permission)?permission:"";
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail))throw Object.assign(new Error("Enter a valid email address."),{code:"VALIDATION"});
  if(!normalizedPermission)throw Object.assign(new Error("Choose a valid permission."),{code:"VALIDATION"});
  if(normalizedEmail===String(user?.email||"").trim().toLowerCase())throw Object.assign(new Error("You already own this chat."),{code:"VALIDATION"});
  const sql=getSqlClient(),id=randomUUID(),token=randomUUID();
  const beforeRows=await sql`SELECT * FROM ai_conversation_shares WHERE conversation_id=${conversation.id} AND invitee_email=${normalizedEmail} LIMIT 1`;
  const rows=await sql`
    INSERT INTO ai_conversation_shares(id,conversation_id,invited_by_user_id,invitee_email,permission,status,invite_token)
    VALUES(${id},${conversation.id},${userId(user)},${normalizedEmail},${normalizedPermission},'active',${token})
    ON CONFLICT(conversation_id,invitee_email) DO UPDATE SET permission=EXCLUDED.permission,status='active',invited_by_user_id=EXCLUDED.invited_by_user_id,invite_token=EXCLUDED.invite_token,email_delivery_id=NULL,email_delivery_error=NULL,updated_at=NOW()
    RETURNING *
  `;
  const share=mapConversationShare(rows[0]),before=mapConversationShare(beforeRows[0]);
  await recordAiAuditEvent({user,conversationId:conversation.id,eventType:before?"conversation_share_updated":"conversation_shared",entityType:"conversation_share",entityId:share.id,beforePayload:before?{email:before.email,permission:before.permission,status:before.status}:null,afterPayload:{email:share.email,permission:share.permission,status:share.status}});
  return share;
}

export async function updateAiConversationShareDelivery({shareId,deliveryId=null,error=null}={}){
  await ensureAiSchema();const sql=getSqlClient();
  const rows=await sql`UPDATE ai_conversation_shares SET email_delivery_id=${deliveryId},email_delivery_error=${error},updated_at=NOW() WHERE id=${String(shareId||"")} RETURNING *`;
  return mapConversationShare(rows[0]);
}

export async function revokeAiConversationShare({user,conversationId,shareId}={}){
  const conversation=await getAiConversationForUser({user,conversationId});
  if(!conversation||!conversation.isOwner)return null;
  const sql=getSqlClient();
  const rows=await sql`UPDATE ai_conversation_shares SET status='revoked',updated_at=NOW() WHERE id=${String(shareId||"")} AND conversation_id=${conversation.id} AND status='active' RETURNING *`;
  const share=mapConversationShare(rows[0]);
  if(share)await recordAiAuditEvent({user,conversationId:conversation.id,eventType:"conversation_share_revoked",entityType:"conversation_share",entityId:share.id,beforePayload:{email:share.email,permission:share.permission,status:"active"},afterPayload:{email:share.email,permission:share.permission,status:"revoked"}});
  return share;
}

export async function listAiConversationAuditEvents({user,conversationId,limit=100}={}){
  const conversation=await getAiConversationForUser({user,conversationId});
  if(!conversation||!["owner","read","read_write"].includes(conversation.access))return null;
  const sql=getSqlClient(),normalizedLimit=Math.max(1,Math.min(300,Number(limit)||100));
  const rows=await sql`SELECT id,user_id,event_type,entity_type,entity_id,before_payload_json,after_payload_json,created_at FROM ai_audit_events WHERE conversation_id=${conversation.id} ORDER BY created_at DESC LIMIT ${normalizedLimit}`;
  return rows.map((row)=>({id:String(row.id),actorUserId:String(row.user_id),eventType:row.event_type,entityType:row.entity_type||null,entityId:row.entity_id||null,before:row.before_payload_json||null,after:row.after_payload_json||null,createdAt:row.created_at}));
}

export async function createAiFeedback({ user, messageId, conversationId, feedbackType, feedbackText = "" } = {}) {
  const normalizedUserId = userId(user);
  if (!normalizedUserId) throw new Error("User id is required.");
  await ensureAiSchema();
  const sql = getSqlClient();
  const id = randomUUID();
  await sql`
    INSERT INTO ai_message_feedback (
      id,
      message_id,
      conversation_id,
      user_id,
      feedback_type,
      feedback_text,
      has_workflow_effect
    )
    VALUES (${id}, ${messageId}, ${conversationId}, ${normalizedUserId}, ${feedbackType}, ${feedbackText || null}, FALSE)
  `;
  await recordAiAuditEvent({
    user,
    conversationId,
    messageId,
    eventType: feedbackType === "regenerate_feedback" ? "response_regenerated" : "response_feedback_submitted",
    afterPayload: {
      feedbackType,
      feedbackText: String(feedbackText || "").slice(0, 2000) || null,
      hasWorkflowEffect: false,
    },
  });
  return { id };
}

export async function getAiMessageForUser({ user, messageId } = {}) {
  const normalizedUserId = userId(user);
  const normalizedMessageId = String(messageId || "").trim();
  if (!normalizedUserId || !normalizedMessageId) return null;
  await ensureAiSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT m.*
    FROM ai_messages m
    INNER JOIN ai_conversations c ON c.id = m.conversation_id
    WHERE m.id = ${normalizedMessageId}
      AND c.user_id = ${normalizedUserId}
      AND c.archived_at IS NULL
    LIMIT 1
  `;
  return mapAiMessage(rows[0]);
}

export async function getAiMessageInConversationForUser({ user, conversationId, messageId } = {}) {
  const conversation = await getAiConversationForUser({ user, conversationId });
  if (!conversation) return null;
  const id = String(messageId || "").trim();
  if (!id) return null;
  await ensureAiSchema();
  const rows = await getSqlClient()`SELECT * FROM ai_messages WHERE id=${id} AND conversation_id=${String(conversationId)} LIMIT 1`;
  return mapAiMessage(rows[0]);
}

export async function createAiExport({ user, conversationId, messageId = null, exportType, payload = {} } = {}) {
  const normalizedUserId = userId(user);
  if (!normalizedUserId) throw new Error("User id is required.");
  await ensureAiSchema();
  const sql = getSqlClient();
  const id = randomUUID();
  await sql`
    INSERT INTO ai_exports (id, conversation_id, message_id, user_id, export_type, export_payload_json)
    VALUES (${id}, ${conversationId}, ${messageId}, ${normalizedUserId}, ${exportType}, ${JSON.stringify(payload)})
  `;
  await recordAiAuditEvent({
    user,
    conversationId,
    messageId,
    eventType: messageId ? "response_exported" : "chat_exported",
    actionType: "export",
    afterPayload: {
      exportId: id,
      exportType,
    },
  });
  return { id };
}

export async function createAiSalesPhoto({user,conversationId,storageKey,mimeType,sizeBytes=0}={}){
  const normalizedUserId=userId(user);if(!normalizedUserId)throw new Error("User id is required.");
  const conversation=await getAiConversationForUser({user,conversationId});if(!conversation)throw new Error("Conversation not found.");if(!["owner","read_write"].includes(conversation.access))throw Object.assign(new Error("This chat is read-only."),{code:"FORBIDDEN"});
  await ensureAiSchema();const sql=getSqlClient(),id=randomUUID();
  const rows=await sql`INSERT INTO ai_sales_photos(id,conversation_id,user_id,storage_key,mime_type,size_bytes) VALUES(${id},${conversation.id},${normalizedUserId},${storageKey},${mimeType},${Math.max(0,Number(sizeBytes)||0)}) RETURNING *`;
  const row=rows[0];return {id:String(row.id),conversationId:String(row.conversation_id),storageKey:row.storage_key,mimeType:row.mime_type,sizeBytes:Number(row.size_bytes||0),createdAt:row.created_at,url:`/api/ai/sales-expert/photo/${encodeURIComponent(row.id)}`};
}

export async function getAiSalesPhotoForUser({user,photoId}={}){
  const normalizedUserId=userId(user),id=String(photoId||"").trim();if(!normalizedUserId||!id)return null;
  await ensureAiSchema();const sql=getSqlClient();const rows=await sql`SELECT * FROM ai_sales_photos WHERE id=${id} LIMIT 1`;
  const row=rows[0];if(!row)return null;const conversation=await getAiConversationForUser({user,conversationId:row.conversation_id});if(!conversation||!["owner","read","read_write"].includes(conversation.access))return null;return {id:String(row.id),conversationId:String(row.conversation_id),storageKey:row.storage_key,mimeType:row.mime_type,sizeBytes:Number(row.size_bytes||0),createdAt:row.created_at};
}

export async function removeAiSalesPhotosForUser({user,conversationId,photoIds=[]}={}){
  const normalizedUserId=userId(user),ids=[...new Set(photoIds.map(String))].filter(Boolean);
  if(!normalizedUserId||!ids.length)return [];
  const conversation=await getAiConversationForUser({user,conversationId});
  if(!conversation||!["owner","read_write"].includes(conversation.access))return [];
  await ensureAiSchema();
  const rows=await getSqlClient()`DELETE FROM ai_sales_photos WHERE conversation_id=${conversationId}
    AND user_id=${normalizedUserId} AND id=ANY(${ids}::text[]) RETURNING id,storage_key`;
  return rows.map((row)=>({id:String(row.id),storageKey:row.storage_key}));
}

export async function listAiSalesPhotosForConversation({user,conversationId}={}){
  const normalizedUserId=userId(user),id=String(conversationId||"").trim();if(!normalizedUserId||!id)return [];
  const conversation=await getAiConversationForUser({user,conversationId:id});if(!conversation||!["owner","read","read_write"].includes(conversation.access))return [];
  await ensureAiSchema();const rows=await getSqlClient()`SELECT * FROM ai_sales_photos WHERE conversation_id=${conversation.id} ORDER BY created_at ASC,id ASC`;
  return rows.map((row)=>({id:String(row.id),conversationId:String(row.conversation_id),storageKey:row.storage_key,mimeType:row.mime_type,sizeBytes:Number(row.size_bytes||0),createdAt:row.created_at,url:`/api/ai/sales-expert/photo/${encodeURIComponent(row.id)}`}));
}

export function __resetAiStoreForTests() {
  schemaReady = false;
  schemaReadyPromise = null;
  sqlClient = null;
}
