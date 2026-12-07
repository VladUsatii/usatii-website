import { portalDatabaseUrl } from '@/lib/portal/database';
import "server-only";
import { withRealtimeSql } from "@/lib/realtime/server";
import { neon } from "@/lib/database";
import {
  determineConversationAction,
  evaluateRateLimitWindow,
  normalizeChatMessage,
} from "@/lib/live-chat-shared";
import { timedSqlClient } from "@/lib/mobile/timing";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";
import { createStaffAccountChangeLog } from "@/lib/staff-account-security";
import { listActiveStaffUsers } from "@/lib/staff-users";

const CONVERSATION_STATUS_SET = new Set(["open", "closed"]);
const SENDER_ROLE_SET = new Set(["visitor", "staff"]);
// Bump whenever this function's DDL changes.
const LIVE_CHAT_SCHEMA_VERSION = 2;

let sqlClient = null;
let liveChatSchemaReady = false;
let liveChatSchemaReadyPromise = null;

function getSqlClient() {
  if (sqlClient) return sqlClient;

  const databaseUrl = portalDatabaseUrl();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
  }

  sqlClient = withRealtimeSql(timedSqlClient(neon(databaseUrl)));
  return sqlClient;
}

function isBigIntId(value) {
  return /^\d+$/.test(String(value || "").trim());
}

function toNumeric(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function liveChatVisitorNotificationSummary(conversation, message) {
  const visitorName = String(conversation?.visitorName || "").trim() || "Website visitor";
  const preview = normalizeChatMessage(message).slice(0, 120);
  return preview ? `${visitorName}: ${preview}` : `${visitorName} sent a new chat message.`;
}

async function staffUserIdsForLiveChatNotification(conversation) {
  const assignedStaffUserId = String(conversation?.assignedStaffUserId || "").trim();
  if (assignedStaffUserId && isBigIntId(assignedStaffUserId)) return [assignedStaffUserId];

  const staff = await listActiveStaffUsers();
  return staff
    .map((user) => String(user?.id || "").trim())
    .filter((id, index, list) => id && isBigIntId(id) && list.indexOf(id) === index);
}

export async function notifyStaffOfVisitorMessage({ conversation, message }) {
  const targetUserIds = await staffUserIdsForLiveChatNotification(conversation);
  if (targetUserIds.length === 0) return [];

  const summary = liveChatVisitorNotificationSummary(conversation, message?.message || "");
  const fieldDiff = {
    source: "live_chat",
    conversationId: String(conversation?.id || ""),
    messageId: String(message?.id || ""),
    visitorName: String(conversation?.visitorName || ""),
    assignedStaffUserId: conversation?.assignedStaffUserId ? String(conversation.assignedStaffUserId) : null,
  };

  const results = await Promise.allSettled(
    targetUserIds.map((targetUserId) => createStaffAccountChangeLog({
      targetUserId,
      eventType: "live_chat_message",
      summary,
      fieldDiff,
    })),
  );

  return results.filter((result) => result.status === "fulfilled" && result.value).map((result) => result.value);
}

function mapConversation(row) {
  if (!row) return null;

  return {
    id: String(row.id),
    visitorId: String(row.visitor_id || ""),
    sessionId: row.session_id ? String(row.session_id) : null,
    visitorName: row.visitor_name,
    visitorPhone: row.visitor_phone,
    assignedStaffUserId: row.assigned_staff_user_id ? String(row.assigned_staff_user_id) : null,
    source: row.source || "direct",
    pagePathFirstSeen: row.page_path_first_seen || "/",
    status: String(row.status || "open").toLowerCase(),
    unreadForStaff: Boolean(row.unread_for_staff),
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview || "",
    closedAt: row.closed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessage(row) {
  if (!row) return null;

  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    senderRole: String(row.sender_role || "visitor").toLowerCase(),
    senderStaffUserId: row.sender_staff_user_id ? String(row.sender_staff_user_id) : null,
    message: row.message,
    createdAt: row.created_at,
  };
}

async function touchConversationAfterMessage({ conversationId, message, unreadForStaff }) {
  const preview = normalizeChatMessage(message, 180);
  const sql = getSqlClient();

  const rows = await sql`
    UPDATE live_chat_conversations
    SET
      unread_for_staff = ${Boolean(unreadForStaff)},
      last_message_at = NOW(),
      last_message_preview = ${preview},
      updated_at = NOW()
    WHERE id = ${conversationId}
    RETURNING
      id,
      visitor_id,
      session_id,
      visitor_name,
      visitor_phone,
      assigned_staff_user_id,
      source,
      page_path_first_seen,
      status,
      unread_for_staff,
      last_message_at,
      last_message_preview,
      closed_at,
      created_at,
      updated_at
  `;

  return mapConversation(rows[0]);
}

export function doesConversationBelongToVisitor(conversation, visitorId) {
  return String(conversation?.visitorId || "") === String(visitorId || "");
}

export async function ensureLiveChatSchema() {
  if (liveChatSchemaReady) return;
  if (liveChatSchemaReadyPromise) {
    await liveChatSchemaReadyPromise;
    return;
  }

  liveChatSchemaReadyPromise = (async () => {
    const sql = getSqlClient();
    if (await isRuntimeSchemaCurrent(sql, "live-chat", LIVE_CHAT_SCHEMA_VERSION)) {
      liveChatSchemaReady = true;
      return;
    }

  await sql`
    CREATE TABLE IF NOT EXISTS live_chat_conversations (
      id BIGSERIAL PRIMARY KEY,
      visitor_id TEXT NOT NULL,
      session_id TEXT NULL,
      visitor_name TEXT NOT NULL,
      visitor_phone TEXT NOT NULL,
      assigned_staff_user_id BIGINT NULL,
      source TEXT NULL,
      page_path_first_seen TEXT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      unread_for_staff BOOLEAN NOT NULL DEFAULT TRUE,
      last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_message_preview TEXT NULL,
      starter_message_seeded BOOLEAN NOT NULL DEFAULT FALSE,
      closed_at TIMESTAMPTZ NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK (status IN ('open', 'closed'))
    )
  `;

  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS visitor_id TEXT`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS session_id TEXT`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS visitor_name TEXT`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS visitor_phone TEXT`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS assigned_staff_user_id BIGINT`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS source TEXT`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS page_path_first_seen TEXT`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS status TEXT`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS unread_for_staff BOOLEAN`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS last_message_preview TEXT`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS starter_message_seeded BOOLEAN`;
  await sql`ALTER TABLE live_chat_conversations ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ`;
  await sql`ALTER TABLE live_chat_conversations ALTER COLUMN status SET DEFAULT 'open'`;
  await sql`ALTER TABLE live_chat_conversations ALTER COLUMN unread_for_staff SET DEFAULT TRUE`;
  await sql`ALTER TABLE live_chat_conversations ALTER COLUMN last_message_at SET DEFAULT NOW()`;
  await sql`ALTER TABLE live_chat_conversations ALTER COLUMN starter_message_seeded SET DEFAULT FALSE`;
  await sql`UPDATE live_chat_conversations SET status = 'open' WHERE status IS NULL`;
  await sql`UPDATE live_chat_conversations SET unread_for_staff = TRUE WHERE unread_for_staff IS NULL`;
  await sql`UPDATE live_chat_conversations SET last_message_at = COALESCE(last_message_at, updated_at, created_at, NOW())`;
  await sql`UPDATE live_chat_conversations SET starter_message_seeded = FALSE WHERE starter_message_seeded IS NULL`;

  await sql`
    CREATE INDEX IF NOT EXISTS live_chat_conversations_status_last_message_idx
    ON live_chat_conversations (status, last_message_at DESC)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS live_chat_conversations_visitor_status_idx
    ON live_chat_conversations (visitor_id, status)
  `;

  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS live_chat_open_conversation_per_visitor_idx
    ON live_chat_conversations (visitor_id)
    WHERE status = 'open'
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS live_chat_messages (
      id BIGSERIAL PRIMARY KEY,
      conversation_id BIGINT NOT NULL REFERENCES live_chat_conversations(id) ON DELETE CASCADE,
      sender_role TEXT NOT NULL,
      sender_staff_user_id BIGINT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK (sender_role IN ('visitor', 'staff'))
    )
  `;

  await sql`ALTER TABLE live_chat_messages ADD COLUMN IF NOT EXISTS sender_role TEXT`;
  await sql`ALTER TABLE live_chat_messages ADD COLUMN IF NOT EXISTS sender_staff_user_id BIGINT`;
  await sql`ALTER TABLE live_chat_messages ADD COLUMN IF NOT EXISTS message TEXT`;
  await sql`UPDATE live_chat_messages SET sender_role = 'visitor' WHERE sender_role IS NULL`;

  await sql`
    CREATE INDEX IF NOT EXISTS live_chat_messages_conversation_created_idx
    ON live_chat_messages (conversation_id, created_at ASC)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS live_chat_rate_limits (
      identity_key TEXT PRIMARY KEY,
      window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      request_count INTEGER NOT NULL DEFAULT 0,
      blocked_until TIMESTAMPTZ NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS live_chat_staff_typing (
      conversation_id BIGINT NOT NULL REFERENCES live_chat_conversations(id) ON DELETE CASCADE,
      staff_user_id BIGINT NOT NULL,
      staff_name TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (conversation_id, staff_user_id)
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS live_chat_staff_typing_expiry_idx
    ON live_chat_staff_typing (expires_at)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS live_chat_rate_limits_blocked_until_idx
    ON live_chat_rate_limits (blocked_until)
  `;

    await markRuntimeSchemaCurrent(sql, "live-chat", LIVE_CHAT_SCHEMA_VERSION);
    liveChatSchemaReady = true;
  })().catch((error) => {
    liveChatSchemaReadyPromise = null;
    throw error;
  });

  await liveChatSchemaReadyPromise;
}

export async function getOpenConversationForVisitor(visitorId) {
  const normalizedVisitorId = String(visitorId || "").trim();
  if (!normalizedVisitorId) return null;

  await ensureLiveChatSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      visitor_id,
      session_id,
      visitor_name,
      visitor_phone,
      assigned_staff_user_id,
      source,
      page_path_first_seen,
      status,
      unread_for_staff,
      last_message_at,
      last_message_preview,
      closed_at,
      created_at,
      updated_at
    FROM live_chat_conversations
    WHERE visitor_id = ${normalizedVisitorId}
      AND status = 'open'
    ORDER BY updated_at DESC
    LIMIT 1
  `;

  return mapConversation(rows[0]);
}

export async function getConversationById(conversationId) {
  const normalizedConversationId = String(conversationId || "").trim();
  if (!normalizedConversationId || !isBigIntId(normalizedConversationId)) return null;

  await ensureLiveChatSchema();
  const sql = getSqlClient();

  const rows = await sql`
    SELECT
      id,
      visitor_id,
      session_id,
      visitor_name,
      visitor_phone,
      assigned_staff_user_id,
      source,
      page_path_first_seen,
      status,
      unread_for_staff,
      last_message_at,
      last_message_preview,
      closed_at,
      created_at,
      updated_at
    FROM live_chat_conversations
    WHERE id = ${normalizedConversationId}
    LIMIT 1
  `;

  return mapConversation(rows[0]);
}

export async function listConversationMessages(conversationId, { limit = 120, afterId = null } = {}) {
  const normalizedConversationId = String(conversationId || "").trim();
  if (!normalizedConversationId || !isBigIntId(normalizedConversationId)) return [];

  await ensureLiveChatSchema();
  const sql = getSqlClient();

  const normalizedLimit = Math.min(300, Math.max(1, Number(limit) || 120));
  const normalizedAfterId = isBigIntId(String(afterId || "")) ? String(afterId) : null;
  const rows = await sql`
    SELECT
      id,
      conversation_id,
      sender_role,
      sender_staff_user_id,
      message,
      created_at
    FROM live_chat_messages
    WHERE conversation_id = ${normalizedConversationId}
      AND (${normalizedAfterId}::BIGINT IS NULL OR id > ${normalizedAfterId}::BIGINT)
    ORDER BY created_at ASC
    LIMIT ${normalizedLimit}
  `;

  return rows.map(mapMessage).filter(Boolean);
}

export async function createOrResumeConversation({
  visitorId,
  sessionId,
  visitorName,
  visitorPhone,
  source,
  pagePathFirstSeen,
}) {
  const normalizedVisitorId = String(visitorId || "").trim();
  const normalizedSessionId = String(sessionId || "").trim();
  const normalizedVisitorName = String(visitorName || "").trim();
  const normalizedVisitorPhone = String(visitorPhone || "").trim();
  const normalizedSource = String(source || "").trim() || "direct";
  const normalizedPagePath = String(pagePathFirstSeen || "").trim() || "/";

  if (!normalizedVisitorId || !normalizedVisitorName || !normalizedVisitorPhone) {
    throw new Error("Missing conversation fields.");
  }

  await ensureLiveChatSchema();
  const sql = getSqlClient();

  const existingOpenConversation = await getOpenConversationForVisitor(normalizedVisitorId);
  const action = determineConversationAction(existingOpenConversation);

  if (action === "resume" && existingOpenConversation) {
    const updatedRows = await sql`
      UPDATE live_chat_conversations
      SET
        session_id = CASE
          WHEN ${normalizedSessionId || null}::text IS NULL THEN session_id
          ELSE ${normalizedSessionId || null}
        END,
        visitor_name = ${normalizedVisitorName},
        visitor_phone = ${normalizedVisitorPhone},
        source = ${normalizedSource},
        updated_at = NOW()
      WHERE id = ${existingOpenConversation.id}
      RETURNING
        id,
        visitor_id,
        session_id,
        visitor_name,
        visitor_phone,
        assigned_staff_user_id,
        source,
        page_path_first_seen,
        status,
        unread_for_staff,
        last_message_at,
        last_message_preview,
        closed_at,
        created_at,
        updated_at
    `;

    return {
      action: "resume",
      conversation: mapConversation(updatedRows[0]),
    };
  }

  try {
    const insertedRows = await sql`
      INSERT INTO live_chat_conversations (
        visitor_id,
        session_id,
        visitor_name,
        visitor_phone,
        assigned_staff_user_id,
        source,
        page_path_first_seen,
        status,
        unread_for_staff,
        last_message_at,
        updated_at
      )
      VALUES (
        ${normalizedVisitorId},
        ${normalizedSessionId || null},
        ${normalizedVisitorName},
        ${normalizedVisitorPhone},
        NULL,
        ${normalizedSource},
        ${normalizedPagePath},
        'open',
        TRUE,
        NOW(),
        NOW()
      )
      RETURNING
        id,
        visitor_id,
        session_id,
        visitor_name,
        visitor_phone,
        assigned_staff_user_id,
        source,
        page_path_first_seen,
        status,
        unread_for_staff,
        last_message_at,
        last_message_preview,
        closed_at,
        created_at,
        updated_at
    `;

    return {
      action: "create",
      conversation: mapConversation(insertedRows[0]),
    };
  } catch (error) {
    const message = String(error?.message || "").toLowerCase();
    if (!message.includes("live_chat_open_conversation_per_visitor_idx")) {
      throw error;
    }

    const fallbackConversation = await getOpenConversationForVisitor(normalizedVisitorId);
    if (!fallbackConversation) throw error;

    return {
      action: "resume",
      conversation: fallbackConversation,
    };
  }
}

export async function seedConversationStarterMessage({ conversationId, message }) {
  const normalizedConversationId = String(conversationId || "").trim();
  const normalizedMessage = normalizeChatMessage(message, 600);

  if (!normalizedConversationId || !isBigIntId(normalizedConversationId) || !normalizedMessage) {
    return null;
  }

  await ensureLiveChatSchema();
  const sql = getSqlClient();

  const seededRows = await sql`
    UPDATE live_chat_conversations
    SET starter_message_seeded = TRUE,
        updated_at = NOW()
    WHERE id = ${normalizedConversationId}
      AND COALESCE(starter_message_seeded, FALSE) = FALSE
    RETURNING id
  `;

  if (!seededRows[0]) {
    return null;
  }

  const insertedRows = await sql`
    INSERT INTO live_chat_messages (
      conversation_id,
      sender_role,
      sender_staff_user_id,
      message
    )
    VALUES (
      ${normalizedConversationId},
      'staff',
      NULL,
      ${normalizedMessage}
    )
    RETURNING
      id,
      conversation_id,
      sender_role,
      sender_staff_user_id,
      message,
      created_at
  `;

  await touchConversationAfterMessage({
    conversationId: normalizedConversationId,
    message: normalizedMessage,
    unreadForStaff: false,
  });

  return mapMessage(insertedRows[0]);
}

async function appendMessage({ conversationId, senderRole, senderStaffUserId, message }) {
  const normalizedConversationId = String(conversationId || "").trim();
  const normalizedSenderRole = String(senderRole || "").trim().toLowerCase();
  const normalizedMessage = normalizeChatMessage(message);

  if (!normalizedConversationId || !isBigIntId(normalizedConversationId)) {
    throw new Error("Invalid conversation id.");
  }

  if (!SENDER_ROLE_SET.has(normalizedSenderRole)) {
    throw new Error("Invalid sender role.");
  }

  if (!normalizedMessage) {
    throw new Error("Message is required.");
  }

  await ensureLiveChatSchema();
  const sql = getSqlClient();

  const insertedRows = await sql`
    INSERT INTO live_chat_messages (
      conversation_id,
      sender_role,
      sender_staff_user_id,
      message
    )
    VALUES (
      ${normalizedConversationId},
      ${normalizedSenderRole},
      ${normalizedSenderRole === "staff" ? String(senderStaffUserId || "").trim() || null : null},
      ${normalizedMessage}
    )
    RETURNING
      id,
      conversation_id,
      sender_role,
      sender_staff_user_id,
      message,
      created_at
  `;

  const unreadForStaff = normalizedSenderRole === "visitor";
  const conversation = await touchConversationAfterMessage({
    conversationId: normalizedConversationId,
    message: normalizedMessage,
    unreadForStaff,
  });

  return {
    message: mapMessage(insertedRows[0]),
    conversation,
  };
}

export async function appendVisitorMessage({ conversationId, message }) {
  const result = await appendMessage({
    conversationId,
    senderRole: "visitor",
    senderStaffUserId: null,
    message,
  });
  await notifyStaffOfVisitorMessage({
    conversation: result.conversation,
    message: result.message,
  });
  return result;
}

export async function appendStaffMessage({ conversationId, staffUserId, message }) {
  return appendMessage({
    conversationId,
    senderRole: "staff",
    senderStaffUserId: staffUserId,
    message,
  });
}

export async function markConversationReadForStaff(conversationId) {
  const normalizedConversationId = String(conversationId || "").trim();
  if (!normalizedConversationId || !isBigIntId(normalizedConversationId)) {
    return null;
  }

  await ensureLiveChatSchema();
  const sql = getSqlClient();

  const rows = await sql`
    UPDATE live_chat_conversations
    SET unread_for_staff = FALSE,
        updated_at = NOW()
    WHERE id = ${normalizedConversationId}
    RETURNING
      id,
      visitor_id,
      session_id,
      visitor_name,
      visitor_phone,
      assigned_staff_user_id,
      source,
      page_path_first_seen,
      status,
      unread_for_staff,
      last_message_at,
      last_message_preview,
      closed_at,
      created_at,
      updated_at
  `;

  return mapConversation(rows[0]);
}

export async function listLiveChatConversations({ limit = 80 } = {}) {
  await ensureLiveChatSchema();
  const sql = getSqlClient();

  const normalizedLimit = Math.min(200, Math.max(1, Number(limit) || 80));

  const rows = await sql`
    SELECT
      id,
      visitor_id,
      session_id,
      visitor_name,
      visitor_phone,
      assigned_staff_user_id,
      source,
      page_path_first_seen,
      status,
      unread_for_staff,
      last_message_at,
      last_message_preview,
      closed_at,
      created_at,
      updated_at
    FROM live_chat_conversations
    ORDER BY unread_for_staff DESC, last_message_at DESC, updated_at DESC
    LIMIT ${normalizedLimit}
  `;

  return rows.map(mapConversation).filter(Boolean);
}

export async function listLiveChatConversationsPage({ status = "", cursor = "", limit = 80 } = {}) {
  await ensureLiveChatSchema();
  const sql = getSqlClient();
  const normalizedLimit = Math.min(200, Math.max(1, Number(limit) || 80));
  const normalizedStatus = ["open", "closed"].includes(String(status || "").trim().toLowerCase())
    ? String(status).trim().toLowerCase()
    : null;
  const cursorCandidate = String(cursor || "").trim();
  const normalizedCursor = isBigIntId(cursorCandidate) ? cursorCandidate : null;
  const rows = await sql`
    WITH cursor_row AS (
      SELECT unread_for_staff, last_message_at, updated_at, id
      FROM live_chat_conversations
      WHERE id = ${normalizedCursor}::bigint
        AND (${normalizedStatus}::text IS NULL OR status = ${normalizedStatus})
      LIMIT 1
    ), page AS (
      SELECT
        id, visitor_id, session_id, visitor_name, visitor_phone, assigned_staff_user_id,
        source, page_path_first_seen, status, unread_for_staff, last_message_at,
        last_message_preview, closed_at, created_at, updated_at
      FROM live_chat_conversations
      WHERE (${normalizedStatus}::text IS NULL OR status = ${normalizedStatus})
        AND (
          NOT EXISTS (SELECT 1 FROM cursor_row)
          OR (unread_for_staff, last_message_at, updated_at, id)
            < (SELECT unread_for_staff, last_message_at, updated_at, id FROM cursor_row)
        )
      ORDER BY unread_for_staff DESC, last_message_at DESC, updated_at DESC, id DESC
      LIMIT ${normalizedLimit + 1}
    )
    SELECT
      COUNT(*)::integer AS total,
      COUNT(*) FILTER (WHERE status = 'open')::integer AS open_count,
      COUNT(*) FILTER (WHERE status = 'closed')::integer AS closed_count,
      COUNT(*) FILTER (WHERE unread_for_staff = TRUE)::integer AS unread_count,
      COALESCE(
        (SELECT JSONB_AGG(TO_JSONB(page) ORDER BY unread_for_staff DESC, last_message_at DESC, updated_at DESC, id DESC) FROM page),
        '[]'::jsonb
      ) AS page_items
    FROM live_chat_conversations
  `;
  const result = rows[0] || {};
  const mapped = (Array.isArray(result.page_items) ? result.page_items : [])
    .map(mapConversation)
    .filter(Boolean);
  const hasNextPage = mapped.length > normalizedLimit;
  const items = mapped.slice(0, normalizedLimit);
  return {
    items,
    summary: {
      total: Number(result.total || 0),
      open: Number(result.open_count || 0),
      closed: Number(result.closed_count || 0),
      unread: Number(result.unread_count || 0),
    },
    pageInfo: {
      limit: normalizedLimit,
      hasNextPage,
      nextCursor: hasNextPage ? items[items.length - 1]?.id || null : null,
    },
  };
}

export async function getUnreadLiveChatBadge() {
  await ensureLiveChatSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      COUNT(*) FILTER (WHERE status = 'open')::integer AS open_count,
      COUNT(*) FILTER (WHERE status = 'open' AND unread_for_staff = TRUE)::integer AS count,
      MAX(last_message_at) FILTER (WHERE status = 'open') AS latest_at,
      COALESCE(
        MD5(STRING_AGG(id::text, '|' ORDER BY id) FILTER (WHERE status = 'open' AND unread_for_staff = TRUE)),
        ''
      ) AS revision
    FROM live_chat_conversations
  `;
  return {
    openCount: Number(rows[0]?.open_count || 0),
    count: Number(rows[0]?.count || 0),
    latestAt: rows[0]?.latest_at || null,
    revision: String(rows[0]?.revision || ""),
  };
}

export async function getLiveChatInboxSnapshot({ selectedConversationId, afterMessageId = null } = {}) {
  const conversations = await listLiveChatConversations({ limit: 120 });

  let selected = null;
  if (selectedConversationId) {
    selected = conversations.find((conversation) => conversation.id === String(selectedConversationId)) || null;
  }

  if (!selected) {
    selected = conversations[0] || null;
  }

  let normalizedConversations = conversations;
  if (selected?.unreadForStaff) {
    await markConversationReadForStaff(selected.id);
    selected = {
      ...selected,
      unreadForStaff: false,
    };

    normalizedConversations = conversations.map((conversation) => {
      if (conversation.id !== selected.id) return conversation;
      return {
        ...conversation,
        unreadForStaff: false,
      };
    });
  }

  const messages = selected
    ? await listConversationMessages(selected.id, { limit: 180, afterId: afterMessageId })
    : [];
  const typingStaff = selected ? await listConversationTypingStaff(selected.id) : [];

  return {
    selectedConversationId: selected?.id || "",
    selectedConversation: selected,
    conversations: normalizedConversations,
    messages,
    typingStaff,
  };
}

export async function listConversationTypingStaff(conversationId) {
  const normalizedConversationId = String(conversationId || "").trim();
  if (!isBigIntId(normalizedConversationId)) return [];
  await ensureLiveChatSchema();
  const sql = getSqlClient();
  const rows = await sql`
    DELETE FROM live_chat_staff_typing
    WHERE expires_at <= NOW()
    RETURNING conversation_id
  `;
  void rows;
  const active = await sql`
    SELECT staff_user_id, staff_name, expires_at
    FROM live_chat_staff_typing
    WHERE conversation_id = ${normalizedConversationId} AND expires_at > NOW()
    ORDER BY updated_at DESC
  `;
  return active.map((row) => ({
    userId: String(row.staff_user_id),
    name: String(row.staff_name || "A teammate"),
    expiresAt: row.expires_at,
  }));
}

export async function setLiveChatStaffTyping({ conversationId, staffUserId, staffName, isTyping }) {
  const conversation = String(conversationId || "").trim();
  const staff = String(staffUserId || "").trim();
  if (!isBigIntId(conversation) || !isBigIntId(staff)) return [];
  await ensureLiveChatSchema();
  const sql = getSqlClient();
  if (isTyping) {
    await sql`
      INSERT INTO live_chat_staff_typing (conversation_id, staff_user_id, staff_name, expires_at, updated_at)
      VALUES (${conversation}, ${staff}, ${String(staffName || "A teammate").trim() || "A teammate"}, NOW() + INTERVAL '8 seconds', NOW())
      ON CONFLICT (conversation_id, staff_user_id) DO UPDATE SET
        staff_name = EXCLUDED.staff_name, expires_at = EXCLUDED.expires_at, updated_at = NOW()
    `;
  } else {
    await sql`DELETE FROM live_chat_staff_typing WHERE conversation_id = ${conversation} AND staff_user_id = ${staff}`;
  }
  return listConversationTypingStaff(conversation);
}

export async function updateConversationStatus({ conversationId, status }) {
  const normalizedConversationId = String(conversationId || "").trim();
  const normalizedStatus = String(status || "").trim().toLowerCase();

  if (!normalizedConversationId || !isBigIntId(normalizedConversationId)) {
    return null;
  }

  if (!CONVERSATION_STATUS_SET.has(normalizedStatus)) {
    return null;
  }

  await ensureLiveChatSchema();
  const sql = getSqlClient();

  const rows = await sql`
    UPDATE live_chat_conversations
    SET
      status = ${normalizedStatus},
      closed_at = CASE
        WHEN ${normalizedStatus} = 'closed' THEN NOW()
        ELSE NULL
      END,
      unread_for_staff = CASE
        WHEN ${normalizedStatus} = 'open' THEN unread_for_staff
        ELSE FALSE
      END,
      updated_at = NOW()
    WHERE id = ${normalizedConversationId}
    RETURNING
      id,
      visitor_id,
      session_id,
      visitor_name,
      visitor_phone,
      assigned_staff_user_id,
      source,
      page_path_first_seen,
      status,
      unread_for_staff,
      last_message_at,
      last_message_preview,
      closed_at,
      created_at,
      updated_at
  `;

  return mapConversation(rows[0]);
}

export async function updateConversationAssignment({ conversationId, assignedStaffUserId }) {
  const normalizedConversationId = String(conversationId || "").trim();
  const normalizedAssignedStaffUserId = assignedStaffUserId == null ? null : String(assignedStaffUserId || "").trim();

  if (!normalizedConversationId || !isBigIntId(normalizedConversationId)) {
    return null;
  }

  if (normalizedAssignedStaffUserId !== null && normalizedAssignedStaffUserId !== "" && !isBigIntId(normalizedAssignedStaffUserId)) {
    return null;
  }

  await ensureLiveChatSchema();
  const sql = getSqlClient();

  const rows = await sql`
    UPDATE live_chat_conversations
    SET
      assigned_staff_user_id = ${normalizedAssignedStaffUserId || null},
      updated_at = NOW()
    WHERE id = ${normalizedConversationId}
    RETURNING
      id,
      visitor_id,
      session_id,
      visitor_name,
      visitor_phone,
      assigned_staff_user_id,
      source,
      page_path_first_seen,
      status,
      unread_for_staff,
      last_message_at,
      last_message_preview,
      closed_at,
      created_at,
      updated_at
  `;

  return mapConversation(rows[0]);
}

export async function consumeLiveChatRateLimit({
  identityKey,
  maxRequests = 8,
  windowMs = 60_000,
  blockMs = 300_000,
}) {
  const normalizedIdentityKey = String(identityKey || "").trim();

  if (!normalizedIdentityKey) {
    return {
      allowed: false,
      retryAfterSeconds: 60,
    };
  }

  await ensureLiveChatSchema();
  const sql = getSqlClient();

  const rows = await sql`
    SELECT
      identity_key,
      window_started_at,
      request_count,
      blocked_until
    FROM live_chat_rate_limits
    WHERE identity_key = ${normalizedIdentityKey}
    LIMIT 1
  `;

  const row = rows[0];
  const nowMs = Date.now();

  const evaluation = evaluateRateLimitWindow({
    nowMs,
    maxRequests,
    windowMs,
    blockMs,
    windowStartedAtMs: row?.window_started_at ? new Date(row.window_started_at).getTime() : 0,
    blockedUntilMs: row?.blocked_until ? new Date(row.blocked_until).getTime() : 0,
    requestCount: toNumeric(row?.request_count, 0),
  });

  const windowStartedAtIso = new Date(evaluation.nextWindowStartedAtMs || nowMs).toISOString();
  const blockedUntilIso = evaluation.nextBlockedUntilMs ? new Date(evaluation.nextBlockedUntilMs).toISOString() : null;

  if (!row) {
    await sql`
      INSERT INTO live_chat_rate_limits (
        identity_key,
        window_started_at,
        request_count,
        blocked_until,
        updated_at
      )
      VALUES (
        ${normalizedIdentityKey},
        ${windowStartedAtIso},
        ${evaluation.nextRequestCount},
        ${blockedUntilIso},
        NOW()
      )
      ON CONFLICT (identity_key)
      DO UPDATE SET
        window_started_at = EXCLUDED.window_started_at,
        request_count = EXCLUDED.request_count,
        blocked_until = EXCLUDED.blocked_until,
        updated_at = NOW()
    `;
  } else {
    await sql`
      UPDATE live_chat_rate_limits
      SET
        window_started_at = ${windowStartedAtIso},
        request_count = ${evaluation.nextRequestCount},
        blocked_until = ${blockedUntilIso},
        updated_at = NOW()
      WHERE identity_key = ${normalizedIdentityKey}
    `;
  }

  return {
    allowed: evaluation.allowed,
    retryAfterSeconds: evaluation.retryAfterSeconds,
  };
}
