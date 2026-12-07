import { portalDatabaseUrl } from '@/lib/portal/database';
import { ensureEmployeeProfiles } from '@/lib/portal/employee-profiles';
import "server-only";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { withRealtimeSql } from "@/lib/realtime/server";
import { randomUUID } from "node:crypto";
import { neon } from "@/lib/database";
import {
  ensureStaffSchema,
  findStaffUserById,
  listActiveStaffUsers,
} from "@/lib/staff-users";
import {
  inferRecordingStatus,
  normalizeRecordingStatus,
} from "@/lib/communications/call-state";
import {
  normalizePhoneRecord,
  normalizePhoneToE164,
} from "@/lib/communications/normalizePhone";
import {
  DEFAULT_COMMUNICATIONS_PROVIDER,
  resolveCommunicationsProvider,
  resolveProviderByName,
} from "@/lib/communications/provider";
import { generateCallSummary } from "@/lib/communications/summary";
import {
  buildThreadPreview,
  computeUnresponded,
} from "@/lib/communications/threading";
import { canAccessCommunicationsInbox, getCommunicationsPermissions } from "@/lib/communications/permissions";
import {
  fetchVoipMsCdr,
  getVoipMsSyncConfig,
  normalizeVoipMsWebhookPayload,
} from "@/lib/communications/voipms";
import { measureMobileTiming, timedSqlClient } from "@/lib/mobile/timing";
import { ensurePushPreferenceSchema } from "@/lib/mobile/push-preferences";
import { incomingCallPreference, pushMuteKeys } from "@/lib/mobile/push-preference-catalog";
import { fanoutMobileNotificationToUser } from "@/lib/mobile/device-store";
import { createStaffAccountChangeLog } from "@/lib/staff-account-security";
import {
  isRuntimeSchemaCurrent,
  markRuntimeSchemaCurrent,
} from "@/lib/runtime-schema-version";
import {
  computeContactActivityStreak,
  computeContactCompleteness,
  computeContactHealthScore,
  findDuplicateContactGroups,
  mergeCallerIdentity,
  normalizeCallerIdentity,
  normalizeContactPriority,
  normalizeContactStatus,
  normalizeContactTags,
  normalizeCustomFieldType,
} from "@/lib/communications/contact-meta";
import { recognizeSmsIdentity } from "@/lib/communications/identity-recognition";
import { ensureLiveChatSchema } from "@/lib/live-chat";
import { ensureAppLeadsSchema } from "@/lib/app-leads-store";

const THREAD_STATUS_SET = new Set(["open", "closed", "archived"]);
const ACCESS_SCOPE_SET = new Set(["everyone", "private", "specific_users"]);
const MESSAGE_DIRECTION_SET = new Set([
  "inbound",
  "outbound",
  "internal",
  "system",
]);
const MESSAGE_CHANNEL_SET = new Set(["sms", "manual", "note", "system"]);
const MESSAGE_STATUS_SET = new Set([
  "draft",
  "queued",
  "sent",
  "delivered",
  "failed",
  "read",
  "logged",
]);

export function normalizeProviderMessageDeliveryStatus(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "seen") return "read";
  if (["undelivered", "rejected"].includes(normalized)) return "failed";
  return ["sent", "delivered", "read", "failed"].includes(normalized) ? normalized : null;
}
const CALL_DIRECTION_SET = new Set(["inbound", "outbound"]);
const CALL_STATUS_SET = new Set([
  "ringing",
  "answered",
  "missed",
  "ended",
  "failed",
  "logged",
]);
const CALL_SESSION_STATUS_SET = new Set([
  "created",
  "ringing",
  "accepted",
  "connecting",
  "active",
  "held",
  "transferring",
  "ended",
  "missed",
  "failed",
]);
const RING_ATTEMPT_STATUS_SET = new Set([
  "pending",
  "push_sent",
  "ringing",
  "displayed",
  "accepted",
  "answered",
  "declined",
  "cancelled",
  "timed_out",
  "failed",
]);
const CALL_SURFACE_SET = new Set([
  "mobile",
  "web",
  "web_active",
  "web_push",
  "browser_softphone",
  "desk_phone",
  "external",
  "external_forward",
  "provider",
  "pbx",
  "system",
]);
const PRESENCE_STATUS_SET = new Set([
  "available",
  "away",
  "on_call",
  "offline",
]);
// Bump whenever this function's DDL changes.
const COMMUNICATIONS_SCHEMA_VERSION = 16;



let sqlClient = null;
let schemaReady = false;
let schemaReadyPromise = null;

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

function normalizeSetValue(value, allowedSet, fallback) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();
  return allowedSet.has(normalized) ? normalized : fallback;
}

function parseJsonSafely(value, fallback) {
  if (!value) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function clampNumber(
  value,
  { min = 0, max = Number.MAX_SAFE_INTEGER, fallback = 0 } = {},
) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function softphoneCandidateHeartbeatFreshnessSeconds() {
  return clampNumber(
    process.env.COMMUNICATIONS_SOFTPHONE_HEARTBEAT_FRESH_SECONDS || 75,
    {
      min: 15,
      max: 3600,
      fallback: 75,
    },
  );
}

export function ringAttemptHasAnswerableAudioRoute(attempt = null) {
  if (!attempt) return false;
  const metadata =
    attempt.metadataJson && typeof attempt.metadataJson === "object"
      ? attempt.metadataJson
      : {};
  const callbackNumber =
    normalizePhoneToE164(
      metadata.callbackNumber || metadata.callback_number || "",
    ) ||
    normalizeText(
      metadata.callbackNumber || metadata.callback_number || "",
      40,
    );
  if (callbackNumber) return true;

  const route = normalizeText(
    metadata.audioRoute || metadata.audio_route || "",
    80,
  ).toLowerCase();
  if (
    ["native_sip", "native_webrtc", "browser_sip", "callback"].includes(route)
  )
    return true;

  return (
    metadata.nativeInboundAudio === true ||
    metadata.native_inbound_audio === true
  );
}

function mapInbox(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    name: row.name,
    emoji: row.emoji || "👍",
    phoneNumber: row.phone_number || "",
    phoneNumberE164: row.phone_number_e164 || "",
    provider: row.provider || DEFAULT_COMMUNICATIONS_PROVIDER,
    providerExternalId: row.provider_external_id || null,
    assignedUserIds: parseJsonSafely(row.assigned_user_ids_json, []).map(String),
    callSettings: parseJsonSafely(row.call_settings_json, {}),
    isDefault: Boolean(row.is_default),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAccount(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    name: row.name || "",
    domain: row.domain || "",
    website: row.website || "",
    address: row.address || "",
    notes: row.notes || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCustomFieldDefinition(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    key: row.field_key || "",
    label: row.label || "",
    fieldType: row.field_type || "text",
    optionsJson: parseJsonSafely(row.options_json, []),
    isRequired: Boolean(row.is_required),
    isActive: Boolean(row.is_active),
    sortOrder: Number(row.sort_order || 0),
    createdByUserId: row.created_by_user_id
      ? String(row.created_by_user_id)
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapContact(row) {
  if (!row) return null;
  const contact = {
    id: String(row.id),
    name: row.name,
    company: row.company || "",
    role: row.role || "",
    phone: row.phone || "",
    phoneE164: row.phone_e164 || "",
    email: row.email || "",
    address: row.address || "",
    creatorUserId: row.creator_user_id ? String(row.creator_user_id) : null,
    accessScope: row.access_scope || "everyone",
    customPropertiesJson: parseJsonSafely(row.custom_properties_json, {}),
    status: normalizeContactStatus(row.status, "new"),
    priority: normalizeContactPriority(row.priority, "normal"),
    tags: normalizeContactTags(parseJsonSafely(row.tags_json, [])),
    relationshipOwnerUserId: row.relationship_owner_user_id
      ? String(row.relationship_owner_user_id)
      : null,
    relationshipOwnerName: row.relationship_owner_name || "",
    accountId: row.account_id ? String(row.account_id) : null,
    customerId: row.customer_id ? String(row.customer_id) : null,
    account: row.account_id
      ? {
          id: String(row.account_id),
          name: row.account_name || row.company || "",
          domain: row.account_domain || "",
          website: row.account_website || "",
          address: row.account_address || "",
          notes: row.account_notes || "",
        }
      : null,
    callerIdentityJson: normalizeCallerIdentity(
      parseJsonSafely(row.caller_identity_json, {}),
    ),
    lastActivityAt: row.last_activity_at,
    lastInboundAt: row.last_inbound_at || null,
    lastOutboundAt: row.last_outbound_at || null,
    missedCalls30d: Number(row.missed_calls_30d || 0),
    openThreadCount: Number(row.open_thread_count || 0),
    unrespondedThreadCount: Number(row.unresponded_thread_count || 0),
    noteCount: Number(row.note_count || 0),
    negativeSignalCount: Number(row.negative_signal_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  const completeness = computeContactCompleteness(contact);
  const activityStreak = computeContactActivityStreak({
    lastActivityAt: contact.lastActivityAt,
    lastInboundAt: contact.lastInboundAt,
    lastOutboundAt: contact.lastOutboundAt,
  });
  const health = computeContactHealthScore({
    missedCalls30d: contact.missedCalls30d,
    unrespondedThreadCount: contact.unrespondedThreadCount,
    negativeSignalCount: contact.negativeSignalCount,
    noteCount: contact.noteCount,
    openThreadCount: contact.openThreadCount,
    completenessScore: completeness.score,
    daysIdle: activityStreak.daysIdle,
    priority: contact.priority,
  });

  return {
    ...contact,
    completeness,
    completenessScore: completeness.score,
    activityStreak,
    health,
    healthScore: health.score,
  };
}

function mapThread(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    inboxId: String(row.inbox_id),
    contactId: String(row.contact_id),
    status: row.status || "open",
    assignedToUserId: row.assigned_to_user_id
      ? String(row.assigned_to_user_id)
      : null,
    assignedTeamKey: row.assigned_team_key || "",
    lastActivityAt: row.last_activity_at,
    lastInboundAt: row.last_inbound_at,
    lastOutboundAt: row.last_outbound_at,
    lastPreview: row.last_preview || "",
    unreadCount: Number(row.unread_count || 0),
    isUnresponded: Boolean(row.is_unresponded),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    contact: row.contact_id
      ? {
          id: String(row.contact_id),
          name: row.contact_name || "Unknown Contact",
          company: row.contact_company || "",
          role: row.contact_role || "",
          phone: row.contact_phone || "",
          email: row.contact_email || "",
          phoneE164: row.contact_phone_e164 || "",
        }
      : null,
    inbox: row.inbox_id
      ? {
          id: String(row.inbox_id),
          name: row.inbox_name || "Inbox",
          emoji: row.inbox_emoji || "👍",
          phoneNumber: row.inbox_phone_number || "",
          phoneNumberE164: row.inbox_phone_number_e164 || "",
          provider: row.inbox_provider || DEFAULT_COMMUNICATIONS_PROVIDER,
        }
      : null,
  };
}

function mapMessage(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    threadId: String(row.thread_id),
    contactId: String(row.contact_id),
    inboxId: String(row.inbox_id),
    direction: row.direction,
    channel: row.channel,
    body: row.body,
    status: row.status,
    externalMessageId: row.external_message_id || null,
    authorUserId: row.author_user_id ? String(row.author_user_id) : null,
    authorName: row.author_name || row.author_email || null,
    attachmentsJson: parseJsonSafely(row.attachments_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCall(row) {
  if (!row) return null;
  const recordingUrl = row.recording_url || "";
  const recordingStatus = inferRecordingStatus({
    recordingStatus: row.recording_status || "",
    recordingUrl,
    status: row.status,
    endedAt: row.ended_at,
    durationSeconds: Number(row.duration_seconds || 0),
  });

  return {
    id: String(row.id),
    threadId: String(row.thread_id),
    contactId: String(row.contact_id),
    inboxId: String(row.inbox_id),
    direction: row.direction,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: Number(row.duration_seconds || 0),
    fromNumberE164: row.from_number_e164 || "",
    toNumberE164: row.to_number_e164 || "",
    recordingUrl,
    recordingStatus,
    transcriptStatus: row.transcript_status || "",
    summaryStatus: row.summary_status || "",
    processingError: row.processing_error || "",
    transcriptText: row.transcript_text || "",
    summaryText: row.summary_text || "",
    nextStepsJson: parseJsonSafely(row.next_steps_json, []),
    callType: row.call_type || "call",
    transcriptSegmentsJson: parseJsonSafely(row.transcript_segments_json, []),
    intelligenceJson: parseJsonSafely(row.intelligence_json, {}),
    tagsJson: parseJsonSafely(row.tags_json, []),
    assignedToUserId: row.assigned_to_user_id ? String(row.assigned_to_user_id) : null,
    assignedTeamKey: row.assigned_team_key || "",
    callbackStatus: row.callback_status || "none",
    callbackDueAt: row.callback_due_at || null,
    callbackResolvedAt: row.callback_resolved_at || null,
    callbackResolvedByUserId: row.callback_resolved_by_user_id ? String(row.callback_resolved_by_user_id) : null,
    recordingExpiresAt: row.recording_expires_at || null,
    recordingDeletedAt: row.recording_deleted_at || null,
    externalCallId: row.external_call_id || null,
    initiatedByUserId: row.initiated_by_user_id
      ? String(row.initiated_by_user_id)
      : null,
    handlerName: row.handler_name || row.handler_email || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function enqueueCallRecordingProcessing({ callSessionId, callId = null, objectKey, audioFormat = "wav" } = {}) {
  const sessionId = String(callSessionId || "").trim();
  if (!isBigIntId(sessionId) || !normalizeText(objectKey, 2000)) throw new Error("A valid call session and object key are required.");
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO communication_call_processing_jobs (call_session_id, call_id, object_key, audio_format)
    VALUES (${sessionId}, ${callId && isBigIntId(callId) ? String(callId) : null}, ${normalizeText(objectKey, 2000)}, ${normalizeText(audioFormat, 20) || "wav"})
    ON CONFLICT (call_session_id, object_key) DO UPDATE SET
      call_id = COALESCE(EXCLUDED.call_id, communication_call_processing_jobs.call_id),
      status = CASE WHEN communication_call_processing_jobs.status = 'completed' THEN 'completed' ELSE 'queued' END,
      available_at = NOW(), updated_at = NOW()
    RETURNING *
  `;
  await sql`UPDATE communication_call_sessions SET call_record_id=COALESCE(${callId && isBigIntId(callId) ? String(callId) : null},call_record_id),recording_status='ready',recording_url=${normalizeText(objectKey,2000)},transcript_status='queued',summary_status='queued',version=version+1,updated_at=NOW() WHERE id=${sessionId}`;
  if (callId && isBigIntId(callId)) await sql`UPDATE communication_calls SET recording_status='ready',recording_url=${normalizeText(objectKey,2000)},transcript_status='queued',summary_status='queued',processing_error=NULL,updated_at=NOW() WHERE id=${String(callId)}`;
  return rows[0] || null;
}

export async function claimNextCallRecordingJob() {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    WITH candidate AS (
      SELECT j.id
      FROM communication_call_processing_jobs j
      JOIN communication_call_sessions s ON s.id = j.call_session_id
      WHERE (
        (j.status IN ('queued','retry') AND j.available_at <= NOW())
        OR (j.status = 'processing' AND j.locked_at < NOW() - INTERVAL '10 minutes')
      ) AND j.attempts < 5
      ORDER BY COALESCE(s.ended_at, s.updated_at, j.created_at) DESC, j.id DESC
      FOR UPDATE OF j SKIP LOCKED LIMIT 1
    )
    UPDATE communication_call_processing_jobs j SET status='processing',attempts=j.attempts+1,locked_at=NOW(),last_error=CASE WHEN j.status='processing' THEN 'Recovered after the previous worker stopped before completion.' ELSE j.last_error END,updated_at=NOW()
    FROM candidate WHERE j.id=candidate.id RETURNING j.*
  `;
  return rows[0] || null;
}

export async function claimCallRecordingJobById(jobId) {
  const normalizedJobId = String(jobId || "").trim();
  if (!isBigIntId(normalizedJobId)) throw new Error("A valid processing job id is required.");
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE communication_call_processing_jobs
    SET status='processing',attempts=attempts+1,locked_at=NOW(),updated_at=NOW()
    WHERE id=${normalizedJobId}
      AND (
        (status IN ('queued','retry') AND available_at <= NOW())
        OR (status='processing' AND locked_at < NOW()-INTERVAL '10 minutes')
      )
      AND attempts < 5
    RETURNING *
  `;
  return rows[0] || null;
}

export async function saveCallRecordingTranscript({ jobId, transcriptText = "" } = {}) {
  if (!isBigIntId(String(jobId || ""))) throw new Error("A valid processing job id is required.");
  const normalizedTranscript = normalizeText(transcriptText, 40000);
  if (!normalizedTranscript) throw new Error("A transcript is required.");
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const jobRows = await sql`SELECT * FROM communication_call_processing_jobs WHERE id=${String(jobId)} LIMIT 1`;
  const job = jobRows[0];
  if (!job) return null;
  await sql`UPDATE communication_call_sessions SET transcript_status='ready',summary_status='processing',version=version+1,updated_at=NOW() WHERE id=${String(job.call_session_id)}`;
  if (job.call_id) await sql`UPDATE communication_calls SET transcript_text=${normalizedTranscript},transcript_status='ready',summary_status='processing',processing_error=NULL,updated_at=NOW() WHERE id=${String(job.call_id)}`;
  return { ...job, transcriptText: normalizedTranscript };
}

export async function finishCallRecordingJob({ jobId, transcriptText = "", transcriptSegments = [], summaryText = "", nextSteps = [], intelligence = {}, tags = [], error = "" } = {}) {
  if (!isBigIntId(String(jobId || ""))) throw new Error("A valid processing job id is required.");
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const jobRows = await sql`SELECT * FROM communication_call_processing_jobs WHERE id=${String(jobId)} LIMIT 1`;
  const job = jobRows[0];
  if (!job) return null;
  const failure = normalizeText(error, 2000);
  const finalStatus = failure ? (Number(job.attempts || 0) >= 5 ? "failed" : "retry") : "completed";
  await sql`UPDATE communication_call_processing_jobs SET status=${finalStatus},last_error=${failure || null},available_at=CASE WHEN ${failure || null}::text IS NULL THEN available_at ELSE NOW()+((LEAST(attempts,5)*5)||' minutes')::interval END,completed_at=CASE WHEN ${failure || null}::text IS NULL THEN NOW() ELSE NULL END,updated_at=NOW() WHERE id=${String(jobId)}`;
  await sql`UPDATE communication_call_sessions SET transcript_status=CASE WHEN ${failure || null}::text IS NOT NULL AND transcript_status='ready' THEN 'ready' ELSE ${failure ? finalStatus : "ready"} END,summary_status=${failure ? finalStatus : "ready"},version=version+1,updated_at=NOW() WHERE id=${String(job.call_session_id)}`;
  if (job.call_id) await sql`UPDATE communication_calls SET transcript_text=COALESCE(${normalizeText(transcriptText,40000)||null},transcript_text),transcript_segments_json=CASE WHEN ${failure || null}::text IS NULL THEN ${JSON.stringify(Array.isArray(transcriptSegments)?transcriptSegments:[])}::jsonb ELSE transcript_segments_json END,summary_text=COALESCE(${normalizeText(summaryText,14000)||null},summary_text),next_steps_json=CASE WHEN ${failure || null}::text IS NULL THEN ${JSON.stringify(Array.isArray(nextSteps)?nextSteps:[])}::jsonb ELSE next_steps_json END,intelligence_json=CASE WHEN ${failure || null}::text IS NULL THEN ${JSON.stringify(intelligence&&typeof intelligence==='object'?intelligence:{})}::jsonb ELSE intelligence_json END,tags_json=CASE WHEN ${failure || null}::text IS NULL THEN ${JSON.stringify(Array.isArray(tags)?tags:[])}::jsonb ELSE tags_json END,transcript_status=CASE WHEN ${failure || null}::text IS NOT NULL AND transcript_status='ready' THEN 'ready' ELSE ${failure ? finalStatus : "ready"} END,summary_status=${failure ? finalStatus : "ready"},processing_error=${failure||null},updated_at=NOW() WHERE id=${String(job.call_id)}`;
  return { ...job, status: finalStatus };
}

function mapNote(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    contactId: String(row.contact_id),
    threadId: row.thread_id ? String(row.thread_id) : null,
    body: row.body,
    authorUserId: row.author_user_id ? String(row.author_user_id) : null,
    attachmentsJson: parseJsonSafely(row.attachments_json, []),
    createdAt: row.created_at,
  };
}

function mapActivity(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    type: row.type,
    actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
    actorName: row.actor_name || "System",
    contactId: row.contact_id ? String(row.contact_id) : null,
    contactName: row.contact_name || "",
    threadId: row.thread_id ? String(row.thread_id) : null,
    messageId: row.message_id ? String(row.message_id) : null,
    callId: row.call_id ? String(row.call_id) : null,
    metadataJson: parseJsonSafely(row.metadata_json, {}),
    createdAt: row.created_at,
  };
}

function mapCallSession(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    workspaceId: row.workspace_id || "usatii",
    inboxId: row.inbox_id ? String(row.inbox_id) : null,
    phoneNumberId: row.phone_number_id || null,
    departmentKey: row.department_key || "",
    threadId: row.thread_id ? String(row.thread_id) : null,
    contactId: row.contact_id ? String(row.contact_id) : null,
    callRecordId: row.call_record_id ? String(row.call_record_id) : null,
    provider: row.provider || DEFAULT_COMMUNICATIONS_PROVIDER,
    providerCallId: row.provider_call_id || null,
    externalCallId: row.external_call_id || null,
    pbxChannelId: row.pbx_channel_id || null,
    bridgeId: row.bridge_id || null,
    direction: row.direction || "inbound",
    status: row.status || "created",
    fromNumber: row.from_number || "",
    toNumber: row.to_number || "",
    callerDisplayName: row.caller_display_name || "",
    answeredByUserId: row.answered_by_user_id
      ? String(row.answered_by_user_id)
      : null,
    answeredByName: row.answered_by_name || "",
    answeredFromDeviceId: row.answered_from_device_id
      ? String(row.answered_from_device_id)
      : null,
    answeredFromDeviceName: row.answered_from_device_name || "",
    answeredFromSurface: row.answered_from_surface || null,
    acceptedAt: row.accepted_at || null,
    answeredAt: row.answered_at || null,
    bridgedAt: row.bridged_at || null,
    endedAt: row.ended_at || null,
    missedAt: row.missed_at || null,
    failedAt: row.failed_at || null,
    failureReason: row.failure_reason || "",
    metadataJson: parseJsonSafely(row.metadata_json, {}),
    recordingStatus: row.recording_status || "",
    recordingUrl: row.recording_url || "",
    transcriptStatus: row.transcript_status || "",
    summaryStatus: row.summary_status || "",
    version: Number(row.version || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRingAttempt(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    workspaceId: row.workspace_id || "usatii",
    callSessionId: String(row.call_session_id),
    userId: row.user_id ? String(row.user_id) : null,
    userName: row.user_name || "",
    deviceId: row.device_id ? String(row.device_id) : null,
    deviceName: row.device_name || "",
    extensionId: row.extension_id || null,
    extensionNumber: row.extension_number || "",
    surface: row.surface || "mobile",
    status: row.status || "pending",
    pushSentAt: row.push_sent_at || null,
    displayedAt: row.displayed_at || null,
    acceptedAt: row.accepted_at || null,
    answeredAt: row.answered_at || null,
    declinedAt: row.declined_at || null,
    cancelledAt: row.cancelled_at || null,
    timedOutAt: row.timed_out_at || null,
    failedAt: row.failed_at || null,
    failureReason: row.failure_reason || "",
    metadataJson: parseJsonSafely(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCallEvent(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    eventId: row.event_id || "",
    workspaceId: row.workspace_id || "usatii",
    inboxId: row.inbox_id ? String(row.inbox_id) : null,
    phoneNumberId: row.phone_number_id || null,
    threadId: row.thread_id ? String(row.thread_id) : null,
    callSessionId: String(row.call_session_id),
    callVersion: Number(row.call_version || 0),
    eventType: row.event_type || "",
    actorType: row.actor_type || "system",
    actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
    actorName: row.actor_name || "",
    surface: row.surface || "system",
    deviceId: row.device_id ? String(row.device_id) : null,
    deviceName: row.device_name || "",
    providerPayloadJson: parseJsonSafely(row.provider_payload_json, {}),
    payloadJson: parseJsonSafely(row.payload_json, {}),
    occurredAt: row.occurred_at,
    createdAt: row.created_at,
  };
}

function mapMobileDevice(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    workspaceId: row.workspace_id || "usatii",
    userId: String(row.user_id),
    platform: row.platform || "ios",
    appInstallId: row.app_install_id || "",
    deviceName: row.device_name || "",
    systemVersion: row.system_version || "",
    appVersion: row.app_version || "",
    tokenEnvironment: row.token_environment || "sandbox",
    callbackNumber: row.callback_number || "",
    mediaMode: row.media_mode || "notification_only",
    hasApnsToken: Boolean(row.apns_token),
    hasVoipPushToken: Boolean(row.voip_push_token),
    lastSeenAt: row.last_seen_at,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revokedAt: row.revoked_at || null,
  };
}

function mapSoftphoneRegistration(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    workspaceId: row.workspace_id || "usatii",
    userId: String(row.user_id),
    deviceId: row.device_id ? String(row.device_id) : null,
    extensionId: row.extension_id || null,
    extensionNumber: row.extension_number || "",
    surface: row.surface || "mobile",
    presenceStatus: row.presence_status || "offline",
    registeredAt: row.registered_at || null,
    lastHeartbeatAt: row.last_heartbeat_at || null,
    currentCallSessionId: row.current_call_session_id
      ? String(row.current_call_session_id)
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWebPushSubscription(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    workspaceId: row.workspace_id || "usatii",
    userId: String(row.user_id),
    endpoint: row.endpoint || "",
    authKey: row.auth_key || "",
    p256dhKey: row.p256dh_key || "",
    userAgent: row.user_agent || "",
    extensionId: row.extension_id || "",
    extensionNumber: row.extension_number || "",
    isActive: Boolean(row.is_active),
    lastSeenAt: row.last_seen_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    revokedAt: row.revoked_at || null,
  };
}

function toIsoDate(value) {
  const parsed = value ? new Date(value) : new Date();
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString();
  return parsed.toISOString();
}

function toIsoOrNull(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function normalizeText(value, maxLength = 4000) {
  return String(value || "")
    .trim()
    .slice(0, maxLength);
}

function normalizeFieldKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

function normalizeThreadStatus(value, fallback = "open") {
  return normalizeSetValue(value, THREAD_STATUS_SET, fallback);
}

function normalizeAccessScope(value, fallback = "everyone") {
  return normalizeSetValue(value, ACCESS_SCOPE_SET, fallback);
}

function normalizeMessageDirection(value, fallback = "outbound") {
  return normalizeSetValue(value, MESSAGE_DIRECTION_SET, fallback);
}

function normalizeMessageChannel(value, fallback = "manual") {
  return normalizeSetValue(value, MESSAGE_CHANNEL_SET, fallback);
}

function normalizeMessageStatus(value, fallback = "logged") {
  return normalizeSetValue(value, MESSAGE_STATUS_SET, fallback);
}

function normalizeCallDirection(value, fallback = "outbound") {
  return normalizeSetValue(value, CALL_DIRECTION_SET, fallback);
}

function normalizeCallStatus(value, fallback = "logged") {
  return normalizeSetValue(value, CALL_STATUS_SET, fallback);
}

function normalizeProviderEventStatus(value, fallback = "ringing") {
  return normalizeSetValue(value, CALL_STATUS_SET, fallback);
}

async function createActivity({
  type,
  actorUserId = null,
  contactId = null,
  threadId = null,
  messageId = null,
  callId = null,
  metadata = {},
  createdAt = null,
} = {}) {
  const normalizedType = normalizeText(type, 80);
  if (!normalizedType) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  const rows = await sql`
    INSERT INTO communication_activity (
      type,
      actor_user_id,
      contact_id,
      thread_id,
      message_id,
      call_id,
      metadata_json,
      created_at
    )
    VALUES (
      ${normalizedType},
      ${actorUserId || null},
      ${contactId || null},
      ${threadId || null},
      ${messageId || null},
      ${callId || null},
      ${JSON.stringify(metadata || {})}::jsonb,
      ${createdAt ? toIsoDate(createdAt) : new Date().toISOString()}
    )
    RETURNING
      id,
      type,
      actor_user_id,
      contact_id,
      thread_id,
      message_id,
      call_id,
      metadata_json,
      created_at
  `;

  return mapActivity(rows[0]);
}

async function updateThreadSnapshot({
  threadId,
  preview,
  touchInboundAt = false,
  touchOutboundAt = false,
  unreadDelta = 0,
  unreadAbsolute = null,
  status = null,
  activityAt = null,
} = {}) {
  const normalizedThreadId = String(threadId || "").trim();
  if (!normalizedThreadId || !isBigIntId(normalizedThreadId)) return null;

  const existing = await getThreadById(normalizedThreadId);
  if (!existing) return null;

  const nowIso = toIsoDate(activityAt || new Date());
  const nextStatus = status
    ? normalizeThreadStatus(status, existing.status)
    : existing.status;

  const currentUnread = Number(existing.unreadCount || 0);
  const nextUnread =
    unreadAbsolute == null
      ? Math.max(0, currentUnread + Number(unreadDelta || 0))
      : Math.max(0, Number(unreadAbsolute || 0));

  const nextInboundAt = touchInboundAt
    ? nowIso
    : existing.lastInboundAt || null;
  const nextOutboundAt = touchOutboundAt
    ? nowIso
    : existing.lastOutboundAt || null;
  const nextUnresponded = computeUnresponded({
    status: nextStatus,
    lastInboundAt: nextInboundAt,
    lastOutboundAt: nextOutboundAt,
  });

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE communication_threads
    SET
      status = ${nextStatus},
      last_activity_at = ${nowIso},
      last_inbound_at = ${nextInboundAt},
      last_outbound_at = ${nextOutboundAt},
      last_preview = ${normalizeText(preview || existing.lastPreview || "", 250) || null},
      unread_count = ${nextUnread},
      is_unresponded = ${nextUnresponded},
      updated_at = NOW()
    WHERE id = ${normalizedThreadId}
    RETURNING
      id,
      inbox_id,
      contact_id,
      status,
      assigned_to_user_id,
      assigned_team_key,
      last_activity_at,
      last_inbound_at,
      last_outbound_at,
      last_preview,
      unread_count,
      is_unresponded,
      created_at,
      updated_at
  `;

  return mapThread(rows[0]);
}

export async function ensureCommunicationsSchema() {
  if (schemaReady) return;
  if (schemaReadyPromise) {
    await schemaReadyPromise;
    return;
  }

  schemaReadyPromise = (async () => {
    const sql = getSqlClient();
    if (
      await isRuntimeSchemaCurrent(
        sql,
        "communications",
        COMMUNICATIONS_SCHEMA_VERSION,
      )
    ) {
      schemaReady = true;
      return;
    }

    await ensureStaffSchema();
    await ensureEmployeeProfiles();
    await sql`CREATE OR REPLACE VIEW usatii_staff_directory AS
      SELECT u.id, COALESCE(p.name,u.email) AS name, u.email, u.role,
        CASE WHEN u.is_active THEN 'active' ELSE 'inactive' END AS status,
        false AS is_owner,
        CASE WHEN p.photo_updated_at IS NOT NULL THEN '/api/dashboard/profile-photo?id=' || u.id END AS profile_photo_url
      FROM portal_users u LEFT JOIN portal_employee_profiles p ON p.user_id=u.id
      WHERE u.role='admin'`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_inboxes (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        emoji TEXT NULL,
        phone_number TEXT NULL,
        phone_number_e164 TEXT NULL,
        provider TEXT NOT NULL DEFAULT 'asterisk',
        provider_external_id TEXT NULL,
        assigned_user_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        call_settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        is_default BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`ALTER TABLE communication_inboxes ADD COLUMN IF NOT EXISTS name TEXT`;
    await sql`ALTER TABLE communication_inboxes ADD COLUMN IF NOT EXISTS emoji TEXT`;
    await sql`ALTER TABLE communication_inboxes ADD COLUMN IF NOT EXISTS phone_number TEXT`;
    await sql`ALTER TABLE communication_inboxes ADD COLUMN IF NOT EXISTS phone_number_e164 TEXT`;
    await sql`ALTER TABLE communication_inboxes ADD COLUMN IF NOT EXISTS provider TEXT`;
    await sql`ALTER TABLE communication_inboxes ADD COLUMN IF NOT EXISTS provider_external_id TEXT`;
    await sql`ALTER TABLE communication_inboxes ADD COLUMN IF NOT EXISTS assigned_user_ids_json JSONB`;
    await sql`ALTER TABLE communication_inboxes ADD COLUMN IF NOT EXISTS call_settings_json JSONB`;
    await sql`ALTER TABLE communication_inboxes ALTER COLUMN assigned_user_ids_json SET DEFAULT '[]'::jsonb`;
    await sql`ALTER TABLE communication_inboxes ALTER COLUMN call_settings_json SET DEFAULT '{}'::jsonb`;
    await sql`UPDATE communication_inboxes SET assigned_user_ids_json = COALESCE(assigned_user_ids_json, '[]'::jsonb)`;
    await sql`UPDATE communication_inboxes SET call_settings_json = COALESCE(call_settings_json, '{}'::jsonb)`;
    await sql`ALTER TABLE communication_inboxes ADD COLUMN IF NOT EXISTS is_default BOOLEAN`;
    await sql`ALTER TABLE communication_inboxes ALTER COLUMN provider SET DEFAULT 'asterisk'`;
    await sql`ALTER TABLE communication_inboxes ALTER COLUMN is_default SET DEFAULT FALSE`;
    await sql`UPDATE communication_inboxes SET provider = COALESCE(provider, 'asterisk')`;
    await sql`UPDATE communication_inboxes SET is_default = FALSE WHERE is_default IS NULL`;

    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_inboxes_default_unique_idx
      ON communication_inboxes ((is_default))
      WHERE is_default = TRUE
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_inboxes_phone_idx
      ON communication_inboxes (phone_number_e164)
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_accounts (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        domain TEXT NULL,
        website TEXT NULL,
        address TEXT NULL,
        notes TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`ALTER TABLE communication_accounts ADD COLUMN IF NOT EXISTS domain TEXT`;
    await sql`ALTER TABLE communication_accounts ADD COLUMN IF NOT EXISTS website TEXT`;
    await sql`ALTER TABLE communication_accounts ADD COLUMN IF NOT EXISTS address TEXT`;
    await sql`ALTER TABLE communication_accounts ADD COLUMN IF NOT EXISTS notes TEXT`;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_accounts_name_unique_idx
      ON communication_accounts (lower(name))
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_custom_field_definitions (
        id BIGSERIAL PRIMARY KEY,
        field_key TEXT NOT NULL,
        label TEXT NOT NULL,
        field_type TEXT NOT NULL DEFAULT 'text',
        options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        is_required BOOLEAN NOT NULL DEFAULT FALSE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (field_type IN ('text', 'textarea', 'select', 'number', 'date', 'email', 'phone'))
      )
    `;

    await sql`ALTER TABLE communication_custom_field_definitions ADD COLUMN IF NOT EXISTS field_key TEXT`;
    await sql`ALTER TABLE communication_custom_field_definitions ADD COLUMN IF NOT EXISTS label TEXT`;
    await sql`ALTER TABLE communication_custom_field_definitions ADD COLUMN IF NOT EXISTS field_type TEXT`;
    await sql`ALTER TABLE communication_custom_field_definitions ADD COLUMN IF NOT EXISTS options_json JSONB`;
    await sql`ALTER TABLE communication_custom_field_definitions ADD COLUMN IF NOT EXISTS is_required BOOLEAN`;
    await sql`ALTER TABLE communication_custom_field_definitions ADD COLUMN IF NOT EXISTS is_active BOOLEAN`;
    await sql`ALTER TABLE communication_custom_field_definitions ADD COLUMN IF NOT EXISTS sort_order INTEGER`;
    await sql`ALTER TABLE communication_custom_field_definitions ADD COLUMN IF NOT EXISTS created_by_user_id BIGINT`;
    await sql`ALTER TABLE communication_custom_field_definitions ALTER COLUMN field_type SET DEFAULT 'text'`;
    await sql`ALTER TABLE communication_custom_field_definitions ALTER COLUMN options_json SET DEFAULT '[]'::jsonb`;
    await sql`ALTER TABLE communication_custom_field_definitions ALTER COLUMN is_required SET DEFAULT FALSE`;
    await sql`ALTER TABLE communication_custom_field_definitions ALTER COLUMN is_active SET DEFAULT TRUE`;
    await sql`ALTER TABLE communication_custom_field_definitions ALTER COLUMN sort_order SET DEFAULT 0`;
    await sql`UPDATE communication_custom_field_definitions SET options_json = COALESCE(options_json, '[]'::jsonb)`;
    await sql`UPDATE communication_custom_field_definitions SET is_required = FALSE WHERE is_required IS NULL`;
    await sql`UPDATE communication_custom_field_definitions SET is_active = TRUE WHERE is_active IS NULL`;
    await sql`UPDATE communication_custom_field_definitions SET sort_order = 0 WHERE sort_order IS NULL`;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_custom_field_key_unique_idx
      ON communication_custom_field_definitions (field_key)
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_contacts (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        company TEXT NULL,
        role TEXT NULL,
        phone TEXT NULL,
        phone_e164 TEXT NULL,
        email TEXT NULL,
        address TEXT NULL,
        creator_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        access_scope TEXT NOT NULL DEFAULT 'everyone',
        custom_properties_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'new',
        priority TEXT NOT NULL DEFAULT 'normal',
        tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        relationship_owner_user_id BIGINT NULL,
        account_id BIGINT NULL,
        customer_id BIGINT NULL,
        caller_identity_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (access_scope IN ('everyone', 'private', 'specific_users')),
        CHECK (status IN ('new', 'active', 'dormant', 'blocked', 'archived')),
        CHECK (priority IN ('low', 'normal', 'high', 'urgent'))
      )
    `;

    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS company TEXT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS role TEXT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS phone TEXT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS phone_e164 TEXT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS email TEXT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS address TEXT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS creator_user_id BIGINT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS access_scope TEXT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS custom_properties_json JSONB`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS status TEXT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS priority TEXT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS tags_json JSONB`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS relationship_owner_user_id BIGINT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS account_id BIGINT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS customer_id BIGINT`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS caller_identity_json JSONB`;
    await sql`ALTER TABLE communication_contacts ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_contacts ALTER COLUMN access_scope SET DEFAULT 'everyone'`;
    await sql`ALTER TABLE communication_contacts ALTER COLUMN custom_properties_json SET DEFAULT '{}'::jsonb`;
    await sql`ALTER TABLE communication_contacts ALTER COLUMN status SET DEFAULT 'new'`;
    await sql`ALTER TABLE communication_contacts ALTER COLUMN priority SET DEFAULT 'normal'`;
    await sql`ALTER TABLE communication_contacts ALTER COLUMN tags_json SET DEFAULT '[]'::jsonb`;
    await sql`ALTER TABLE communication_contacts ALTER COLUMN caller_identity_json SET DEFAULT '{}'::jsonb`;
    await sql`UPDATE communication_contacts SET access_scope = COALESCE(access_scope, 'everyone')`;
    await sql`UPDATE communication_contacts SET custom_properties_json = COALESCE(custom_properties_json, '{}'::jsonb)`;
    await sql`
      UPDATE communication_contacts
      SET status = COALESCE(
        status,
        CASE
          WHEN last_activity_at >= NOW() - INTERVAL '21 days' THEN 'active'
          ELSE 'dormant'
        END
      )
    `;
    await sql`UPDATE communication_contacts SET priority = COALESCE(priority, 'normal')`;
    await sql`UPDATE communication_contacts SET tags_json = COALESCE(tags_json, '[]'::jsonb)`;
    await sql`UPDATE communication_contacts SET caller_identity_json = COALESCE(caller_identity_json, '{}'::jsonb)`;
    await sql`
      UPDATE communication_contacts
      SET relationship_owner_user_id = COALESCE(relationship_owner_user_id, creator_user_id)
      WHERE relationship_owner_user_id IS NULL
        AND creator_user_id IS NOT NULL
    `;
    await sql`UPDATE communication_contacts SET last_activity_at = COALESCE(last_activity_at, updated_at, created_at, NOW())`;

    await sql`
      CREATE INDEX IF NOT EXISTS communication_contacts_last_activity_idx
      ON communication_contacts (last_activity_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_contacts_search_idx
      ON communication_contacts (name, company, role)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_contacts_status_priority_idx
      ON communication_contacts (status, priority, last_activity_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_contacts_owner_idx
      ON communication_contacts (relationship_owner_user_id)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_contacts_account_idx
      ON communication_contacts (account_id)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_contacts_customer_idx
      ON communication_contacts (customer_id)
    `;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_contacts_phone_unique_idx
      ON communication_contacts (phone_e164)
      WHERE phone_e164 IS NOT NULL AND phone_e164 <> ''
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS communication_blocked_numbers (
        id BIGSERIAL PRIMARY KEY,
        contact_id BIGINT NULL REFERENCES communication_contacts(id) ON DELETE SET NULL,
        phone_number TEXT NOT NULL,
        phone_number_e164 TEXT NOT NULL,
        blocked_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        blocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        unblocked_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        unblocked_at TIMESTAMPTZ NULL,
        reason TEXT NOT NULL DEFAULT ''
      )
    `;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS communication_blocked_numbers_active_unique_idx ON communication_blocked_numbers (phone_number_e164) WHERE unblocked_at IS NULL`;
    await sql`CREATE INDEX IF NOT EXISTS communication_blocked_numbers_history_idx ON communication_blocked_numbers (blocked_at DESC)`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_threads (
        id BIGSERIAL PRIMARY KEY,
        inbox_id BIGINT NOT NULL REFERENCES communication_inboxes(id) ON DELETE CASCADE,
        contact_id BIGINT NOT NULL REFERENCES communication_contacts(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'open',
        assigned_to_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        assigned_team_key TEXT NULL,
        last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_inbound_at TIMESTAMPTZ NULL,
        last_outbound_at TIMESTAMPTZ NULL,
        last_preview TEXT NULL,
        unread_count INTEGER NOT NULL DEFAULT 0,
        is_unresponded BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (status IN ('open', 'closed', 'archived')),
        UNIQUE (inbox_id, contact_id)
      )
    `;

    await sql`ALTER TABLE communication_threads ADD COLUMN IF NOT EXISTS assigned_to_user_id BIGINT`;
    await sql`ALTER TABLE communication_threads ADD COLUMN IF NOT EXISTS assigned_team_key TEXT`;
    await sql`ALTER TABLE communication_threads ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_threads ADD COLUMN IF NOT EXISTS last_inbound_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_threads ADD COLUMN IF NOT EXISTS last_outbound_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_threads ADD COLUMN IF NOT EXISTS last_preview TEXT`;
    await sql`ALTER TABLE communication_threads ADD COLUMN IF NOT EXISTS unread_count INTEGER`;
    await sql`ALTER TABLE communication_threads ADD COLUMN IF NOT EXISTS is_unresponded BOOLEAN`;
    await sql`ALTER TABLE communication_threads ALTER COLUMN status SET DEFAULT 'open'`;
    await sql`ALTER TABLE communication_threads ALTER COLUMN unread_count SET DEFAULT 0`;
    await sql`ALTER TABLE communication_threads ALTER COLUMN is_unresponded SET DEFAULT FALSE`;
    await sql`UPDATE communication_threads SET status = COALESCE(status, 'open')`;
    await sql`UPDATE communication_threads SET unread_count = COALESCE(unread_count, 0)`;
    await sql`UPDATE communication_threads SET is_unresponded = COALESCE(is_unresponded, FALSE)`;
    await sql`UPDATE communication_threads SET last_activity_at = COALESCE(last_activity_at, updated_at, created_at, NOW())`;

    await sql`
      CREATE INDEX IF NOT EXISTS communication_threads_status_activity_idx
      ON communication_threads (status, last_activity_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_threads_unread_idx
      ON communication_threads (unread_count DESC, last_activity_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_threads_unresponded_idx
      ON communication_threads (is_unresponded, last_activity_at DESC)
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS communication_thread_members (
        thread_id BIGINT NOT NULL REFERENCES communication_threads(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        can_read BOOLEAN NOT NULL DEFAULT TRUE,
        can_write BOOLEAN NOT NULL DEFAULT TRUE,
        added_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_viewed_at TIMESTAMPTZ NULL,
        PRIMARY KEY (thread_id,user_id)
      )
    `;
    await sql`ALTER TABLE communication_thread_members ADD COLUMN IF NOT EXISTS last_viewed_at TIMESTAMPTZ`;
    await sql`CREATE INDEX IF NOT EXISTS communication_thread_members_user_idx ON communication_thread_members (user_id,thread_id)`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_teams (
        id BIGSERIAL PRIMARY KEY,
        team_key TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        emoji TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS communication_team_members (
        team_id BIGINT NOT NULL REFERENCES communication_teams(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (team_id,user_id)
      )
    `;


    await sql`
      CREATE TABLE IF NOT EXISTS communication_messages (
        id BIGSERIAL PRIMARY KEY,
        thread_id BIGINT NOT NULL REFERENCES communication_threads(id) ON DELETE CASCADE,
        contact_id BIGINT NOT NULL REFERENCES communication_contacts(id) ON DELETE CASCADE,
        inbox_id BIGINT NOT NULL REFERENCES communication_inboxes(id) ON DELETE CASCADE,
        direction TEXT NOT NULL,
        channel TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL,
        external_message_id TEXT NULL,
        author_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        attachments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (direction IN ('inbound', 'outbound', 'internal', 'system')),
        CHECK (channel IN ('sms', 'manual', 'note', 'system')),
        CHECK (status IN ('draft', 'queued', 'sent', 'delivered', 'failed', 'read', 'logged'))
      )
    `;

    await sql`ALTER TABLE communication_messages ADD COLUMN IF NOT EXISTS external_message_id TEXT`;
    await sql`ALTER TABLE communication_messages ADD COLUMN IF NOT EXISTS author_user_id BIGINT`;
    await sql`ALTER TABLE communication_messages ADD COLUMN IF NOT EXISTS attachments_json JSONB`;
    await sql`ALTER TABLE communication_messages ALTER COLUMN attachments_json SET DEFAULT '[]'::jsonb`;
    await sql`UPDATE communication_messages SET attachments_json = COALESCE(attachments_json, '[]'::jsonb)`;

    await sql`
      CREATE INDEX IF NOT EXISTS communication_messages_thread_created_idx
      ON communication_messages (thread_id, created_at ASC)
    `;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_messages_external_unique_idx
      ON communication_messages (inbox_id, external_message_id)
      WHERE external_message_id IS NOT NULL
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_calls (
        id BIGSERIAL PRIMARY KEY,
        thread_id BIGINT NOT NULL REFERENCES communication_threads(id) ON DELETE CASCADE,
        contact_id BIGINT NOT NULL REFERENCES communication_contacts(id) ON DELETE CASCADE,
        inbox_id BIGINT NOT NULL REFERENCES communication_inboxes(id) ON DELETE CASCADE,
        direction TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TIMESTAMPTZ NULL,
        ended_at TIMESTAMPTZ NULL,
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        from_number_e164 TEXT NULL,
        to_number_e164 TEXT NULL,
        recording_url TEXT NULL,
        recording_status TEXT NULL,
        transcript_status TEXT NULL,
        summary_status TEXT NULL,
        processing_error TEXT NULL,
        transcript_text TEXT NULL,
        summary_text TEXT NULL,
        next_steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        call_type TEXT NOT NULL DEFAULT 'call',
        transcript_segments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        intelligence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        assigned_to_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        assigned_team_key TEXT NULL,
        callback_status TEXT NOT NULL DEFAULT 'none',
        callback_due_at TIMESTAMPTZ NULL,
        callback_resolved_at TIMESTAMPTZ NULL,
        callback_resolved_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        recording_expires_at TIMESTAMPTZ NULL,
        recording_deleted_at TIMESTAMPTZ NULL,
        external_call_id TEXT NULL,
        initiated_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (direction IN ('inbound', 'outbound')),
        CHECK (status IN ('ringing', 'answered', 'missed', 'ended', 'failed', 'logged'))
      )
    `;

    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS transcript_text TEXT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS summary_text TEXT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS next_steps_json JSONB`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS external_call_id TEXT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS initiated_by_user_id BIGINT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS recording_status TEXT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS transcript_status TEXT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS summary_status TEXT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS processing_error TEXT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS call_type TEXT NOT NULL DEFAULT 'call'`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS transcript_segments_json JSONB NOT NULL DEFAULT '[]'::jsonb`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS intelligence_json JSONB NOT NULL DEFAULT '{}'::jsonb`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS tags_json JSONB NOT NULL DEFAULT '[]'::jsonb`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS assigned_to_user_id BIGINT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS assigned_team_key TEXT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS callback_status TEXT NOT NULL DEFAULT 'none'`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS callback_due_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS callback_resolved_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS callback_resolved_by_user_id BIGINT`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS recording_expires_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_calls ADD COLUMN IF NOT EXISTS recording_deleted_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_calls ALTER COLUMN duration_seconds SET DEFAULT 0`;
    await sql`ALTER TABLE communication_calls ALTER COLUMN next_steps_json SET DEFAULT '[]'::jsonb`;
    await sql`UPDATE communication_calls SET duration_seconds = COALESCE(duration_seconds, 0)`;
    await sql`UPDATE communication_calls SET next_steps_json = COALESCE(next_steps_json, '[]'::jsonb)`;
    await sql`UPDATE communication_calls SET transcript_segments_json = COALESCE(transcript_segments_json, '[]'::jsonb), intelligence_json = COALESCE(intelligence_json, '{}'::jsonb), tags_json = COALESCE(tags_json, '[]'::jsonb), callback_status = COALESCE(callback_status, 'none'), call_type = COALESCE(call_type, 'call')`;

    await sql`
      CREATE INDEX IF NOT EXISTS communication_calls_thread_created_idx
      ON communication_calls (thread_id, created_at ASC)
    `;
    await sql`CREATE INDEX IF NOT EXISTS communication_calls_callback_idx ON communication_calls (callback_status, callback_due_at)`;
    await sql`CREATE INDEX IF NOT EXISTS communication_calls_assignee_idx ON communication_calls (assigned_to_user_id, created_at DESC)`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_call_tag_definitions (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT 'slate',
        description TEXT NULL,
        detection_prompt TEXT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS communication_call_tag_name_unique_idx ON communication_call_tag_definitions (lower(name))`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_call_comments (
        id BIGSERIAL PRIMARY KEY,
        call_id BIGINT NOT NULL REFERENCES communication_calls(id) ON DELETE CASCADE,
        thread_id BIGINT NOT NULL REFERENCES communication_threads(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        author_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        mentioned_user_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS communication_call_comments_call_idx ON communication_call_comments (call_id, created_at ASC)`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_follow_up_tasks (
        id BIGSERIAL PRIMARY KEY,
        thread_id BIGINT NOT NULL REFERENCES communication_threads(id) ON DELETE CASCADE,
        call_id BIGINT NULL REFERENCES communication_calls(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        owner_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        due_at TIMESTAMPTZ NULL,
        completed_at TIMESTAMPTZ NULL,
        completed_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        created_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS communication_follow_up_tasks_due_idx ON communication_follow_up_tasks (status, due_at)`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_voicemail_greetings (
        id BIGSERIAL PRIMARY KEY,
        inbox_id BIGINT NOT NULL REFERENCES communication_inboxes(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        object_key TEXT NOT NULL,
        content_type TEXT NOT NULL DEFAULT 'audio/mpeg',
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT FALSE,
        created_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS communication_voicemail_greetings_inbox_idx ON communication_voicemail_greetings (inbox_id, created_at DESC)`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_notifications (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NULL,
        thread_id BIGINT NULL REFERENCES communication_threads(id) ON DELETE CASCADE,
        call_id BIGINT NULL REFERENCES communication_calls(id) ON DELETE CASCADE,
        read_at TIMESTAMPTZ NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS communication_notifications_user_idx ON communication_notifications (user_id, read_at, created_at DESC)`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_report_schedules (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        cadence TEXT NOT NULL DEFAULT 'weekly',
        recipients_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        filters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        next_run_at TIMESTAMPTZ NULL,
        last_sent_at TIMESTAMPTZ NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_provider_balance_snapshots (
        id BIGSERIAL PRIMARY KEY,
        provider TEXT NOT NULL,
        balance NUMERIC(14,4) NULL,
        currency TEXT NOT NULL DEFAULT 'USD',
        spend_today NUMERIC(14,4) NULL,
        spend_period NUMERIC(14,4) NULL,
        period_start TIMESTAMPTZ NULL,
        usage_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        low_balance_notified_at TIMESTAMPTZ NULL,
        captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS communication_provider_balance_idx ON communication_provider_balance_snapshots (provider, captured_at DESC)`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_notes (
        id BIGSERIAL PRIMARY KEY,
        contact_id BIGINT NOT NULL REFERENCES communication_contacts(id) ON DELETE CASCADE,
        thread_id BIGINT NULL REFERENCES communication_threads(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        author_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        attachments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`ALTER TABLE communication_notes ADD COLUMN IF NOT EXISTS attachments_json JSONB`;
    await sql`ALTER TABLE communication_notes ALTER COLUMN attachments_json SET DEFAULT '[]'::jsonb`;
    await sql`UPDATE communication_notes SET attachments_json = COALESCE(attachments_json, '[]'::jsonb)`;

    await sql`
      CREATE INDEX IF NOT EXISTS communication_notes_contact_created_idx
      ON communication_notes (contact_id, created_at DESC)
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_activity (
        id BIGSERIAL PRIMARY KEY,
        type TEXT NOT NULL,
        actor_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        contact_id BIGINT NULL REFERENCES communication_contacts(id) ON DELETE CASCADE,
        thread_id BIGINT NULL REFERENCES communication_threads(id) ON DELETE CASCADE,
        message_id BIGINT NULL REFERENCES communication_messages(id) ON DELETE SET NULL,
        call_id BIGINT NULL REFERENCES communication_calls(id) ON DELETE SET NULL,
        metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`ALTER TABLE communication_activity ADD COLUMN IF NOT EXISTS metadata_json JSONB`;
    await sql`ALTER TABLE communication_activity ALTER COLUMN metadata_json SET DEFAULT '{}'::jsonb`;
    await sql`UPDATE communication_activity SET metadata_json = COALESCE(metadata_json, '{}'::jsonb)`;

    await sql`
      CREATE INDEX IF NOT EXISTS communication_activity_created_idx
      ON communication_activity (created_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_activity_thread_idx
      ON communication_activity (thread_id, created_at DESC)
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_provider_sync_state (
        provider_key TEXT PRIMARY KEY,
        last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`ALTER TABLE communication_provider_sync_state ADD COLUMN IF NOT EXISTS metadata_json JSONB`;
    await sql`ALTER TABLE communication_provider_sync_state ALTER COLUMN metadata_json SET DEFAULT '{}'::jsonb`;
    await sql`UPDATE communication_provider_sync_state SET metadata_json = COALESCE(metadata_json, '{}'::jsonb)`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_call_sessions (
        id BIGSERIAL PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'usatii',
        inbox_id BIGINT NULL REFERENCES communication_inboxes(id) ON DELETE SET NULL,
        phone_number_id TEXT NULL,
        department_key TEXT NULL,
        thread_id BIGINT NULL REFERENCES communication_threads(id) ON DELETE SET NULL,
        contact_id BIGINT NULL REFERENCES communication_contacts(id) ON DELETE SET NULL,
        call_record_id BIGINT NULL REFERENCES communication_calls(id) ON DELETE SET NULL,
        provider TEXT NOT NULL DEFAULT 'asterisk',
        provider_call_id TEXT NULL,
        external_call_id TEXT NULL,
        pbx_channel_id TEXT NULL,
        bridge_id TEXT NULL,
        direction TEXT NOT NULL DEFAULT 'inbound',
        status TEXT NOT NULL DEFAULT 'created',
        from_number TEXT NULL,
        to_number TEXT NULL,
        caller_display_name TEXT NULL,
        answered_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        answered_from_device_id BIGINT NULL,
        answered_from_surface TEXT NULL,
        accepted_at TIMESTAMPTZ NULL,
        answered_at TIMESTAMPTZ NULL,
        bridged_at TIMESTAMPTZ NULL,
        ended_at TIMESTAMPTZ NULL,
        missed_at TIMESTAMPTZ NULL,
        failed_at TIMESTAMPTZ NULL,
        failure_reason TEXT NULL,
        recording_status TEXT NULL,
        recording_url TEXT NULL,
        transcript_status TEXT NULL,
        summary_status TEXT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS workspace_id TEXT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS phone_number_id TEXT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS department_key TEXT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS call_record_id BIGINT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS provider_call_id TEXT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS pbx_channel_id TEXT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS bridge_id TEXT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS caller_display_name TEXT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS answered_by_user_id BIGINT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS answered_from_device_id BIGINT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS answered_from_surface TEXT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS answered_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS bridged_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS missed_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS failed_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS failure_reason TEXT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS transcript_status TEXT`;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS summary_status TEXT`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_call_processing_jobs (
        id BIGSERIAL PRIMARY KEY,
        call_session_id BIGINT NOT NULL REFERENCES communication_call_sessions(id) ON DELETE CASCADE,
        call_id BIGINT NULL REFERENCES communication_calls(id) ON DELETE CASCADE,
        object_key TEXT NOT NULL,
        audio_format TEXT NOT NULL DEFAULT 'wav',
        status TEXT NOT NULL DEFAULT 'queued',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NULL,
        available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        locked_at TIMESTAMPTZ NULL,
        completed_at TIMESTAMPTZ NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (call_session_id, object_key)
      )
    `;
    await sql`ALTER TABLE communication_call_sessions ADD COLUMN IF NOT EXISTS version INTEGER`;
    await sql`ALTER TABLE communication_call_sessions ALTER COLUMN workspace_id SET DEFAULT 'usatii'`;
    await sql`ALTER TABLE communication_call_sessions ALTER COLUMN provider SET DEFAULT 'asterisk'`;
    await sql`ALTER TABLE communication_call_sessions ALTER COLUMN status SET DEFAULT 'created'`;
    await sql`ALTER TABLE communication_call_sessions ALTER COLUMN direction SET DEFAULT 'inbound'`;
    await sql`ALTER TABLE communication_call_sessions ALTER COLUMN version SET DEFAULT 1`;
    await sql`UPDATE communication_call_sessions SET workspace_id = COALESCE(workspace_id, 'usatii')`;
    await sql`UPDATE communication_call_sessions SET version = COALESCE(version, 1)`;

    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_call_sessions_external_unique_idx
      ON communication_call_sessions (provider, external_call_id)
      WHERE external_call_id IS NOT NULL AND external_call_id <> ''
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_call_sessions_workspace_status_idx
      ON communication_call_sessions (workspace_id, status, updated_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_call_sessions_inbox_status_idx
      ON communication_call_sessions (inbox_id, status, updated_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_call_sessions_thread_status_idx
      ON communication_call_sessions (thread_id, status, updated_at DESC)
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_mobile_devices (
        id BIGSERIAL PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'usatii',
        user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        platform TEXT NOT NULL DEFAULT 'ios',
        app_install_id TEXT NOT NULL,
        device_name TEXT NULL,
        system_version TEXT NULL,
        app_version TEXT NULL,
        apns_token TEXT NULL,
        voip_push_token TEXT NULL,
        token_environment TEXT NOT NULL DEFAULT 'sandbox',
        callback_number TEXT NULL,
        media_mode TEXT NOT NULL DEFAULT 'notification_only',
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        revoked_at TIMESTAMPTZ NULL
      )
    `;
    await sql`ALTER TABLE communication_mobile_devices ADD COLUMN IF NOT EXISTS workspace_id TEXT`;
    await sql`ALTER TABLE communication_mobile_devices ADD COLUMN IF NOT EXISTS voip_push_token TEXT`;
    await sql`ALTER TABLE communication_mobile_devices ADD COLUMN IF NOT EXISTS token_environment TEXT`;
    await sql`ALTER TABLE communication_mobile_devices ADD COLUMN IF NOT EXISTS callback_number TEXT`;
    await sql`ALTER TABLE communication_mobile_devices ADD COLUMN IF NOT EXISTS media_mode TEXT NOT NULL DEFAULT 'notification_only'`;
    await sql`ALTER TABLE communication_mobile_devices ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_mobile_devices ALTER COLUMN workspace_id SET DEFAULT 'usatii'`;
    await sql`ALTER TABLE communication_mobile_devices ALTER COLUMN token_environment SET DEFAULT 'sandbox'`;
    await sql`UPDATE communication_mobile_devices SET workspace_id = COALESCE(workspace_id, 'usatii')`;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_mobile_devices_install_unique_idx
      ON communication_mobile_devices (app_install_id)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_mobile_devices_user_active_idx
      ON communication_mobile_devices (user_id, is_active, last_seen_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_mobile_devices_voip_token_idx
      ON communication_mobile_devices (voip_push_token)
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_softphone_registrations (
        id BIGSERIAL PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'usatii',
        user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        device_id BIGINT NULL REFERENCES communication_mobile_devices(id) ON DELETE CASCADE,
        extension_id TEXT NULL,
        extension_number TEXT NULL,
        surface TEXT NOT NULL DEFAULT 'mobile',
        presence_status TEXT NOT NULL DEFAULT 'offline',
        registered_at TIMESTAMPTZ NULL,
        last_heartbeat_at TIMESTAMPTZ NULL,
        current_call_session_id BIGINT NULL REFERENCES communication_call_sessions(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`ALTER TABLE communication_softphone_registrations ADD COLUMN IF NOT EXISTS workspace_id TEXT`;
    await sql`ALTER TABLE communication_softphone_registrations ADD COLUMN IF NOT EXISTS extension_id TEXT`;
    await sql`ALTER TABLE communication_softphone_registrations ADD COLUMN IF NOT EXISTS extension_number TEXT`;
    await sql`ALTER TABLE communication_softphone_registrations ADD COLUMN IF NOT EXISTS current_call_session_id BIGINT`;
    await sql`ALTER TABLE communication_softphone_registrations ALTER COLUMN workspace_id SET DEFAULT 'usatii'`;
    await sql`UPDATE communication_softphone_registrations SET workspace_id = COALESCE(workspace_id, 'usatii')`;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_softphone_registrations_unique_idx
      ON communication_softphone_registrations (user_id, COALESCE(device_id, 0), surface)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_softphone_registrations_presence_idx
      ON communication_softphone_registrations (presence_status, last_heartbeat_at DESC)
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS communication_user_preferences (
        user_id BIGINT PRIMARY KEY REFERENCES portal_users(id) ON DELETE CASCADE,
        availability_status TEXT NOT NULL DEFAULT 'available',
        notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        custom_status_text TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (availability_status IN ('available','away','dnd'))
      )
    `;
    await sql`ALTER TABLE communication_user_preferences ADD COLUMN IF NOT EXISTS custom_status_text TEXT NOT NULL DEFAULT ''`;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_web_push_subscriptions (
        id BIGSERIAL PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'usatii',
        user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL,
        auth_key TEXT NOT NULL,
        p256dh_key TEXT NOT NULL,
        user_agent TEXT NULL,
        extension_id TEXT NULL,
        extension_number TEXT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        revoked_at TIMESTAMPTZ NULL
      )
    `;
    await sql`ALTER TABLE communication_web_push_subscriptions ADD COLUMN IF NOT EXISTS workspace_id TEXT`;
    await sql`ALTER TABLE communication_web_push_subscriptions ADD COLUMN IF NOT EXISTS user_agent TEXT`;
    await sql`ALTER TABLE communication_web_push_subscriptions ADD COLUMN IF NOT EXISTS extension_id TEXT`;
    await sql`ALTER TABLE communication_web_push_subscriptions ADD COLUMN IF NOT EXISTS extension_number TEXT`;
    await sql`ALTER TABLE communication_web_push_subscriptions ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ`;
    await sql`ALTER TABLE communication_web_push_subscriptions ALTER COLUMN workspace_id SET DEFAULT 'usatii'`;
    await sql`UPDATE communication_web_push_subscriptions SET workspace_id = COALESCE(workspace_id, 'usatii')`;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_web_push_subscriptions_endpoint_unique_idx
      ON communication_web_push_subscriptions (endpoint)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_web_push_subscriptions_user_active_idx
      ON communication_web_push_subscriptions (user_id, is_active, last_seen_at DESC)
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_call_ring_attempts (
        id BIGSERIAL PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'usatii',
        call_session_id BIGINT NOT NULL REFERENCES communication_call_sessions(id) ON DELETE CASCADE,
        user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        device_id BIGINT NULL REFERENCES communication_mobile_devices(id) ON DELETE SET NULL,
        extension_id TEXT NULL,
        extension_number TEXT NULL,
        surface TEXT NOT NULL DEFAULT 'mobile',
        status TEXT NOT NULL DEFAULT 'pending',
        push_sent_at TIMESTAMPTZ NULL,
        displayed_at TIMESTAMPTZ NULL,
        accepted_at TIMESTAMPTZ NULL,
        answered_at TIMESTAMPTZ NULL,
        declined_at TIMESTAMPTZ NULL,
        cancelled_at TIMESTAMPTZ NULL,
        timed_out_at TIMESTAMPTZ NULL,
        failed_at TIMESTAMPTZ NULL,
        failure_reason TEXT NULL,
        metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`ALTER TABLE communication_call_ring_attempts ADD COLUMN IF NOT EXISTS metadata_json JSONB`;
    await sql`ALTER TABLE communication_call_ring_attempts ALTER COLUMN metadata_json SET DEFAULT '{}'::jsonb`;
    await sql`UPDATE communication_call_ring_attempts SET metadata_json = COALESCE(metadata_json, '{}'::jsonb)`;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_call_ring_attempts_session_status_idx
      ON communication_call_ring_attempts (call_session_id, status, updated_at DESC)
    `;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_call_ring_attempts_winning_idx
      ON communication_call_ring_attempts (call_session_id)
      WHERE status IN ('accepted', 'answered')
    `;

    await sql`
      CREATE TABLE IF NOT EXISTS communication_call_events (
        id BIGSERIAL PRIMARY KEY,
        event_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT 'usatii',
        inbox_id BIGINT NULL REFERENCES communication_inboxes(id) ON DELETE SET NULL,
        phone_number_id TEXT NULL,
        thread_id BIGINT NULL REFERENCES communication_threads(id) ON DELETE SET NULL,
        call_session_id BIGINT NOT NULL REFERENCES communication_call_sessions(id) ON DELETE CASCADE,
        call_version INTEGER NOT NULL DEFAULT 1,
        event_type TEXT NOT NULL,
        actor_type TEXT NOT NULL DEFAULT 'system',
        actor_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
        surface TEXT NOT NULL DEFAULT 'system',
        device_id BIGINT NULL REFERENCES communication_mobile_devices(id) ON DELETE SET NULL,
        provider_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS communication_call_events_event_unique_idx
      ON communication_call_events (event_id)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_call_events_session_occurred_idx
      ON communication_call_events (call_session_id, occurred_at ASC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS communication_call_events_scope_idx
      ON communication_call_events (workspace_id, inbox_id, occurred_at DESC)
    `;

    await markRuntimeSchemaCurrent(
      sql,
      "communications",
      COMMUNICATIONS_SCHEMA_VERSION,
    );
    schemaReady = true;
    await ensureDefaultInbox();
  })().catch((error) => {
    schemaReady = false;
    schemaReadyPromise = null;
    throw error;
  });

  await schemaReadyPromise;
}

export async function verifyCommunicationsSchemaReadiness() {
  const rows = await getSqlClient()`
    SELECT
      to_regclass('public.communication_voicemail_greetings') IS NOT NULL AS has_voicemail_greetings,
      to_regclass('public.communication_call_comments') IS NOT NULL AS has_call_comments,
      to_regclass('public.communication_follow_up_tasks') IS NOT NULL AS has_follow_up_tasks,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='communication_threads' AND column_name='assigned_team_key') AS has_thread_team,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='communication_calls' AND column_name='transcript_segments_json') AS has_transcript_segments,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='communication_calls' AND column_name='assigned_team_key') AS has_call_team,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='communication_calls' AND column_name='callback_status') AS has_callback_status,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='communication_inboxes' AND column_name='call_settings_json') AS has_call_settings
  `;
  const readiness = rows[0] || {};
  const missing = Object.entries(readiness).filter(([, present]) => !present).map(([name]) => name);
  if (missing.length) throw new Error(`Communications schema is incomplete: ${missing.join(", ")}`);
  return readiness;
}

export async function ensureDefaultInbox() {
  await ensureCommunicationsSchema();

  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      name,
      emoji,
      phone_number,
      phone_number_e164,
      provider,
      provider_external_id,
      assigned_user_ids_json,
      call_settings_json,
      is_default,
      created_at,
      updated_at
    FROM communication_inboxes
    ORDER BY is_default DESC, id ASC
    LIMIT 1
  `;

  if (rows[0]?.id) {
    const inbox = mapInbox(rows[0]);
    const providerState = resolveCommunicationsProvider();
    const defaultProvider =
      providerState.providerName || DEFAULT_COMMUNICATIONS_PROVIDER;
    const shouldUseDefaultProvider =
      inbox.provider === "manual" && defaultProvider !== "manual";
    const shouldMarkDefault = !inbox.isDefault;

    if (!shouldUseDefaultProvider && !shouldMarkDefault) {
      return inbox;
    }

    const updatedRows = await sql`
      UPDATE communication_inboxes
      SET
        provider = ${shouldUseDefaultProvider ? defaultProvider : inbox.provider},
        is_default = TRUE,
        updated_at = NOW()
      WHERE id = ${inbox.id}
      RETURNING
        id,
        name,
        emoji,
        phone_number,
        phone_number_e164,
        provider,
        provider_external_id,
        assigned_user_ids_json,
        call_settings_json,
        is_default,
        created_at,
        updated_at
    `;

    return mapInbox(updatedRows[0]);
  }

  const providerState = resolveCommunicationsProvider();
  const phoneRecord = normalizePhoneRecord(providerState.defaultPhoneNumber);
  const inserted = await sql`
    INSERT INTO communication_inboxes (
      name,
      emoji,
      phone_number,
      phone_number_e164,
      provider,
      is_default
    )
    VALUES (
      ${providerState.defaultInboxName},
      ${"👍"},
      ${phoneRecord.phone || providerState.defaultPhoneNumber},
      ${phoneRecord.phoneE164 || normalizePhoneToE164(providerState.defaultPhoneNumber)},
      ${providerState.providerName || DEFAULT_COMMUNICATIONS_PROVIDER},
      TRUE
    )
    RETURNING
      id,
      name,
      emoji,
      phone_number,
      phone_number_e164,
      provider,
      provider_external_id,
      assigned_user_ids_json,
      call_settings_json,
      is_default,
      created_at,
      updated_at
  `;

  return mapInbox(inserted[0]);
}

export async function listInboxes() {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      name,
      emoji,
      phone_number,
      phone_number_e164,
      provider,
      provider_external_id,
      assigned_user_ids_json,
      call_settings_json,
      is_default,
      created_at,
      updated_at
    FROM communication_inboxes
    ORDER BY is_default DESC, name ASC, id ASC
  `;

  return rows.map(mapInbox).filter(Boolean);
}

export async function getInboxById(inboxId) {
  const normalizedInboxId = String(inboxId || "").trim();
  if (!normalizedInboxId || !isBigIntId(normalizedInboxId)) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      name,
      emoji,
      phone_number,
      phone_number_e164,
      provider,
      provider_external_id,
      assigned_user_ids_json,
      call_settings_json,
      is_default,
      created_at,
      updated_at
    FROM communication_inboxes
    WHERE id = ${normalizedInboxId}
    LIMIT 1
  `;

  return mapInbox(rows[0]);
}

export async function updateInbox({ inboxId, patch = {} } = {}) {
  const normalizedInboxId = String(inboxId || "").trim();
  if (!normalizedInboxId || !isBigIntId(normalizedInboxId)) {
    throw new Error("Inbox id is required.");
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  const currentRows = await sql`
    SELECT
      id,
      name,
      emoji,
      phone_number,
      phone_number_e164,
      provider,
      provider_external_id,
      assigned_user_ids_json,
      call_settings_json,
      is_default,
      created_at,
      updated_at
    FROM communication_inboxes
    WHERE id = ${normalizedInboxId}
    LIMIT 1
  `;

  const existing = mapInbox(currentRows[0]);
  if (!existing) {
    const error = new Error("Inbox not found.");
    error.code = "INBOX_NOT_FOUND";
    throw error;
  }

  const name =
    normalizeText(patch?.name ?? existing.name, 140) || existing.name;
  const emoji =
    normalizeText(patch?.emoji ?? existing.emoji, 6) || existing.emoji || "👍";
  const phoneRecord = normalizePhoneRecord(
    patch?.phoneNumber ?? existing.phoneNumber,
  );
  const requestedProvider =
    normalizeText(patch?.provider ?? existing.provider, 80) ||
    existing.provider ||
    DEFAULT_COMMUNICATIONS_PROVIDER;
  const provider = resolveProviderByName(requestedProvider).id;
  const protectedVoiceDid = normalizePhoneToE164(process.env.COMMUNICATIONS_DEFAULT_PHONE_NUMBER || "");
  if (provider === "voipms" && phoneRecord.phoneE164 && phoneRecord.phoneE164 === protectedVoiceDid) {
    const error = new Error("The primary Asterisk voice DID cannot be assigned to a text inbox.");
    error.code = "VOICE_DID_PROTECTED";
    throw error;
  }
  const assignedUserIds = Array.from(new Set((Array.isArray(patch?.assignedUserIds) ? patch.assignedUserIds : existing.assignedUserIds || []).map(String).filter((id) => /^\d+$/.test(id))));
  const callSettings = patch?.callSettings && typeof patch.callSettings === "object"
    ? patch.callSettings
    : existing.callSettings || {};

  const rows = await sql`
    UPDATE communication_inboxes
    SET
      name = ${name},
      emoji = ${emoji},
      phone_number = ${phoneRecord.phone || null},
      phone_number_e164 = ${phoneRecord.phoneE164 || null},
      provider = ${provider},
      assigned_user_ids_json = ${JSON.stringify(assignedUserIds)}::jsonb,
      call_settings_json = ${JSON.stringify(callSettings)}::jsonb,
      updated_at = NOW()
    WHERE id = ${normalizedInboxId}
    RETURNING
      id,
      name,
      emoji,
      phone_number,
      phone_number_e164,
      provider,
      provider_external_id,
      assigned_user_ids_json,
      call_settings_json,
      is_default,
      created_at,
      updated_at
  `;

  return mapInbox(rows[0]);
}

export async function createInbox({ name, emoji = "📥", phoneNumber = "", provider = DEFAULT_COMMUNICATIONS_PROVIDER, assignedUserIds = [] } = {}) {
  const normalizedName = normalizeText(name, 140);
  if (!normalizedName) throw new Error("Inbox name is required.");
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const phoneRecord = normalizePhoneRecord(phoneNumber);
  const resolvedProvider = resolveProviderByName(provider).id;
  const protectedVoiceDid = normalizePhoneToE164(process.env.COMMUNICATIONS_DEFAULT_PHONE_NUMBER || "");
  if (resolvedProvider === "voipms" && phoneRecord.phoneE164 && phoneRecord.phoneE164 === protectedVoiceDid) {
    const error = new Error("The primary Asterisk voice DID cannot be assigned to a text inbox.");
    error.code = "VOICE_DID_PROTECTED";
    throw error;
  }
  const rows = await sql`
    INSERT INTO communication_inboxes (name, emoji, phone_number, phone_number_e164, provider, assigned_user_ids_json, is_default)
    VALUES (${normalizedName}, ${normalizeText(emoji, 6) || "📥"}, ${phoneRecord.phone || null}, ${phoneRecord.phoneE164 || null}, ${resolvedProvider}, ${JSON.stringify(Array.from(new Set((Array.isArray(assignedUserIds) ? assignedUserIds : []).map(String).filter((id) => /^\d+$/.test(id)))))}::jsonb, FALSE)
    RETURNING id, name, emoji, phone_number, phone_number_e164, provider, provider_external_id, assigned_user_ids_json, call_settings_json, is_default, created_at, updated_at
  `;
  return mapInbox(rows[0]);
}

export async function deleteInbox(inboxId) {
  const normalizedInboxId = String(inboxId || "").trim();
  if (!isBigIntId(normalizedInboxId)) throw new Error("Inbox id is required.");
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`SELECT id, is_default FROM communication_inboxes WHERE id = ${normalizedInboxId} LIMIT 1`;
  if (!rows[0]) { const error = new Error("Inbox not found."); error.code = "INBOX_NOT_FOUND"; throw error; }
  if (rows[0].is_default) { const error = new Error("The default inbox cannot be deleted."); error.code = "DEFAULT_INBOX"; throw error; }
  const usage = await sql`
    SELECT
      (SELECT COUNT(*) FROM communication_threads WHERE inbox_id = ${normalizedInboxId})::int AS threads,
      (SELECT COUNT(*) FROM communication_messages WHERE inbox_id = ${normalizedInboxId})::int AS messages,
      (SELECT COUNT(*) FROM communication_calls WHERE inbox_id = ${normalizedInboxId})::int AS calls
  `;
  if (Number(usage[0]?.threads || 0) + Number(usage[0]?.messages || 0) + Number(usage[0]?.calls || 0) > 0) {
    const error = new Error("Move or remove this inbox's conversations before deleting it."); error.code = "INBOX_IN_USE"; throw error;
  }
  await sql`DELETE FROM communication_inboxes WHERE id = ${normalizedInboxId}`;
  return true;
}

export async function getDefaultInbox() {
  await ensureDefaultInbox();
  const inboxes = await listInboxes();
  return inboxes.find((inbox) => inbox.isDefault) || inboxes[0] || null;
}

export async function listTeamMembers() {
  const staff = await listActiveStaffUsers();
  return staff.map((item) => ({
    id: String(item.id),
    name: item.name,
    email: item.email,
    role: item.role,
    status: item.status,
    isOwner: Boolean(item.isOwner),
    profilePhotoUrl: item.profilePhotoUrl || "",
  }));
}

export async function listCommunicationTeams() {
  await ensureCommunicationsSchema();
  const rows = await getSqlClient()`
    SELECT team.id,team.team_key,team.name,team.emoji,team.sort_order,
      COALESCE(JSON_AGG(JSON_BUILD_OBJECT(
        'id',staff.id::text,
        'name',staff.name,
        'email',staff.email,
        'role',staff.role,
        'status',staff.status,
        'isOwner',staff.role = 'admin' AND lower(staff.email) = ${String(process.env.PORTAL_OWNER_EMAIL || '').trim().toLowerCase()},
        'profilePhotoUrl',staff.profile_photo_url
      ) ORDER BY staff.name) FILTER (WHERE staff.id IS NOT NULL),'[]'::json)::json AS members
    FROM communication_teams team
    LEFT JOIN communication_team_members membership ON membership.team_id=team.id
    LEFT JOIN usatii_staff_directory staff ON staff.id=membership.user_id AND staff.status='active'
    GROUP BY team.id,team.team_key,team.name,team.emoji,team.sort_order
    ORDER BY team.sort_order,team.name
  `;
  return rows.map((row)=>({
    id:String(row.id),
    key:row.team_key,
    name:row.name,
    emoji:row.emoji||"",
    members:Array.isArray(row.members)?row.members:parseJsonSafely(row.members,[]),
  }));
}

export async function blockCommunicationNumber({ contactId=null, phoneNumber="", actorUserId=null, reason="" }={}) {
  await ensureCommunicationsSchema();
  const contact=contactId&&isBigIntId(contactId)?await getContactById(String(contactId)):null;
  const phone=normalizeText(phoneNumber||contact?.phone||"",60);
  const phoneE164=normalizePhoneToE164(phone);
  if(!phoneE164){const error=new Error("A valid phone number is required.");error.code="BLOCKLIST_INVALID_PHONE";throw error;}
  const sql=getSqlClient();
  const rows=await sql`
    INSERT INTO communication_blocked_numbers (contact_id,phone_number,phone_number_e164,blocked_by_user_id,reason)
    VALUES (${contact?.id||null},${phone||phoneE164},${phoneE164},${actorUserId&&isBigIntId(actorUserId)?String(actorUserId):null},${normalizeText(reason,500)})
    ON CONFLICT (phone_number_e164) WHERE unblocked_at IS NULL DO UPDATE SET contact_id=COALESCE(EXCLUDED.contact_id,communication_blocked_numbers.contact_id),blocked_by_user_id=EXCLUDED.blocked_by_user_id,blocked_at=NOW(),reason=EXCLUDED.reason
    RETURNING id
  `;
  if(contact?.id)await sql`UPDATE communication_contacts SET status='blocked',updated_at=NOW() WHERE id=${contact.id}`;
  return rows[0]?String(rows[0].id):null;
}

export async function unblockCommunicationNumber({ blockId, actorUserId=null }={}) {
  if(!isBigIntId(blockId))return null;
  await ensureCommunicationsSchema();
  const sql=getSqlClient();
  const rows=await sql`UPDATE communication_blocked_numbers SET unblocked_at=NOW(),unblocked_by_user_id=${actorUserId&&isBigIntId(actorUserId)?String(actorUserId):null} WHERE id=${String(blockId)} AND unblocked_at IS NULL RETURNING *`;
  if(rows[0]?.contact_id)await sql`UPDATE communication_contacts SET status='active',updated_at=NOW() WHERE id=${String(rows[0].contact_id)} AND status='blocked'`;
  return rows[0]?{id:String(rows[0].id),contactId:rows[0].contact_id?String(rows[0].contact_id):null}:null;
}

export async function listCommunicationBlocklist({ includeHistory=false }={}) {
  await ensureCommunicationsSchema();
  const rows=await getSqlClient()`
    SELECT block.*,contact.name AS contact_name,blocker.name AS blocker_name,blocker.email AS blocker_email,blocker.profile_photo_url AS blocker_profile_photo_url,unblocker.name AS unblocker_name,unblocker.email AS unblocker_email
    FROM communication_blocked_numbers block
    LEFT JOIN communication_contacts contact ON contact.id=block.contact_id
    LEFT JOIN usatii_staff_directory blocker ON blocker.id=block.blocked_by_user_id
    LEFT JOIN usatii_staff_directory unblocker ON unblocker.id=block.unblocked_by_user_id
    WHERE (${Boolean(includeHistory)} OR block.unblocked_at IS NULL)
    ORDER BY block.blocked_at DESC
  `;
  return rows.map((row)=>({id:String(row.id),contactId:row.contact_id?String(row.contact_id):null,contactName:row.contact_name||"Unknown contact",phoneNumber:row.phone_number,phoneNumberE164:row.phone_number_e164,blockedByUserId:row.blocked_by_user_id?String(row.blocked_by_user_id):null,blockedByName:row.blocker_name||row.blocker_email||"Unknown member",blockedByProfilePhotoUrl:row.blocker_profile_photo_url||"",blockedAt:row.blocked_at,reason:row.reason||"",unblockedByName:row.unblocker_name||row.unblocker_email||"",unblockedAt:row.unblocked_at}));
}

export async function isCommunicationNumberBlocked(phoneNumber) {
  const phoneE164=normalizePhoneToE164(phoneNumber);
  if(!phoneE164)return false;
  await ensureCommunicationsSchema();
  const rows=await getSqlClient()`SELECT 1 FROM communication_blocked_numbers WHERE phone_number_e164=${phoneE164} AND unblocked_at IS NULL LIMIT 1`;
  return Boolean(rows[0]);
}

function normalizeAccountPatchInput(patch = {}) {
  return {
    name: normalizeText(patch?.name, 180),
    domain: normalizeText(patch?.domain, 180).toLowerCase(),
    website: normalizeText(patch?.website, 240),
    address: normalizeText(patch?.address, 250),
    notes: normalizeText(patch?.notes, 4000),
  };
}

function normalizeCustomFieldDefinitionInput(patch = {}) {
  let optionsJson = patch?.optionsJson;
  if (typeof optionsJson === "string") {
    optionsJson = parseJsonSafely(optionsJson, []);
  }
  if (!Array.isArray(optionsJson)) {
    optionsJson = String(optionsJson || "")
      .split(/[,\n|]/g)
      .map((entry) => normalizeText(entry, 80))
      .filter(Boolean);
  }

  return {
    key: normalizeFieldKey(patch?.key || patch?.fieldKey || patch?.label || ""),
    label: normalizeText(patch?.label, 180),
    fieldType: normalizeCustomFieldType(patch?.fieldType, "text"),
    optionsJson: optionsJson
      .map((option) => normalizeText(option, 80))
      .filter(Boolean)
      .slice(0, 60),
    isRequired: Boolean(patch?.isRequired),
    isActive: patch?.isActive !== false,
    sortOrder: clampNumber(patch?.sortOrder, {
      min: 0,
      max: 5000,
      fallback: 0,
    }),
  };
}

export async function listContactAccounts() {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      name,
      domain,
      website,
      address,
      notes,
      created_at,
      updated_at
    FROM communication_accounts
    ORDER BY lower(name) ASC, id ASC
  `;
  return rows.map(mapAccount).filter(Boolean);
}

export async function getContactAccountById(accountId) {
  const normalizedAccountId = String(accountId || "").trim();
  if (!normalizedAccountId || !isBigIntId(normalizedAccountId)) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      name,
      domain,
      website,
      address,
      notes,
      created_at,
      updated_at
    FROM communication_accounts
    WHERE id = ${normalizedAccountId}
    LIMIT 1
  `;
  return mapAccount(rows[0]);
}

export async function findContactAccountByName(name) {
  const normalizedName = normalizeText(name, 180);
  if (!normalizedName) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      name,
      domain,
      website,
      address,
      notes,
      created_at,
      updated_at
    FROM communication_accounts
    WHERE lower(name) = lower(${normalizedName})
    LIMIT 1
  `;
  return mapAccount(rows[0]);
}

export async function createContactAccount(patch = {}) {
  const normalized = normalizeAccountPatchInput(patch);
  if (!normalized.name) {
    const error = new Error("Account name is required.");
    error.code = "ACCOUNT_INVALID_PAYLOAD";
    throw error;
  }

  const existing = await findContactAccountByName(normalized.name);
  if (existing) return existing;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO communication_accounts (
      name,
      domain,
      website,
      address,
      notes,
      created_at,
      updated_at
    )
    VALUES (
      ${normalized.name},
      ${normalized.domain || null},
      ${normalized.website || null},
      ${normalized.address || null},
      ${normalized.notes || null},
      NOW(),
      NOW()
    )
    RETURNING
      id,
      name,
      domain,
      website,
      address,
      notes,
      created_at,
      updated_at
  `;

  return mapAccount(rows[0]);
}

export async function findOrCreateContactAccountByName(name) {
  const normalizedName = normalizeText(name, 180);
  if (!normalizedName) return null;
  return createContactAccount({ name: normalizedName });
}

export async function listCustomFieldDefinitions({
  includeInactive = true,
} = {}) {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = includeInactive
    ? await sql`
        SELECT
          id,
          field_key,
          label,
          field_type,
          options_json,
          is_required,
          is_active,
          sort_order,
          created_by_user_id,
          created_at,
          updated_at
        FROM communication_custom_field_definitions
        ORDER BY sort_order ASC, lower(label) ASC, id ASC
      `
    : await sql`
        SELECT
          id,
          field_key,
          label,
          field_type,
          options_json,
          is_required,
          is_active,
          sort_order,
          created_by_user_id,
          created_at,
          updated_at
        FROM communication_custom_field_definitions
        WHERE is_active = TRUE
        ORDER BY sort_order ASC, lower(label) ASC, id ASC
      `;

  return rows.map(mapCustomFieldDefinition).filter(Boolean);
}

export async function createCustomFieldDefinition({
  actorUserId = null,
  ...patch
} = {}) {
  const normalized = normalizeCustomFieldDefinitionInput(patch);
  if (!normalized.key || !normalized.label) {
    const error = new Error("Field key and label are required.");
    error.code = "CUSTOM_FIELD_INVALID_PAYLOAD";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const existingRows = await sql`
    SELECT id
    FROM communication_custom_field_definitions
    WHERE field_key = ${normalized.key}
    LIMIT 1
  `;
  if (existingRows[0]?.id) {
    const error = new Error("A custom field with that key already exists.");
    error.code = "CUSTOM_FIELD_DUPLICATE_KEY";
    throw error;
  }

  const rows = await sql`
    INSERT INTO communication_custom_field_definitions (
      field_key,
      label,
      field_type,
      options_json,
      is_required,
      is_active,
      sort_order,
      created_by_user_id,
      created_at,
      updated_at
    )
    VALUES (
      ${normalized.key},
      ${normalized.label},
      ${normalized.fieldType},
      ${JSON.stringify(normalized.optionsJson)}::jsonb,
      ${normalized.isRequired},
      ${normalized.isActive},
      ${normalized.sortOrder},
      ${actorUserId || null},
      NOW(),
      NOW()
    )
    RETURNING
      id,
      field_key,
      label,
      field_type,
      options_json,
      is_required,
      is_active,
      sort_order,
      created_by_user_id,
      created_at,
      updated_at
  `;

  return mapCustomFieldDefinition(rows[0]);
}

export async function updateCustomFieldDefinition({
  fieldId,
  patch = {},
} = {}) {
  const normalizedFieldId = String(fieldId || "").trim();
  if (!normalizedFieldId || !isBigIntId(normalizedFieldId)) {
    const error = new Error("Custom field id is required.");
    error.code = "CUSTOM_FIELD_NOT_FOUND";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const existingRows = await sql`
    SELECT
      id,
      field_key,
      label,
      field_type,
      options_json,
      is_required,
      is_active,
      sort_order,
      created_by_user_id,
      created_at,
      updated_at
    FROM communication_custom_field_definitions
    WHERE id = ${normalizedFieldId}
    LIMIT 1
  `;
  const existing = mapCustomFieldDefinition(existingRows[0]);
  if (!existing) {
    const error = new Error("Custom field not found.");
    error.code = "CUSTOM_FIELD_NOT_FOUND";
    throw error;
  }

  const normalized = normalizeCustomFieldDefinitionInput({
    key: patch?.key ?? existing.key,
    label: patch?.label ?? existing.label,
    fieldType: patch?.fieldType ?? existing.fieldType,
    optionsJson: patch?.optionsJson ?? existing.optionsJson,
    isRequired: patch?.isRequired ?? existing.isRequired,
    isActive: patch?.isActive ?? existing.isActive,
    sortOrder: patch?.sortOrder ?? existing.sortOrder,
  });

  const rows = await sql`
    UPDATE communication_custom_field_definitions
    SET
      field_key = ${normalized.key},
      label = ${normalized.label},
      field_type = ${normalized.fieldType},
      options_json = ${JSON.stringify(normalized.optionsJson)}::jsonb,
      is_required = ${normalized.isRequired},
      is_active = ${normalized.isActive},
      sort_order = ${normalized.sortOrder},
      updated_at = NOW()
    WHERE id = ${normalizedFieldId}
    RETURNING
      id,
      field_key,
      label,
      field_type,
      options_json,
      is_required,
      is_active,
      sort_order,
      created_by_user_id,
      created_at,
      updated_at
  `;

  return mapCustomFieldDefinition(rows[0]);
}

function normalizeContactPatchInput(patch = {}) {
  const name = normalizeText(patch?.name, 180);
  const company = normalizeText(patch?.company, 180);
  const role = normalizeText(patch?.role, 180);
  const email = normalizeText(patch?.email, 180).toLowerCase();
  const address = normalizeText(patch?.address, 250);
  const accessScope = normalizeAccessScope(patch?.accessScope, "everyone");
  const status = normalizeContactStatus(patch?.status, "new");
  const priority = normalizeContactPriority(patch?.priority, "normal");
  const tags = normalizeContactTags(patch?.tags);

  const phoneRecord = normalizePhoneRecord(patch?.phone);
  const relationshipOwnerUserId = isBigIntId(patch?.relationshipOwnerUserId)
    ? String(patch.relationshipOwnerUserId)
    : null;
  const accountId = isBigIntId(patch?.accountId)
    ? String(patch.accountId)
    : null;

  let customProperties = patch?.customPropertiesJson;
  if (typeof customProperties === "string") {
    customProperties = parseJsonSafely(customProperties, {});
  }
  if (
    !customProperties ||
    typeof customProperties !== "object" ||
    Array.isArray(customProperties)
  ) {
    customProperties = {};
  }

  const callerIdentityJson = normalizeCallerIdentity(
    typeof patch?.callerIdentityJson === "string"
      ? parseJsonSafely(patch.callerIdentityJson, {})
      : patch?.callerIdentityJson,
  );

  return {
    name,
    company,
    role,
    email,
    address,
    accessScope,
    status,
    priority,
    tags,
    relationshipOwnerUserId,
    accountId,
    phone: phoneRecord.phone,
    phoneE164: phoneRecord.phoneE164,
    customProperties,
    callerIdentityJson,
  };
}

export async function createContact({
  name,
  company = "",
  role = "",
  phone = "",
  email = "",
  address = "",
  creatorUserId = null,
  accessScope = "everyone",
  status = "new",
  priority = "normal",
  tags = [],
  relationshipOwnerUserId = null,
  accountId = null,
  customPropertiesJson = {},
  callerIdentityJson = {},
} = {}) {
  const normalized = normalizeContactPatchInput({
    name,
    company,
    role,
    phone,
    email,
    address,
    accessScope,
    status,
    priority,
    tags,
    relationshipOwnerUserId,
    accountId,
    customPropertiesJson,
    callerIdentityJson,
  });

  if (!normalized.name) {
    const error = new Error("Contact name is required.");
    error.code = "CONTACT_INVALID_PAYLOAD";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  if (normalized.phoneE164) {
    const existingRows = await sql`
      SELECT
        communication_contacts.*,
      owner.name AS relationship_owner_name,
      account.name AS account_name,
      account.domain AS account_domain,
      account.website AS account_website,
      account.address AS account_address,
      account.notes AS account_notes
      FROM communication_contacts
      LEFT JOIN usatii_staff_directory owner ON owner.id = communication_contacts.relationship_owner_user_id
      LEFT JOIN communication_accounts account ON account.id = communication_contacts.account_id
      WHERE phone_e164 = ${normalized.phoneE164}
      LIMIT 1
    `;
    const existing = mapContact(existingRows[0]);
    if (existing) {
      const merged = await updateContact({
        contactId: existing.id,
        patch: {
          name: existing.name || normalized.name,
          company: existing.company || normalized.company,
          role: existing.role || normalized.role,
          phone: existing.phone || normalized.phone,
          email: existing.email || normalized.email,
          address: existing.address || normalized.address,
          accessScope: existing.accessScope || normalized.accessScope,
          status:
            existing.status === "new" ? normalized.status : existing.status,
          priority:
            existing.priority === "normal"
              ? normalized.priority
              : existing.priority,
          tags: [...(existing.tags || []), ...(normalized.tags || [])],
          relationshipOwnerUserId:
            existing.relationshipOwnerUserId ||
            normalized.relationshipOwnerUserId,
          accountId: existing.accountId || normalized.accountId,
          customPropertiesJson: {
            ...(existing.customPropertiesJson || {}),
            ...(normalized.customProperties || {}),
          },
          callerIdentityJson: mergeCallerIdentity(
            existing.callerIdentityJson,
            normalized.callerIdentityJson,
          ),
        },
      });
      return merged;
    }
  }

  const rows = await sql`
    INSERT INTO communication_contacts (
      name,
      company,
      role,
      phone,
      phone_e164,
      email,
      address,
      creator_user_id,
      access_scope,
      custom_properties_json,
      status,
      priority,
      tags_json,
      relationship_owner_user_id,
      account_id,
      caller_identity_json,
      last_activity_at
    )
    VALUES (
      ${normalized.name},
      ${normalized.company || null},
      ${normalized.role || null},
      ${normalized.phone || null},
      ${normalized.phoneE164 || null},
      ${normalized.email || null},
      ${normalized.address || null},
      ${creatorUserId || null},
      ${normalized.accessScope},
      ${JSON.stringify(normalized.customProperties || {})}::jsonb,
      ${normalized.status},
      ${normalized.priority},
      ${JSON.stringify(normalized.tags || [])}::jsonb,
      ${normalized.relationshipOwnerUserId || creatorUserId || null},
      ${normalized.accountId || null},
      ${JSON.stringify(normalized.callerIdentityJson || {})}::jsonb,
      NOW()
    )
    RETURNING
      id,
      name,
      company,
      role,
      phone,
      phone_e164,
      email,
      address,
      creator_user_id,
      access_scope,
      custom_properties_json,
      status,
      priority,
      tags_json,
      relationship_owner_user_id,
      account_id,
      caller_identity_json,
      last_activity_at,
      created_at,
      updated_at
  `;

  const contact = await getContactById(rows[0]?.id);
  await createActivity({
    type: "contact_created",
    actorUserId: creatorUserId,
    contactId: contact?.id,
    metadata: { source: "manual" },
  });
  return contact;
}

export async function getContactById(contactId) {
  const normalizedContactId = String(contactId || "").trim();
  if (!normalizedContactId || !isBigIntId(normalizedContactId)) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      c.id,
      c.name,
      c.company,
      c.role,
      c.phone,
      c.phone_e164,
      c.email,
      c.address,
      c.creator_user_id,
      c.access_scope,
      c.custom_properties_json,
      c.status,
      c.priority,
      c.tags_json,
      c.relationship_owner_user_id,
      c.account_id,
      c.caller_identity_json,
      c.customer_id,
      c.last_activity_at,
      c.created_at,
      c.updated_at,
      owner.name AS relationship_owner_name,
      account.name AS account_name,
      account.domain AS account_domain,
      account.website AS account_website,
      account.address AS account_address,
      account.notes AS account_notes,
      (
        SELECT MAX(t.last_inbound_at)
        FROM communication_threads t
        WHERE t.contact_id = c.id
      ) AS last_inbound_at,
      (
        SELECT MAX(t.last_outbound_at)
        FROM communication_threads t
        WHERE t.contact_id = c.id
      ) AS last_outbound_at,
      (
        SELECT COUNT(*)::int
        FROM communication_calls cl
        WHERE cl.contact_id = c.id
          AND cl.status = 'missed'
          AND cl.created_at >= NOW() - INTERVAL '30 days'
      ) AS missed_calls_30d,
      (
        SELECT COUNT(*)::int
        FROM communication_threads t
        WHERE t.contact_id = c.id
          AND t.status = 'open'
      ) AS open_thread_count,
      (
        SELECT COUNT(*)::int
        FROM communication_threads t
        WHERE t.contact_id = c.id
          AND t.status = 'open'
          AND t.is_unresponded = TRUE
      ) AS unresponded_thread_count,
      (
        SELECT COUNT(*)::int
        FROM communication_notes n
        WHERE n.contact_id = c.id
      ) AS note_count
    FROM communication_contacts c
    LEFT JOIN usatii_staff_directory owner ON owner.id = c.relationship_owner_user_id
    LEFT JOIN communication_accounts account ON account.id = c.account_id
    WHERE c.id = ${normalizedContactId}
    LIMIT 1
  `;

  return mapContact(rows[0]);
}

export async function findContactByPhone(phoneLike) {
  const e164 = normalizePhoneToE164(phoneLike);
  if (!e164) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  const rows = await sql`
    SELECT
      id,
      name,
      company,
      role,
      phone,
      phone_e164,
      email,
      address,
      creator_user_id,
      access_scope,
      custom_properties_json,
      last_activity_at,
      created_at,
      updated_at
    FROM communication_contacts
    WHERE phone_e164 = ${e164}
    LIMIT 1
  `;

  return mapContact(rows[0]);
}

export async function findContactByRawPhone(phoneLike) {
  const normalized = normalizeText(phoneLike, 60);
  if (!normalized) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      name,
      company,
      role,
      phone,
      phone_e164,
      email,
      address,
      creator_user_id,
      access_scope,
      custom_properties_json,
      last_activity_at,
      created_at,
      updated_at
    FROM communication_contacts
    WHERE phone = ${normalized}
    ORDER BY last_activity_at DESC, id DESC
    LIMIT 1
  `;

  return mapContact(rows[0]);
}

export async function findContactByEmail(emailLike) {
  const normalizedEmail = normalizeText(emailLike, 180).toLowerCase();
  if (!normalizedEmail) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      c.id,
      c.name,
      c.company,
      c.role,
      c.phone,
      c.phone_e164,
      c.email,
      c.address,
      c.creator_user_id,
      c.access_scope,
      c.custom_properties_json,
      c.status,
      c.priority,
      c.tags_json,
      c.relationship_owner_user_id,
      c.account_id,
      c.caller_identity_json,
      c.customer_id,
      c.last_activity_at,
      c.created_at,
      c.updated_at,
      owner.name AS relationship_owner_name,
      account.name AS account_name,
      account.domain AS account_domain,
      account.website AS account_website,
      account.address AS account_address,
      account.notes AS account_notes
    FROM communication_contacts c
    LEFT JOIN usatii_staff_directory owner ON owner.id = c.relationship_owner_user_id
    LEFT JOIN communication_accounts account ON account.id = c.account_id
    WHERE lower(COALESCE(c.email, '')) = ${normalizedEmail}
    ORDER BY c.last_activity_at DESC, c.id DESC
    LIMIT 1
  `;

  return mapContact(rows[0]);
}

export async function listContacts({
  search = "",
  limit = 120,
  offset = 0,
} = {}) {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  const normalizedSearch = normalizeText(search, 140).toLowerCase();
  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 300,
    fallback: 120,
  });
  const normalizedOffset = clampNumber(offset, {
    min: 0,
    max: 20_000,
    fallback: 0,
  });

  const pattern = normalizedSearch ? `%${normalizedSearch}%` : "";

  const rows = normalizedSearch
    ? await sql`
        SELECT
          c.id,
          c.name,
          c.company,
          c.role,
          c.phone,
          c.phone_e164,
          c.email,
          c.address,
          c.creator_user_id,
          c.access_scope,
          c.custom_properties_json,
          c.status,
          c.priority,
          c.tags_json,
          c.relationship_owner_user_id,
          c.account_id,
          c.caller_identity_json,
          c.last_activity_at,
          c.created_at,
          c.updated_at,
          owner.name AS relationship_owner_name,
          account.name AS account_name,
          account.domain AS account_domain,
          account.website AS account_website,
          account.address AS account_address,
          account.notes AS account_notes,
          (
            SELECT MAX(t.last_inbound_at)
            FROM communication_threads t
            WHERE t.contact_id = c.id
          ) AS last_inbound_at,
          (
            SELECT MAX(t.last_outbound_at)
            FROM communication_threads t
            WHERE t.contact_id = c.id
          ) AS last_outbound_at,
          (
            SELECT COUNT(*)::int
            FROM communication_calls cl
            WHERE cl.contact_id = c.id
              AND cl.status = 'missed'
              AND cl.created_at >= NOW() - INTERVAL '30 days'
          ) AS missed_calls_30d,
          (
            SELECT COUNT(*)::int
            FROM communication_threads t
            WHERE t.contact_id = c.id
              AND t.status = 'open'
          ) AS open_thread_count,
          (
            SELECT COUNT(*)::int
            FROM communication_threads t
            WHERE t.contact_id = c.id
              AND t.status = 'open'
              AND t.is_unresponded = TRUE
          ) AS unresponded_thread_count,
          (
            SELECT COUNT(*)::int
            FROM communication_notes n
            WHERE n.contact_id = c.id
          ) AS note_count
        FROM communication_contacts c
        LEFT JOIN usatii_staff_directory owner ON owner.id = c.relationship_owner_user_id
        LEFT JOIN communication_accounts account ON account.id = c.account_id
        WHERE
          lower(c.name) LIKE ${pattern}
          OR lower(COALESCE(c.company, '')) LIKE ${pattern}
          OR lower(COALESCE(c.role, '')) LIKE ${pattern}
          OR lower(COALESCE(c.phone, '')) LIKE ${pattern}
          OR lower(COALESCE(c.email, '')) LIKE ${pattern}
          OR lower(COALESCE(c.address, '')) LIKE ${pattern}
          OR lower(COALESCE(account.name, '')) LIKE ${pattern}
          OR lower(COALESCE(c.status, '')) LIKE ${pattern}
          OR lower(COALESCE(c.priority, '')) LIKE ${pattern}
          OR lower(COALESCE(c.tags_json::text, '')) LIKE ${pattern}
          OR EXISTS (
            SELECT 1
            FROM communication_notes n
            WHERE n.contact_id = c.id
              AND lower(n.body) LIKE ${pattern}
          )
        ORDER BY c.last_activity_at DESC, c.id DESC
        LIMIT ${normalizedLimit}
        OFFSET ${normalizedOffset}
      `
    : await sql`
        SELECT
          c.id,
          c.name,
          c.company,
          c.role,
          c.phone,
          c.phone_e164,
          c.email,
          c.address,
          c.creator_user_id,
          c.access_scope,
          c.custom_properties_json,
          c.status,
          c.priority,
          c.tags_json,
          c.relationship_owner_user_id,
          c.account_id,
          c.caller_identity_json,
          c.last_activity_at,
          c.created_at,
          c.updated_at,
          owner.name AS relationship_owner_name,
          account.name AS account_name,
          account.domain AS account_domain,
          account.website AS account_website,
          account.address AS account_address,
          account.notes AS account_notes,
          (
            SELECT MAX(t.last_inbound_at)
            FROM communication_threads t
            WHERE t.contact_id = c.id
          ) AS last_inbound_at,
          (
            SELECT MAX(t.last_outbound_at)
            FROM communication_threads t
            WHERE t.contact_id = c.id
          ) AS last_outbound_at,
          (
            SELECT COUNT(*)::int
            FROM communication_calls cl
            WHERE cl.contact_id = c.id
              AND cl.status = 'missed'
              AND cl.created_at >= NOW() - INTERVAL '30 days'
          ) AS missed_calls_30d,
          (
            SELECT COUNT(*)::int
            FROM communication_threads t
            WHERE t.contact_id = c.id
              AND t.status = 'open'
          ) AS open_thread_count,
          (
            SELECT COUNT(*)::int
            FROM communication_threads t
            WHERE t.contact_id = c.id
              AND t.status = 'open'
              AND t.is_unresponded = TRUE
          ) AS unresponded_thread_count,
          (
            SELECT COUNT(*)::int
            FROM communication_notes n
            WHERE n.contact_id = c.id
          ) AS note_count
        FROM communication_contacts c
        LEFT JOIN usatii_staff_directory owner ON owner.id = c.relationship_owner_user_id
        LEFT JOIN communication_accounts account ON account.id = c.account_id
        ORDER BY c.last_activity_at DESC, c.id DESC
        LIMIT ${normalizedLimit}
        OFFSET ${normalizedOffset}
      `;

  return rows.map(mapContact).filter(Boolean);
}

export async function updateContact({
  contactId,
  patch = {},
  actorUserId = null,
} = {}) {
  const normalizedContactId = String(contactId || "").trim();
  if (!normalizedContactId || !isBigIntId(normalizedContactId)) {
    const error = new Error("Contact id is required.");
    error.code = "CONTACT_NOT_FOUND";
    throw error;
  }

  const existing = await getContactById(normalizedContactId);
  if (!existing) {
    const error = new Error("Contact not found.");
    error.code = "CONTACT_NOT_FOUND";
    throw error;
  }

  const normalizedPatch = normalizeContactPatchInput({
    name: patch?.name ?? existing.name,
    company: patch?.company ?? existing.company,
    role: patch?.role ?? existing.role,
    phone: patch?.phone ?? existing.phone,
    email: patch?.email ?? existing.email,
    address: patch?.address ?? existing.address,
    accessScope: patch?.accessScope ?? existing.accessScope,
    status: patch?.status ?? existing.status,
    priority: patch?.priority ?? existing.priority,
    tags: patch?.tags ?? existing.tags,
    relationshipOwnerUserId:
      patch?.relationshipOwnerUserId ?? existing.relationshipOwnerUserId,
    accountId: patch?.accountId ?? existing.accountId,
    customPropertiesJson:
      patch?.customPropertiesJson ?? existing.customPropertiesJson,
    callerIdentityJson:
      patch?.callerIdentityJson ?? existing.callerIdentityJson,
  });

  if (!normalizedPatch.name) {
    const error = new Error("Contact name is required.");
    error.code = "CONTACT_INVALID_PAYLOAD";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  if (
    normalizedPatch.phoneE164 &&
    normalizedPatch.phoneE164 !== existing.phoneE164
  ) {
    const duplicateRows = await sql`
      SELECT id
      FROM communication_contacts
      WHERE phone_e164 = ${normalizedPatch.phoneE164}
        AND id <> ${normalizedContactId}
      LIMIT 1
    `;
    if (duplicateRows[0]?.id) {
      const error = new Error(
        "A contact already exists with that phone number.",
      );
      error.code = "CONTACT_DUPLICATE_PHONE";
      throw error;
    }
  }

  const rows = await sql`
    UPDATE communication_contacts
    SET
      name = ${normalizedPatch.name},
      company = ${normalizedPatch.company || null},
      role = ${normalizedPatch.role || null},
      phone = ${normalizedPatch.phone || null},
      phone_e164 = ${normalizedPatch.phoneE164 || null},
      email = ${normalizedPatch.email || null},
      address = ${normalizedPatch.address || null},
      access_scope = ${normalizedPatch.accessScope},
      status = ${normalizedPatch.status},
      priority = ${normalizedPatch.priority},
      tags_json = ${JSON.stringify(normalizedPatch.tags || [])}::jsonb,
      relationship_owner_user_id = ${normalizedPatch.relationshipOwnerUserId || null},
      account_id = ${normalizedPatch.accountId || null},
      custom_properties_json = ${JSON.stringify(normalizedPatch.customProperties || {})}::jsonb,
      caller_identity_json = ${JSON.stringify(normalizedPatch.callerIdentityJson || {})}::jsonb,
      updated_at = NOW()
    WHERE id = ${normalizedContactId}
    RETURNING
      id,
      name,
      company,
      role,
      phone,
      phone_e164,
      email,
      address,
      creator_user_id,
      access_scope,
      custom_properties_json,
      status,
      priority,
      tags_json,
      relationship_owner_user_id,
      account_id,
      caller_identity_json,
      last_activity_at,
      created_at,
      updated_at
  `;

  const contact = await getContactById(rows[0]?.id || normalizedContactId);
  if(normalizedPatch.status==="blocked"&&existing.status!=="blocked"){
    await blockCommunicationNumber({contactId:contact?.id,phoneNumber:contact?.phone,actorUserId});
  }else if(normalizedPatch.status!=="blocked"&&existing.status==="blocked"){
    const activeBlocks=await listCommunicationBlocklist();
    const activeBlock=activeBlocks.find((item)=>item.contactId===contact?.id||item.phoneNumberE164===contact?.phoneE164);
    if(activeBlock)await unblockCommunicationNumber({blockId:activeBlock.id,actorUserId});
  }

  await createActivity({
    type: "contact_updated",
    actorUserId,
    contactId: contact?.id,
    metadata: {
      fields: Object.keys(patch || {}),
    },
  });

  return contact;
}

export async function listDuplicateContactSuggestions({
  search = "",
  limit = 40,
} = {}) {
  const contacts = await listContacts({
    search,
    limit: clampNumber(limit, { min: 2, max: 600, fallback: 40 }),
    offset: 0,
  });

  return findDuplicateContactGroups(contacts).slice(
    0,
    clampNumber(limit, { min: 1, max: 80, fallback: 40 }),
  );
}

export async function linkContactToCustomer({ contactId, customerId, actorUserId = null } = {}) {
  const normalizedContactId = normalizeText(contactId, 40);
  const normalizedCustomerId = normalizeText(customerId, 40);
  if (!isBigIntId(normalizedContactId) || !isBigIntId(normalizedCustomerId)) {
    const error = new Error("Contact and customer are required.");
    error.code = "CONTACT_INVALID_PAYLOAD";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE communication_contacts
    SET customer_id = ${normalizedCustomerId}, updated_at = NOW()
    WHERE id = ${normalizedContactId}
    RETURNING id
  `;
  if (!rows[0]) {
    const error = new Error("Contact not found.");
    error.code = "CONTACT_NOT_FOUND";
    throw error;
  }
  await createActivity({
    type: "contact_linked_to_customer",
    actorUserId,
    contactId: normalizedContactId,
    metadata: { customerId: normalizedCustomerId },
  });
  return getContactById(normalizedContactId);
}

function choosePreferredValue(targetValue, sourceValue) {
  return (
    normalizeText(targetValue, 4000) || normalizeText(sourceValue, 4000) || ""
  );
}

function chooseMergedStatus(targetStatus, sourceStatus) {
  const order = ["archived", "blocked", "dormant", "active", "new"];
  const normalizedTarget = normalizeContactStatus(targetStatus, "new");
  const normalizedSource = normalizeContactStatus(sourceStatus, "new");
  return order.indexOf(normalizedTarget) <= order.indexOf(normalizedSource)
    ? normalizedTarget
    : normalizedSource;
}

function chooseMergedPriority(targetPriority, sourcePriority) {
  const order = ["low", "normal", "high", "urgent"];
  const normalizedTarget = normalizeContactPriority(targetPriority, "normal");
  const normalizedSource = normalizeContactPriority(sourcePriority, "normal");
  return order.indexOf(normalizedTarget) >= order.indexOf(normalizedSource)
    ? normalizedTarget
    : normalizedSource;
}

function chooseLaterIso(leftValue, rightValue) {
  const leftMs = leftValue ? new Date(leftValue).getTime() : 0;
  const rightMs = rightValue ? new Date(rightValue).getTime() : 0;
  if (!leftMs && !rightMs) return null;
  return leftMs >= rightMs ? leftValue : rightValue;
}

async function mergeThreadIntoTargetContact({
  sourceThread,
  targetContactId,
} = {}) {
  const normalizedTargetContactId = String(targetContactId || "").trim();
  if (!sourceThread?.id || !normalizedTargetContactId) return;

  const existingTargetThread = await findThreadByContactId(
    normalizedTargetContactId,
    sourceThread.inboxId,
  );
  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  if (
    existingTargetThread?.id &&
    String(existingTargetThread.id) !== String(sourceThread.id)
  ) {
    await sql`
      UPDATE communication_messages
      SET thread_id = ${existingTargetThread.id},
          contact_id = ${normalizedTargetContactId}
      WHERE thread_id = ${sourceThread.id}
    `;
    await sql`
      UPDATE communication_calls
      SET thread_id = ${existingTargetThread.id},
          contact_id = ${normalizedTargetContactId}
      WHERE thread_id = ${sourceThread.id}
    `;
    await sql`
      UPDATE communication_notes
      SET thread_id = ${existingTargetThread.id},
          contact_id = ${normalizedTargetContactId}
      WHERE thread_id = ${sourceThread.id}
    `;
    await sql`
      UPDATE communication_activity
      SET thread_id = ${existingTargetThread.id},
          contact_id = ${normalizedTargetContactId}
      WHERE thread_id = ${sourceThread.id}
    `;

    const mergedLastActivityAt = chooseLaterIso(
      existingTargetThread.lastActivityAt,
      sourceThread.lastActivityAt,
    );
    const mergedLastInboundAt = chooseLaterIso(
      existingTargetThread.lastInboundAt,
      sourceThread.lastInboundAt,
    );
    const mergedLastOutboundAt = chooseLaterIso(
      existingTargetThread.lastOutboundAt,
      sourceThread.lastOutboundAt,
    );
    const mergedPreview =
      chooseLaterIso(
        existingTargetThread.lastActivityAt,
        sourceThread.lastActivityAt,
      ) === sourceThread.lastActivityAt
        ? sourceThread.lastPreview
        : existingTargetThread.lastPreview;
    const mergedStatus =
      existingTargetThread.status === "open" || sourceThread.status === "open"
        ? "open"
        : existingTargetThread.status === "closed" ||
            sourceThread.status === "closed"
          ? "closed"
          : "archived";

    await sql`
      UPDATE communication_threads
      SET
        contact_id = ${normalizedTargetContactId},
        assigned_to_user_id = COALESCE(assigned_to_user_id, ${sourceThread.assignedToUserId || null}),
        status = ${mergedStatus},
        last_activity_at = COALESCE(${mergedLastActivityAt}, last_activity_at),
        last_inbound_at = COALESCE(${mergedLastInboundAt}, last_inbound_at),
        last_outbound_at = COALESCE(${mergedLastOutboundAt}, last_outbound_at),
        last_preview = COALESCE(${mergedPreview || null}, last_preview),
        unread_count = GREATEST(unread_count, 0) + ${Number(sourceThread.unreadCount || 0)},
        is_unresponded = ${computeUnresponded({
          status: mergedStatus,
          lastInboundAt: mergedLastInboundAt,
          lastOutboundAt: mergedLastOutboundAt,
        })},
        updated_at = NOW()
      WHERE id = ${existingTargetThread.id}
    `;

    await sql`DELETE FROM communication_threads WHERE id = ${sourceThread.id}`;
    return;
  }

  await sql`
    UPDATE communication_threads
    SET contact_id = ${normalizedTargetContactId},
        updated_at = NOW()
    WHERE id = ${sourceThread.id}
  `;
}

export async function mergeContacts({
  targetContactId,
  sourceContactIds = [],
  actorUserId = null,
} = {}) {
  const normalizedTargetContactId = String(targetContactId || "").trim();
  const normalizedSourceIds = [
    ...new Set(
      (Array.isArray(sourceContactIds) ? sourceContactIds : [sourceContactIds])
        .map((value) => String(value || "").trim())
        .filter(
          (value) =>
            value && isBigIntId(value) && value !== normalizedTargetContactId,
        ),
    ),
  ];

  if (
    !normalizedTargetContactId ||
    !isBigIntId(normalizedTargetContactId) ||
    normalizedSourceIds.length === 0
  ) {
    const error = new Error("Target and source contacts are required.");
    error.code = "CONTACT_MERGE_INVALID";
    throw error;
  }

  const target = await getContactById(normalizedTargetContactId);
  if (!target) {
    const error = new Error("Target contact not found.");
    error.code = "CONTACT_NOT_FOUND";
    throw error;
  }

  const sources = (
    await Promise.all(
      normalizedSourceIds.map((contactId) => getContactById(contactId)),
    )
  ).filter(Boolean);
  if (sources.length === 0) {
    const error = new Error("Source contacts not found.");
    error.code = "CONTACT_NOT_FOUND";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  for (const source of sources) {
    const sourceThreadsRows = await sql`
      SELECT
        t.id,
        t.inbox_id,
        t.contact_id,
        t.status,
        t.assigned_to_user_id,
        t.assigned_team_key,
        t.last_activity_at,
        t.last_inbound_at,
        t.last_outbound_at,
        t.last_preview,
        t.unread_count,
        t.is_unresponded,
        t.created_at,
        t.updated_at,
        c.name AS contact_name,
        c.company AS contact_company,
        c.role AS contact_role,
        c.phone AS contact_phone,
        c.phone_e164 AS contact_phone_e164,
        c.email AS contact_email,
        i.name AS inbox_name,
        i.emoji AS inbox_emoji,
        i.phone_number AS inbox_phone_number,
        i.phone_number_e164 AS inbox_phone_number_e164,
        i.provider AS inbox_provider
      FROM communication_threads t
      INNER JOIN communication_contacts c ON c.id = t.contact_id
      INNER JOIN communication_inboxes i ON i.id = t.inbox_id
      WHERE t.contact_id = ${source.id}
      ORDER BY t.last_activity_at DESC, t.id DESC
    `;
    const sourceThreads = sourceThreadsRows.map(mapThread).filter(Boolean);

    for (const sourceThread of sourceThreads) {
      await mergeThreadIntoTargetContact({
        sourceThread,
        targetContactId: normalizedTargetContactId,
      });
    }

    await sql`
      UPDATE communication_messages
      SET contact_id = ${normalizedTargetContactId}
      WHERE contact_id = ${source.id}
    `;
    await sql`
      UPDATE communication_calls
      SET contact_id = ${normalizedTargetContactId}
      WHERE contact_id = ${source.id}
    `;
    await sql`
      UPDATE communication_notes
      SET contact_id = ${normalizedTargetContactId}
      WHERE contact_id = ${source.id}
    `;
    await sql`
      UPDATE communication_activity
      SET contact_id = ${normalizedTargetContactId}
      WHERE contact_id = ${source.id}
    `;
  }

  const mergedPatch = sources.reduce(
    (current, source) => ({
      name: choosePreferredValue(current.name, source.name),
      company: choosePreferredValue(current.company, source.company),
      role: choosePreferredValue(current.role, source.role),
      phone: choosePreferredValue(current.phone, source.phone),
      email: choosePreferredValue(current.email, source.email),
      address: choosePreferredValue(current.address, source.address),
      accessScope:
        current.accessScope === "everyone"
          ? source.accessScope || current.accessScope
          : current.accessScope,
      status: chooseMergedStatus(current.status, source.status),
      priority: chooseMergedPriority(current.priority, source.priority),
      tags: [...(current.tags || []), ...(source.tags || [])],
      relationshipOwnerUserId:
        current.relationshipOwnerUserId ||
        source.relationshipOwnerUserId ||
        null,
      accountId: current.accountId || source.accountId || null,
      customPropertiesJson: {
        ...(source.customPropertiesJson || {}),
        ...(current.customPropertiesJson || {}),
      },
      callerIdentityJson: mergeCallerIdentity(
        current.callerIdentityJson,
        source.callerIdentityJson,
      ),
    }),
    {
      ...target,
      tags: target.tags || [],
    },
  );

  const contact = await updateContact({
    contactId: normalizedTargetContactId,
    patch: mergedPatch,
    actorUserId,
  });

  const latestActivityAt = sources.reduce(
    (current, source) => chooseLaterIso(current, source.lastActivityAt),
    chooseLaterIso(target.lastActivityAt, null),
  );

  if (latestActivityAt) {
    await sql`
      UPDATE communication_contacts
      SET last_activity_at = ${latestActivityAt},
          updated_at = NOW()
      WHERE id = ${normalizedTargetContactId}
    `;
  }

  for (const source of sources) {
    await createActivity({
      type: "contact_updated",
      actorUserId,
      contactId: normalizedTargetContactId,
      metadata: {
        action: "merge_contact",
        sourceContactId: source.id,
      },
    });
    await sql`DELETE FROM communication_contacts WHERE id = ${source.id}`;
  }

  return getContactById(contact?.id || normalizedTargetContactId);
}

export async function ensureThreadForContact({
  contactId,
  inboxId,
  assignedToUserId = null,
} = {}) {
  const normalizedContactId = String(contactId || "").trim();
  if (!normalizedContactId || !isBigIntId(normalizedContactId)) {
    throw new Error("Contact id is required.");
  }

  let normalizedInboxId = String(inboxId || "").trim();
  if (!normalizedInboxId || !isBigIntId(normalizedInboxId)) {
    const defaultInbox = await getDefaultInbox();
    normalizedInboxId = String(defaultInbox?.id || "").trim();
  }

  if (!normalizedInboxId || !isBigIntId(normalizedInboxId)) {
    throw new Error("Inbox id is required.");
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  const existingRows = await sql`
    SELECT
      t.id,
      t.inbox_id,
      t.contact_id,
      t.status,
      t.assigned_to_user_id,
      t.assigned_team_key,
      t.last_activity_at,
      t.last_inbound_at,
      t.last_outbound_at,
      t.last_preview,
      t.unread_count,
      t.is_unresponded,
      t.created_at,
      t.updated_at,
      c.name AS contact_name,
      c.company AS contact_company,
      c.role AS contact_role,
      c.phone AS contact_phone,
      c.phone_e164 AS contact_phone_e164,
      c.email AS contact_email,
      i.name AS inbox_name,
      i.emoji AS inbox_emoji,
      i.phone_number AS inbox_phone_number,
      i.phone_number_e164 AS inbox_phone_number_e164,
      i.provider AS inbox_provider
    FROM communication_threads t
    INNER JOIN communication_contacts c ON c.id = t.contact_id
    INNER JOIN communication_inboxes i ON i.id = t.inbox_id
    WHERE t.contact_id = ${normalizedContactId}
      AND t.inbox_id = ${normalizedInboxId}
    LIMIT 1
  `;

  const existing = mapThread(existingRows[0]);
  if (existing) return existing;

  const rows = await sql`
    INSERT INTO communication_threads (
      inbox_id,
      contact_id,
      status,
      assigned_to_user_id,
      assigned_team_key,
      last_activity_at,
      unread_count,
      is_unresponded
    )
    VALUES (
      ${normalizedInboxId},
      ${normalizedContactId},
      'open',
      ${assignedToUserId || null},
      NULL,
      NOW(),
      0,
      FALSE
    )
    RETURNING
      id,
      inbox_id,
      contact_id,
      status,
      assigned_to_user_id,
      assigned_team_key,
      last_activity_at,
      last_inbound_at,
      last_outbound_at,
      last_preview,
      unread_count,
      is_unresponded,
      created_at,
      updated_at
  `;

  const created = mapThread(rows[0]);
  await createActivity({
    type: "thread_reopened",
    threadId: created?.id,
    contactId: normalizedContactId,
    metadata: { reason: "auto_created" },
  });
  return getThreadById(created?.id);
}

export async function getThreadById(threadId) {
  const normalizedThreadId = String(threadId || "").trim();
  if (!normalizedThreadId || !isBigIntId(normalizedThreadId)) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  const rows = await sql`
    SELECT
      t.id,
      t.inbox_id,
      t.contact_id,
      t.status,
      t.assigned_to_user_id,
      t.assigned_team_key,
      t.last_activity_at,
      t.last_inbound_at,
      t.last_outbound_at,
      t.last_preview,
      t.unread_count,
      t.is_unresponded,
      t.created_at,
      t.updated_at,
      c.name AS contact_name,
      c.company AS contact_company,
      c.role AS contact_role,
      c.phone AS contact_phone,
      c.phone_e164 AS contact_phone_e164,
      c.email AS contact_email,
      i.name AS inbox_name,
      i.emoji AS inbox_emoji,
      i.phone_number AS inbox_phone_number,
      i.phone_number_e164 AS inbox_phone_number_e164,
      i.provider AS inbox_provider
    FROM communication_threads t
    INNER JOIN communication_contacts c ON c.id = t.contact_id
    INNER JOIN communication_inboxes i ON i.id = t.inbox_id
    WHERE t.id = ${normalizedThreadId}
    LIMIT 1
  `;

  return mapThread(rows[0]);
}

export async function markThreadRead(threadId) {
  const normalizedThreadId = String(threadId || "").trim();
  if (!normalizedThreadId || !isBigIntId(normalizedThreadId)) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE communication_threads
    SET unread_count = 0,
        updated_at = NOW()
    WHERE id = ${normalizedThreadId}
    RETURNING
      id,
      inbox_id,
      contact_id,
      status,
      assigned_to_user_id,
      assigned_team_key,
      last_activity_at,
      last_inbound_at,
      last_outbound_at,
      last_preview,
      unread_count,
      is_unresponded,
      created_at,
      updated_at
  `;

  return mapThread(rows[0]);
}

export async function listThreads({
  tab = "chats",
  status = "open",
  unread,
  unresponded,
  missed,
  voicemail,
  direction,
  handledByTeam,
  assignedTo,
  inboxId,
  channel,
  dateRange,
  search = "",
  limit = 40,
  cursor = "",
  aclUserId = "",
} = {}) {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  const normalizedTab =
    String(tab || "chats")
      .trim()
      .toLowerCase() === "calls"
      ? "calls"
      : "chats";
  const normalizedStatus = status ? normalizeThreadStatus(status, "") : "";
  const normalizedUnread =
    unread == null ? null : String(unread).trim().toLowerCase() === "true";
  const normalizedUnresponded =
    unresponded == null
      ? null
      : String(unresponded).trim().toLowerCase() === "true";
  const normalizedMissed =
    missed == null ? null : String(missed).trim().toLowerCase() === "true";
  const normalizedVoicemail =
    voicemail == null ? null : String(voicemail).trim().toLowerCase() === "true";
  const normalizedDirection = ["inbound", "outbound"].includes(String(direction || "").trim().toLowerCase())
    ? String(direction).trim().toLowerCase()
    : null;
  const normalizedHandledByTeam = normalizeText(handledByTeam, 80);
  const normalizedInboxId = String(inboxId || "").trim();
  const normalizedAssignedTo = String(assignedTo || "").trim();
  const normalizedChannel = String(channel || "")
    .trim()
    .toLowerCase();
  const normalizedSearch = normalizeText(search, 180).toLowerCase();
  const normalizedAclUserId = isBigIntId(String(aclUserId || "")) ? String(aclUserId) : null;

  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 120,
    fallback: 40,
  });
  const normalizedOffset = clampNumber(cursor || 0, {
    min: 0,
    max: 20_000,
    fallback: 0,
  });

  const nowMs = Date.now();
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const normalizedRange = String(dateRange || "")
    .trim()
    .toLowerCase();
  const rangeStart =
    normalizedRange === "today"
      ? dayStart.toISOString()
      : normalizedRange === "7d"
        ? new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString()
        : normalizedRange === "30d"
          ? new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString()
          : null;
  const assignedUserId =
    normalizedAssignedTo &&
    normalizedAssignedTo !== "current" &&
    isBigIntId(normalizedAssignedTo)
      ? normalizedAssignedTo
      : null;
  const filterInboxId =
    normalizedInboxId && isBigIntId(normalizedInboxId)
      ? normalizedInboxId
      : null;
  const searchPattern = normalizedSearch ? `%${normalizedSearch}%` : null;
  const filterMessageChannel =
    normalizedChannel === "sms" || normalizedChannel === "manual"
      ? normalizedChannel
      : null;
  const requiresCall =
    normalizedTab === "calls" || normalizedChannel === "call";
  const requiresMessage = normalizedTab === "chats";

  const rows = await sql`
      SELECT
        t.id,
        t.inbox_id,
        t.contact_id,
        t.status,
        t.assigned_to_user_id,
        t.assigned_team_key,
        t.last_activity_at,
        t.last_inbound_at,
        t.last_outbound_at,
        t.last_preview,
        t.unread_count,
        t.is_unresponded,
        t.created_at,
        t.updated_at,
        c.name AS contact_name,
        c.company AS contact_company,
        c.role AS contact_role,
        c.phone AS contact_phone,
        c.phone_e164 AS contact_phone_e164,
        c.email AS contact_email,
        i.name AS inbox_name,
        i.emoji AS inbox_emoji,
        i.phone_number AS inbox_phone_number,
        i.phone_number_e164 AS inbox_phone_number_e164,
        i.provider AS inbox_provider,
        CASE WHEN lc.id IS NULL THEN NULL ELSE jsonb_build_object(
          'id', lc.id,
          'thread_id', lc.thread_id,
          'contact_id', lc.contact_id,
          'inbox_id', lc.inbox_id,
          'direction', lc.direction,
          'status', lc.status,
          'call_type', lc.call_type,
          'started_at', lc.started_at,
          'ended_at', lc.ended_at,
          'duration_seconds', lc.duration_seconds,
          'from_number_e164', lc.from_number_e164,
          'to_number_e164', lc.to_number_e164,
          'recording_url', lc.recording_url,
          'recording_status', lc.recording_status,
          'handler_name', lc.handler_name,
          'external_call_id', lc.external_call_id,
          'created_at', lc.created_at,
          'updated_at', lc.updated_at
        ) END AS latest_call
      FROM communication_threads t
      INNER JOIN communication_contacts c ON c.id = t.contact_id
      INNER JOIN communication_inboxes i ON i.id = t.inbox_id
      LEFT JOIN LATERAL (
        SELECT
          call_row.id,
          call_row.thread_id,
          call_row.contact_id,
          call_row.inbox_id,
          call_row.direction,
          call_row.status,
          call_row.call_type,
          call_row.started_at,
          call_row.ended_at,
          call_row.duration_seconds,
          call_row.from_number_e164,
          call_row.to_number_e164,
          call_row.recording_url,
          call_row.recording_status,
          call_row.external_call_id,
          call_row.created_at,
          call_row.updated_at,
          COALESCE(handler.name, handler.email) AS handler_name
        FROM communication_calls call_row
        LEFT JOIN usatii_staff_directory handler ON handler.id = COALESCE(call_row.assigned_to_user_id, call_row.initiated_by_user_id)
        WHERE call_row.thread_id = t.id
        ORDER BY call_row.created_at DESC, call_row.id DESC
        LIMIT 1
      ) lc ON TRUE
      WHERE (${normalizedStatus || null}::text IS NULL OR t.status = ${normalizedStatus || null})
        AND (
          ${normalizedAclUserId}::bigint IS NULL
          OR NOT EXISTS (SELECT 1 FROM communication_thread_members acl_any WHERE acl_any.thread_id=t.id)
          OR EXISTS (SELECT 1 FROM communication_thread_members acl_member WHERE acl_member.thread_id=t.id AND acl_member.user_id=${normalizedAclUserId}::bigint AND acl_member.can_read=TRUE)
        )
        AND (${normalizedUnread}::boolean IS NULL OR (t.unread_count > 0) = ${normalizedUnread}::boolean)
        AND (${normalizedUnresponded}::boolean IS NULL OR t.is_unresponded = ${normalizedUnresponded}::boolean)
        AND (
          ${normalizedMissed}::boolean IS NULL
          OR COALESCE(lc.status = 'missed', FALSE) = ${normalizedMissed}::boolean
        )
        AND (
          ${normalizedVoicemail}::boolean IS NULL
          OR COALESCE(lc.call_type = 'voicemail', FALSE) = ${normalizedVoicemail}::boolean
        )
        AND (${normalizedDirection}::text IS NULL OR lc.direction = ${normalizedDirection})
        AND (${normalizedHandledByTeam || null}::text IS NULL OR t.assigned_team_key = ${normalizedHandledByTeam || null})
        AND (${filterInboxId}::bigint IS NULL OR t.inbox_id = ${filterInboxId}::bigint)
        AND (${assignedUserId}::bigint IS NULL OR t.assigned_to_user_id = ${assignedUserId}::bigint)
        AND (${requiresCall}::boolean = FALSE OR lc.id IS NOT NULL)
        AND (
          ${requiresMessage}::boolean = FALSE
          OR EXISTS (
            SELECT 1
            FROM communication_messages tab_message
            WHERE tab_message.thread_id = t.id
          )
        )
        AND (
          ${filterMessageChannel}::text IS NULL
          OR EXISTS (
            SELECT 1
            FROM communication_messages channel_message
            WHERE channel_message.thread_id = t.id
              AND channel_message.channel = ${filterMessageChannel}
          )
        )
        AND (${rangeStart}::timestamptz IS NULL OR t.last_activity_at >= ${rangeStart}::timestamptz)
        AND (
          ${searchPattern}::text IS NULL
          OR CONCAT_WS(' ', c.name, c.phone, c.company, t.last_preview) ILIKE ${searchPattern}
        )
      ORDER BY t.last_activity_at DESC, t.id DESC
      LIMIT ${normalizedLimit + 1}
      OFFSET ${normalizedOffset}
    `;

  const mapped = rows
    .map((row) => {
      const thread = mapThread(row);
      return thread
        ? {
            ...thread,
            latestCall: mapCall(parseJsonSafely(row.latest_call, null)),
          }
        : null;
    })
    .filter(Boolean);

  const hasMore = mapped.length > normalizedLimit;
  const items = mapped.slice(0, normalizedLimit);
  const nextCursor = hasMore
    ? String(normalizedOffset + normalizedLimit)
    : null;

  return {
    items,
    nextCursor,
  };
}

export async function getCommunicationsBadgeSummary() {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    WITH latest_calls AS (
      SELECT DISTINCT ON (thread_id)
        thread_id,
        status,
        call_type,
        callback_status
      FROM communication_calls
      ORDER BY thread_id, created_at DESC, id DESC
    )
    SELECT
      COUNT(*) FILTER (WHERE t.status = 'open')::integer AS open_count,
      COUNT(*) FILTER (
        WHERE t.status = 'open' AND t.unread_count > 0
      )::integer AS unread_count,
      COUNT(*) FILTER (
        WHERE t.status = 'open' AND (lc.status = 'missed' OR lc.call_type = 'voicemail' OR lc.callback_status IN ('needed','scheduled'))
      )::integer AS missed_count
    FROM communication_threads t
    LEFT JOIN latest_calls lc ON lc.thread_id = t.id
  `;
  return {
    openCount: Number(rows[0]?.open_count || 0),
    unreadCount: Number(rows[0]?.unread_count || 0),
    missedCount: Number(rows[0]?.missed_count || 0),
  };
}

export async function listThreadMessages(threadId, { limit = 240 } = {}) {
  const normalizedThreadId = String(threadId || "").trim();
  if (!normalizedThreadId || !isBigIntId(normalizedThreadId)) return [];

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 400,
    fallback: 240,
  });

  const rows = await sql`
    SELECT
      m.id,
      m.thread_id,
      m.contact_id,
      m.inbox_id,
      m.direction,
      m.channel,
      m.body,
      m.status,
      m.external_message_id,
      m.author_user_id,
      m.attachments_json,
      m.created_at,
      m.updated_at,
      u.name AS author_name,
      u.email AS author_email
    FROM communication_messages m
    LEFT JOIN usatii_staff_directory u ON u.id = m.author_user_id
    WHERE m.thread_id = ${normalizedThreadId}
    ORDER BY m.created_at ASC, m.id ASC
    LIMIT ${normalizedLimit}
  `;

  return rows.map(mapMessage).filter(Boolean);
}

export async function listThreadCalls(threadId, { limit = 160, contactId = null, phoneNumber = "" } = {}) {
  const normalizedThreadId = String(threadId || "").trim();
  if (!normalizedThreadId || !isBigIntId(normalizedThreadId)) return [];
  const normalizedContactId = String(contactId || "").trim();
  const filterContactId = isBigIntId(normalizedContactId) ? normalizedContactId : null;
  const filterPhone = normalizePhoneToE164(phoneNumber) || null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 300,
    fallback: 160,
  });

  const rows = await sql`
    SELECT
      id,
      thread_id,
      contact_id,
      inbox_id,
      direction,
      status,
      started_at,
      ended_at,
      duration_seconds,
      from_number_e164,
      to_number_e164,
      recording_url,
      recording_status,
      transcript_text,
      transcript_segments_json,
      intelligence_json,
      tags_json,
      call_type,
      assigned_to_user_id,
      assigned_team_key,
      callback_status,
      callback_due_at,
      callback_resolved_at,
      callback_resolved_by_user_id,
      recording_expires_at,
      recording_deleted_at,
      summary_text,
      next_steps_json,
      external_call_id,
      initiated_by_user_id,
      created_at,
      updated_at
    FROM communication_calls
    WHERE thread_id = ${normalizedThreadId}
       OR (
         ${filterContactId}::bigint IS NOT NULL
         AND contact_id = ${filterContactId}::bigint
         AND EXISTS (
           SELECT 1 FROM communication_inboxes call_inbox
           WHERE call_inbox.id = communication_calls.inbox_id
             AND LOWER(call_inbox.provider) = 'asterisk'
         )
         AND ${filterPhone}::text IS NOT NULL
         AND (from_number_e164 = ${filterPhone} OR to_number_e164 = ${filterPhone})
       )
    ORDER BY created_at ASC, id ASC
    LIMIT ${normalizedLimit}
  `;

  return rows.map(mapCall).filter(Boolean);
}

export async function listThreadNotes(threadId, { limit = 120 } = {}) {
  const normalizedThreadId = String(threadId || "").trim();
  if (!normalizedThreadId || !isBigIntId(normalizedThreadId)) return [];

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 300,
    fallback: 120,
  });

  const rows = await sql`
    SELECT
      id,
      contact_id,
      thread_id,
      body,
      author_user_id,
      attachments_json,
      created_at
    FROM communication_notes
    WHERE thread_id = ${normalizedThreadId}
    ORDER BY created_at ASC, id ASC
    LIMIT ${normalizedLimit}
  `;

  return rows.map(mapNote).filter(Boolean);
}

export async function listThreadActivity(threadId, { limit = 240 } = {}) {
  const normalizedThreadId = String(threadId || "").trim();
  if (!normalizedThreadId || !isBigIntId(normalizedThreadId)) return [];

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 500,
    fallback: 240,
  });

  const rows = await sql`
    SELECT
      a.id,
      a.type,
      a.actor_user_id,
      a.contact_id,
      a.thread_id,
      a.message_id,
      a.call_id,
      a.metadata_json,
      a.created_at,
      u.name AS actor_name,
      c.name AS contact_name
    FROM communication_activity a
    LEFT JOIN usatii_staff_directory u ON u.id = a.actor_user_id
    LEFT JOIN communication_contacts c ON c.id = a.contact_id
    WHERE a.thread_id = ${normalizedThreadId}
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT ${normalizedLimit}
  `;

  return rows.map(mapActivity).filter(Boolean);
}

export async function listContactTimeline(contactId, { limit = 80 } = {}) {
  const normalizedContactId = String(contactId || "").trim();
  if (!normalizedContactId || !isBigIntId(normalizedContactId)) return [];

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 240,
    fallback: 80,
  });

  const [messageRows, callRows, noteRows, activityRows] = await Promise.all([
    sql`
      SELECT
        m.id,
        m.thread_id,
        m.contact_id,
        m.inbox_id,
        m.direction,
        m.channel,
        m.body,
        m.status,
        m.external_message_id,
        m.author_user_id,
        m.attachments_json,
        m.created_at,
        m.updated_at
      FROM communication_messages m
      WHERE m.contact_id = ${normalizedContactId}
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT ${normalizedLimit}
    `,
    sql`
      SELECT
        c.id,
        c.thread_id,
        c.contact_id,
        c.inbox_id,
        c.direction,
        c.status,
        c.started_at,
        c.ended_at,
        c.duration_seconds,
        c.from_number_e164,
        c.to_number_e164,
        c.recording_url,
        c.recording_status,
        c.transcript_text,
        c.summary_text,
        c.next_steps_json,
        c.external_call_id,
        c.initiated_by_user_id,
        c.created_at,
        c.updated_at
      FROM communication_calls c
      WHERE c.contact_id = ${normalizedContactId}
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT ${normalizedLimit}
    `,
    sql`
      SELECT
        n.id,
        n.contact_id,
        n.thread_id,
        n.body,
        n.author_user_id,
        n.attachments_json,
        n.created_at
      FROM communication_notes n
      WHERE n.contact_id = ${normalizedContactId}
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT ${normalizedLimit}
    `,
    sql`
      SELECT
        a.id,
        a.type,
        a.actor_user_id,
        a.contact_id,
        a.thread_id,
        a.message_id,
        a.call_id,
        a.metadata_json,
        a.created_at,
        u.name AS actor_name,
        c.name AS contact_name
      FROM communication_activity a
      LEFT JOIN usatii_staff_directory u ON u.id = a.actor_user_id
      LEFT JOIN communication_contacts c ON c.id = a.contact_id
      WHERE a.contact_id = ${normalizedContactId}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ${normalizedLimit}
    `,
  ]);

  const events = [
    ...messageRows.map((row) => ({
      id: `message-${row.id}`,
      createdAt: row.created_at,
      kind: "message",
      threadId: row.thread_id ? String(row.thread_id) : null,
      summary: row.body,
      detail: mapMessage(row),
    })),
    ...callRows.map((row) => {
      const call = mapCall(row);
      return {
        id: `call-${row.id}`,
        createdAt: row.created_at,
        kind: "call",
        threadId: row.thread_id ? String(row.thread_id) : null,
        summary: call?.summaryText || `Call ${call?.status || ""}`.trim(),
        detail: call,
      };
    }),
    ...noteRows.map((row) => ({
      id: `note-${row.id}`,
      createdAt: row.created_at,
      kind: "note",
      threadId: row.thread_id ? String(row.thread_id) : null,
      summary: row.body,
      detail: mapNote(row),
    })),
    ...activityRows.map((row) => ({
      id: `activity-${row.id}`,
      createdAt: row.created_at,
      kind: "activity",
      threadId: row.thread_id ? String(row.thread_id) : null,
      summary: row.type,
      detail: mapActivity(row),
    })),
  ];

  return events
    .sort((left, right) => {
      const leftMs = left.createdAt ? new Date(left.createdAt).getTime() : 0;
      const rightMs = right.createdAt ? new Date(right.createdAt).getTime() : 0;
      return rightMs - leftMs;
    })
    .slice(0, normalizedLimit);
}

export async function getThreadDetail(
  threadId,
  { markReadForStaff = true, includeContactTimeline = true } = {},
) {
  const thread = await getThreadById(threadId);
  if (!thread) return null;

  if (markReadForStaff && Number(thread.unreadCount || 0) > 0) {
    await markThreadRead(thread.id);
  }

  const [contact, messages, calls, notes, activity, tasks, members] = await Promise.all([
    getContactById(thread.contactId),
    listThreadMessages(thread.id, { limit: 260 }),
    listThreadCalls(thread.id, { limit: 200, contactId: thread.inbox?.provider === "quo" ? null : thread.contactId, phoneNumber: thread.inbox?.provider === "quo" ? "" : thread.contact?.phoneE164 || thread.contact?.phone || "" }),
    listThreadNotes(thread.id, { limit: 160 }),
    listThreadActivity(thread.id, { limit: 260 }),
    listFollowUpTasks({ threadId: thread.id }),
    listCommunicationThreadMembers(thread.id),
  ]);
  const commentsByCall = Object.fromEntries(await Promise.all(calls.map(async (call) => [call.id, await listCallComments(call.id)])));

  const contactTimeline =
    includeContactTimeline && contact?.id
      ? await listContactTimeline(contact.id, { limit: 120 })
      : [];

  return {
    thread: await getThreadById(thread.id),
    contact,
    messages,
    calls: calls.map((call) => ({ ...call, comments: commentsByCall[call.id] || [], tasks: tasks.filter((task) => task.callId === call.id) })),
    notes,
    activity,
    contactTimeline,
    tasks,
    identitySuggestions: recognizeSmsIdentity(messages, contact),
    members,
  };
}

export async function listCommunicationThreadMembers(threadId) {
  if(!isBigIntId(threadId))return [];
  await ensureCommunicationsSchema();
  const rows=await getSqlClient()`
    SELECT member.thread_id,member.user_id,member.can_read,member.can_write,member.created_at,member.last_viewed_at,staff.name,staff.email
    FROM communication_thread_members member JOIN usatii_staff_directory staff ON staff.id=member.user_id
    WHERE member.thread_id=${String(threadId)} AND staff.status='active'
    ORDER BY staff.name
  `;
  return rows.map((row)=>({userId:String(row.user_id),name:row.name||row.email,email:row.email||"",canRead:Boolean(row.can_read),canWrite:Boolean(row.can_write),createdAt:row.created_at,lastViewedAt:row.last_viewed_at||null}));
}

export async function markCommunicationThreadMemberViewed({threadId,userId}={}) {
  if(!isBigIntId(threadId)||!isBigIntId(userId))return null;
  await ensureCommunicationsSchema();
  const rows=await getSqlClient()`UPDATE communication_thread_members SET last_viewed_at=NOW(),updated_at=NOW() WHERE thread_id=${String(threadId)} AND user_id=${String(userId)} AND can_read=TRUE RETURNING last_viewed_at`;
  return rows[0]?.last_viewed_at||null;
}

export async function replaceCommunicationThreadMembers({threadId,members=[],actorUserId=null}={}) {
  if(!isBigIntId(threadId))throw new Error("A valid conversation is required.");
  await ensureCommunicationsSchema();
  const normalized=(Array.isArray(members)?members:[]).map((member)=>({userId:String(member?.userId||""),canRead:member?.canRead!==false,canWrite:member?.canWrite!==false})).filter((member)=>isBigIntId(member.userId));
  const sql=getSqlClient();
  await sql`DELETE FROM communication_thread_members WHERE thread_id=${String(threadId)}`;
  for(const member of normalized){
    await sql`INSERT INTO communication_thread_members (thread_id,user_id,can_read,can_write,added_by_user_id) VALUES (${String(threadId)},${member.userId},${member.canRead},${member.canWrite},${actorUserId&&isBigIntId(actorUserId)?String(actorUserId):null}) ON CONFLICT (thread_id,user_id) DO UPDATE SET can_read=EXCLUDED.can_read,can_write=EXCLUDED.can_write,added_by_user_id=EXCLUDED.added_by_user_id,updated_at=NOW()`;
  }
  return listCommunicationThreadMembers(threadId);
}

export async function canUserAccessCommunicationThread({threadId,userId,write=false}={}) {
  if(!isBigIntId(threadId)||!isBigIntId(userId))return false;
  await ensureCommunicationsSchema();
  const rows=await getSqlClient()`SELECT COUNT(*)::int AS member_count,BOOL_OR(user_id=${String(userId)} AND can_read=TRUE AND (${Boolean(write)}=FALSE OR can_write=TRUE)) AS allowed FROM communication_thread_members WHERE thread_id=${String(threadId)}`;
  return Number(rows[0]?.member_count||0)===0||Boolean(rows[0]?.allowed);
}

export async function createMessage({
  threadId,
  contactId,
  inboxId,
  direction = "outbound",
  channel = "manual",
  body,
  status = "logged",
  externalMessageId = null,
  authorUserId = null,
  attachments = [],
  createdAt = null,
} = {}) {
  const normalizedBody = normalizeText(body, 6000);
  if (!normalizedBody) {
    const error = new Error("Message body is required.");
    error.code = "MESSAGE_INVALID_PAYLOAD";
    throw error;
  }

  const normalizedDirection = normalizeMessageDirection(direction, "outbound");
  const normalizedChannel = normalizeMessageChannel(channel, "manual");
  const normalizedStatus = normalizeMessageStatus(status, "logged");

  const finalContactId = String(contactId || "").trim();
  if (!finalContactId || !isBigIntId(finalContactId)) {
    const error = new Error("Contact id is required.");
    error.code = "MESSAGE_INVALID_PAYLOAD";
    throw error;
  }

  let finalThreadId = String(threadId || "").trim();
  let finalInboxId = String(inboxId || "").trim();

  if (!finalThreadId || !isBigIntId(finalThreadId)) {
    const ensured = await ensureThreadForContact({
      contactId: finalContactId,
      inboxId: finalInboxId || null,
    });
    finalThreadId = String(ensured?.id || "");
    finalInboxId = String(ensured?.inboxId || finalInboxId || "");
  }

  if (!finalInboxId || !isBigIntId(finalInboxId)) {
    const thread = await getThreadById(finalThreadId);
    finalInboxId = String(thread?.inboxId || "");
  }

  if (!finalThreadId || !finalInboxId) {
    const error = new Error("Unable to resolve thread/inbox for message.");
    error.code = "MESSAGE_INVALID_PAYLOAD";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const createdAtIso = createdAt
    ? toIsoDate(createdAt)
    : new Date().toISOString();

  const rows = await sql`
    INSERT INTO communication_messages (
      thread_id,
      contact_id,
      inbox_id,
      direction,
      channel,
      body,
      status,
      external_message_id,
      author_user_id,
      attachments_json,
      created_at,
      updated_at
    )
    VALUES (
      ${finalThreadId},
      ${finalContactId},
      ${finalInboxId},
      ${normalizedDirection},
      ${normalizedChannel},
      ${normalizedBody},
      ${normalizedStatus},
      ${normalizeText(externalMessageId || "", 200) || null},
      ${authorUserId || null},
      ${JSON.stringify(Array.isArray(attachments) ? attachments : [])}::jsonb,
      ${createdAtIso},
      ${createdAtIso}
    )
    RETURNING
      id,
      thread_id,
      contact_id,
      inbox_id,
      direction,
      channel,
      body,
      status,
      external_message_id,
      author_user_id,
      attachments_json,
      created_at,
      updated_at
  `;

  const message = mapMessage(rows[0]);

  const preview = buildThreadPreview({
    type: "message",
    direction: normalizedDirection,
    body: normalizedBody,
  });

  const isInbound = normalizedDirection === "inbound";
  const isOutbound = normalizedDirection === "outbound";

  await updateThreadSnapshot({
    threadId: finalThreadId,
    preview,
    touchInboundAt: isInbound,
    touchOutboundAt: isOutbound,
    unreadDelta: isInbound ? 1 : 0,
    status: "open",
    activityAt: createdAtIso,
  });

  await ensureCommunicationsSchema();
  await sql`
    UPDATE communication_contacts
    SET last_activity_at = ${createdAtIso},
        updated_at = NOW()
    WHERE id = ${finalContactId}
  `;

  await createActivity({
    type: isInbound ? "inbound_message" : "outbound_message",
    actorUserId: authorUserId,
    contactId: finalContactId,
    threadId: finalThreadId,
    messageId: message?.id,
    metadata: {
      channel: normalizedChannel,
      status: normalizedStatus,
      bodyPreview: normalizedBody.slice(0, 140),
    },
    createdAt: createdAtIso,
  });

  return {
    message,
    thread: await getThreadById(finalThreadId),
  };
}

export async function createCall({
  threadId,
  contactId,
  inboxId,
  direction = "outbound",
  status = "logged",
  startedAt = null,
  endedAt = null,
  durationSeconds = 0,
  notes = "",
  transcriptText = "",
  summaryText = "",
  nextSteps = [],
  recordingUrl = "",
  recordingStatus = "",
  callType = "call",
  transcriptSegments = [],
  intelligence = {},
  tags = [],
  assignedToUserId = null,
  assignedTeamKey = "",
  callbackStatus = "none",
  callbackDueAt = null,
  recordingExpiresAt = null,
  externalCallId = "",
  initiatedByUserId = null,
  fromNumber = "",
  toNumber = "",
  generateSummary = true,
} = {}) {
  const finalContactId = String(contactId || "").trim();
  if (!finalContactId || !isBigIntId(finalContactId)) {
    const error = new Error("Contact id is required.");
    error.code = "CALL_INVALID_PAYLOAD";
    throw error;
  }

  let finalThreadId = String(threadId || "").trim();
  let finalInboxId = String(inboxId || "").trim();

  if (!finalThreadId || !isBigIntId(finalThreadId)) {
    const ensured = await ensureThreadForContact({
      contactId: finalContactId,
      inboxId: finalInboxId || null,
    });
    finalThreadId = String(ensured?.id || "");
    finalInboxId = String(ensured?.inboxId || finalInboxId || "");
  }

  if (!finalInboxId || !isBigIntId(finalInboxId)) {
    const thread = await getThreadById(finalThreadId);
    finalInboxId = String(thread?.inboxId || "");
  }

  const normalizedDirection = normalizeCallDirection(direction, "outbound");
  const normalizedStatus = normalizeCallStatus(status, "logged");
  const startedAtIso = startedAt
    ? toIsoDate(startedAt)
    : new Date().toISOString();
  const endedAtIso = endedAt ? toIsoDate(endedAt) : null;

  const fromE164 = normalizePhoneToE164(fromNumber);
  const toE164 = normalizePhoneToE164(toNumber);

  let resolvedSummaryText = normalizeText(summaryText, 14_000);
  let resolvedNextSteps = Array.isArray(nextSteps)
    ? nextSteps.map((item) => normalizeText(item, 300)).filter(Boolean)
    : [];

  const normalizedNotes = normalizeText(notes, 20_000);
  const normalizedTranscript = normalizeText(transcriptText, 40_000);
  const normalizedRecordingUrl = normalizeText(recordingUrl, 2000);
  const resolvedRecordingStatus = inferRecordingStatus({
    recordingStatus: normalizeRecordingStatus(recordingStatus, ""),
    recordingUrl: normalizedRecordingUrl,
    status: normalizedStatus,
    endedAt: endedAtIso,
    durationSeconds,
  });

  if (
    !resolvedSummaryText &&
    generateSummary &&
    (normalizedTranscript || normalizedNotes)
  ) {
    const generated = await generateCallSummary({
      transcriptText: normalizedTranscript,
      notesText: normalizedNotes,
      threadContextText: "",
    });
    resolvedSummaryText = (generated.summaryBullets || []).join("\n");
    if (resolvedNextSteps.length === 0) {
      resolvedNextSteps = Array.isArray(generated.nextSteps)
        ? generated.nextSteps
        : [];
    }
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  const rows = await sql`
    INSERT INTO communication_calls (
      thread_id,
      contact_id,
      inbox_id,
      direction,
      status,
      started_at,
      ended_at,
      duration_seconds,
      from_number_e164,
      to_number_e164,
      recording_url,
      recording_status,
      transcript_text,
      transcript_segments_json,
      intelligence_json,
      tags_json,
      call_type,
      assigned_to_user_id,
      assigned_team_key,
      callback_status,
      callback_due_at,
      callback_resolved_at,
      callback_resolved_by_user_id,
      recording_expires_at,
      recording_deleted_at,
      summary_text,
      next_steps_json,
      external_call_id,
      initiated_by_user_id,
      created_at,
      updated_at
    )
    VALUES (
      ${finalThreadId},
      ${finalContactId},
      ${finalInboxId},
      ${normalizedDirection},
      ${normalizedStatus},
      ${startedAtIso},
      ${endedAtIso},
      ${clampNumber(durationSeconds, { min: 0, max: 172800, fallback: 0 })},
      ${fromE164 || null},
      ${toE164 || null},
      ${normalizedRecordingUrl || null},
      ${resolvedRecordingStatus || null},
      ${normalizedTranscript || null},
      ${JSON.stringify(Array.isArray(transcriptSegments) ? transcriptSegments.slice(0, 4000) : [])}::jsonb,
      ${JSON.stringify(intelligence && typeof intelligence === "object" ? intelligence : {})}::jsonb,
      ${JSON.stringify(Array.isArray(tags) ? tags.map((item) => normalizeText(item, 80)).filter(Boolean).slice(0, 30) : [])}::jsonb,
      ${callType === "voicemail" ? "voicemail" : "call"},
      ${isBigIntId(assignedToUserId) ? String(assignedToUserId) : null},
      ${normalizeText(assignedTeamKey, 80) || null},
      ${["needed", "scheduled", "resolved"].includes(callbackStatus) ? callbackStatus : "none"},
      ${toIsoOrNull(callbackDueAt)},
      ${callbackStatus === "resolved" ? startedAtIso : null},
      ${callbackStatus === "resolved" && isBigIntId(initiatedByUserId) ? String(initiatedByUserId) : null},
      ${toIsoOrNull(recordingExpiresAt)},
      ${null},
      ${resolvedSummaryText || null},
      ${JSON.stringify(resolvedNextSteps || [])}::jsonb,
      ${normalizeText(externalCallId, 300) || null},
      ${initiatedByUserId || null},
      ${startedAtIso},
      ${startedAtIso}
    )
    RETURNING
      id,
      thread_id,
      contact_id,
      inbox_id,
      direction,
      status,
      started_at,
      ended_at,
      duration_seconds,
      from_number_e164,
      to_number_e164,
      recording_url,
      recording_status,
      transcript_text,
      transcript_segments_json,
      intelligence_json,
      tags_json,
      call_type,
      assigned_to_user_id,
      assigned_team_key,
      callback_status,
      callback_due_at,
      callback_resolved_at,
      callback_resolved_by_user_id,
      recording_expires_at,
      recording_deleted_at,
      summary_text,
      next_steps_json,
      external_call_id,
      initiated_by_user_id,
      created_at,
      updated_at
  `;

  const call = mapCall(rows[0]);

  const isInbound = normalizedDirection === "inbound";
  const isOutbound = normalizedDirection === "outbound";
  const isMissed = normalizedStatus === "missed";

  const preview = isMissed
    ? "Missed call"
    : buildThreadPreview({
        type: "call",
        direction: normalizedDirection,
        durationSeconds: call?.durationSeconds,
      });

  await updateThreadSnapshot({
    threadId: finalThreadId,
    preview,
    touchInboundAt: isInbound,
    touchOutboundAt: isOutbound,
    unreadDelta: isInbound ? 1 : 0,
    status: "open",
    activityAt: startedAtIso,
  });

  await sql`
    UPDATE communication_contacts
    SET last_activity_at = ${startedAtIso},
        updated_at = NOW()
    WHERE id = ${finalContactId}
  `;

  const activityType = isMissed
    ? "missed_call"
    : isInbound
      ? "inbound_call"
      : "outbound_call";

  await createActivity({
    type: activityType,
    actorUserId: initiatedByUserId,
    contactId: finalContactId,
    threadId: finalThreadId,
    callId: call?.id,
    metadata: {
      status: normalizedStatus,
      durationSeconds: call?.durationSeconds || 0,
      hasSummary: Boolean(resolvedSummaryText),
    },
    createdAt: startedAtIso,
  });

  if (resolvedSummaryText) {
    await createActivity({
      type: "summary_generated",
      actorUserId: initiatedByUserId,
      contactId: finalContactId,
      threadId: finalThreadId,
      callId: call?.id,
      metadata: {
        source: "call",
      },
      createdAt: startedAtIso,
    });
  }

  if (normalizedNotes) {
    await createNote({
      contactId: finalContactId,
      threadId: finalThreadId,
      body: normalizedNotes,
      authorUserId: initiatedByUserId,
      attachments: [],
      createdAt: startedAtIso,
      suppressActivity: false,
    });
  }

  return {
    call,
    thread: await getThreadById(finalThreadId),
  };
}

export async function getCallById(callId) {
  const normalizedCallId = String(callId || "").trim();
  if (!normalizedCallId || !isBigIntId(normalizedCallId)) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      thread_id,
      contact_id,
      inbox_id,
      direction,
      status,
      started_at,
      ended_at,
      duration_seconds,
      from_number_e164,
      to_number_e164,
      recording_url,
      recording_status,
      transcript_text,
      transcript_segments_json,
      intelligence_json,
      tags_json,
      call_type,
      assigned_to_user_id,
      assigned_team_key,
      callback_status,
      callback_due_at,
      callback_resolved_at,
      callback_resolved_by_user_id,
      recording_expires_at,
      recording_deleted_at,
      summary_text,
      next_steps_json,
      external_call_id,
      initiated_by_user_id,
      created_at,
      updated_at
    FROM communication_calls
    WHERE id = ${normalizedCallId}
    LIMIT 1
  `;

  return mapCall(rows[0]);
}

export async function getCallByExternalCallId({
  externalCallId,
  inboxId = null,
} = {}) {
  const normalizedExternalCallId = normalizeText(externalCallId, 300);
  if (!normalizedExternalCallId) return null;

  const normalizedInboxId = String(inboxId || "").trim();

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows =
    normalizedInboxId && isBigIntId(normalizedInboxId)
      ? await sql`
        SELECT
          id,
          thread_id,
          contact_id,
          inbox_id,
          direction,
          status,
          started_at,
          ended_at,
          duration_seconds,
          from_number_e164,
          to_number_e164,
          recording_url,
          recording_status,
          transcript_text,
          summary_text,
          next_steps_json,
          external_call_id,
          initiated_by_user_id,
          created_at,
          updated_at
        FROM communication_calls
        WHERE external_call_id = ${normalizedExternalCallId}
          AND inbox_id = ${normalizedInboxId}
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      `
      : await sql`
        SELECT
          id,
          thread_id,
          contact_id,
          inbox_id,
          direction,
          status,
          started_at,
          ended_at,
          duration_seconds,
          from_number_e164,
          to_number_e164,
          recording_url,
          recording_status,
          transcript_text,
          summary_text,
          next_steps_json,
          external_call_id,
          initiated_by_user_id,
          created_at,
          updated_at
        FROM communication_calls
        WHERE external_call_id = ${normalizedExternalCallId}
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      `;

  return mapCall(rows[0]);
}

export async function updateCallById({
  callId,
  patch = {},
  actorUserId = null,
} = {}) {
  const existing = await getCallById(callId);
  if (!existing) {
    const error = new Error("Call not found.");
    error.code = "CALL_NOT_FOUND";
    throw error;
  }

  const transcriptText = normalizeText(
    patch?.transcriptText ?? existing.transcriptText,
    40_000,
  );
  const notesText = normalizeText(patch?.notes ?? "", 20_000);
  let summaryText = normalizeText(
    patch?.summaryText ?? existing.summaryText,
    14_000,
  );
  let nextSteps = Array.isArray(patch?.nextSteps)
    ? patch.nextSteps.map((item) => normalizeText(item, 300)).filter(Boolean)
    : Array.isArray(existing.nextStepsJson)
      ? existing.nextStepsJson
      : [];
  const transcriptSegments = Array.isArray(patch?.transcriptSegments)
    ? patch.transcriptSegments.slice(0, 4000)
    : existing.transcriptSegmentsJson || [];
  const intelligence = patch?.intelligence && typeof patch.intelligence === "object"
    ? patch.intelligence
    : existing.intelligenceJson || {};
  const tags = Array.isArray(patch?.tags)
    ? patch.tags.map((item) => normalizeText(item, 80)).filter(Boolean).slice(0, 30)
    : existing.tagsJson || [];
  const assignedToUserId = isBigIntId(patch?.assignedToUserId) ? String(patch.assignedToUserId) : (patch?.assignedToUserId === null ? null : existing.assignedToUserId);
  const assignedTeamKey = normalizeText(patch?.assignedTeamKey ?? existing.assignedTeamKey, 80);
  const callbackStatus = ["none", "needed", "scheduled", "resolved"].includes(String(patch?.callbackStatus || "")) ? String(patch.callbackStatus) : existing.callbackStatus || "none";
  const callbackDueAt = patch?.callbackDueAt === null ? null : (toIsoOrNull(patch?.callbackDueAt) || existing.callbackDueAt);
  const callbackResolvedAt = callbackStatus === "resolved" ? (existing.callbackResolvedAt || new Date().toISOString()) : null;

  const shouldRegenerateSummary = Boolean(patch?.regenerateSummary);
  if (shouldRegenerateSummary) {
    const generated = await generateCallSummary({
      transcriptText,
      notesText,
      threadContextText: "",
    });
    summaryText = (generated.summaryBullets || []).join("\n");
    nextSteps = Array.isArray(generated.nextSteps)
      ? generated.nextSteps
      : nextSteps;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE communication_calls
    SET
      transcript_text = ${transcriptText || null},
      transcript_segments_json = ${JSON.stringify(transcriptSegments)}::jsonb,
      intelligence_json = ${JSON.stringify(intelligence)}::jsonb,
      tags_json = ${JSON.stringify(tags)}::jsonb,
      assigned_to_user_id = ${assignedToUserId},
      assigned_team_key = ${assignedTeamKey || null},
      callback_status = ${callbackStatus},
      callback_due_at = ${callbackDueAt},
      callback_resolved_at = ${callbackResolvedAt},
      callback_resolved_by_user_id = ${callbackStatus === "resolved" ? String(actorUserId || "") || null : null},
      summary_text = ${summaryText || null},
      next_steps_json = ${JSON.stringify(nextSteps || [])}::jsonb,
      updated_at = NOW()
    WHERE id = ${existing.id}
    RETURNING
      id,
      thread_id,
      contact_id,
      inbox_id,
      direction,
      status,
      started_at,
      ended_at,
      duration_seconds,
      from_number_e164,
      to_number_e164,
      recording_url,
      recording_status,
      transcript_text,
      transcript_segments_json,
      intelligence_json,
      tags_json,
      call_type,
      assigned_to_user_id,
      assigned_team_key,
      callback_status,
      callback_due_at,
      callback_resolved_at,
      callback_resolved_by_user_id,
      recording_expires_at,
      recording_deleted_at,
      summary_text,
      next_steps_json,
      external_call_id,
      initiated_by_user_id,
      created_at,
      updated_at
  `;

  if (shouldRegenerateSummary) {
    await createActivity({
      type: "summary_generated",
      actorUserId,
      contactId: existing.contactId,
      threadId: existing.threadId,
      callId: existing.id,
      metadata: { source: "regenerate" },
    });
  }

  return mapCall(rows[0]);
}

export async function listCalls({ limit = 120, cursor = 0, inboxId = null } = {}) {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 300,
    fallback: 120,
  });
  const normalizedOffset = clampNumber(cursor, {
    min: 0,
    max: 20_000,
    fallback: 0,
  });
  const normalizedInboxId = normalizeText(inboxId, 160);

  const rows = normalizedInboxId ? await sql`
    SELECT
      id,
      thread_id,
      contact_id,
      inbox_id,
      direction,
      status,
      started_at,
      ended_at,
      duration_seconds,
      from_number_e164,
      to_number_e164,
      recording_url,
      recording_status,
      transcript_text,
      summary_text,
      next_steps_json,
      external_call_id,
      initiated_by_user_id,
      created_at,
      updated_at
    FROM communication_calls
    WHERE inbox_id = ${normalizedInboxId}
    ORDER BY created_at DESC, id DESC
    LIMIT ${normalizedLimit}
    OFFSET ${normalizedOffset}
  ` : await sql`
    SELECT
      id,
      thread_id,
      contact_id,
      inbox_id,
      direction,
      status,
      started_at,
      ended_at,
      duration_seconds,
      from_number_e164,
      to_number_e164,
      recording_url,
      recording_status,
      transcript_text,
      summary_text,
      next_steps_json,
      external_call_id,
      initiated_by_user_id,
      created_at,
      updated_at
    FROM communication_calls
    ORDER BY created_at DESC, id DESC
    LIMIT ${normalizedLimit}
    OFFSET ${normalizedOffset}
  `;

  const items = rows.map(mapCall).filter(Boolean);
  const nextCursor =
    items.length >= normalizedLimit
      ? String(normalizedOffset + normalizedLimit)
      : null;

  return {
    items,
    nextCursor,
  };
}

export async function createNote({
  contactId,
  threadId = null,
  body,
  authorUserId = null,
  attachments = [],
  createdAt = null,
  suppressActivity = false,
} = {}) {
  const normalizedBody = normalizeText(body, 8000);
  if (!normalizedBody) {
    const error = new Error("Note body is required.");
    error.code = "NOTE_INVALID_PAYLOAD";
    throw error;
  }

  const normalizedContactId = String(contactId || "").trim();
  const normalizedThreadId = threadId ? String(threadId).trim() : null;

  if (!normalizedContactId || !isBigIntId(normalizedContactId)) {
    const error = new Error("Contact id is required.");
    error.code = "NOTE_INVALID_PAYLOAD";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const createdAtIso = createdAt
    ? toIsoDate(createdAt)
    : new Date().toISOString();

  const rows = await sql`
    INSERT INTO communication_notes (
      contact_id,
      thread_id,
      body,
      author_user_id,
      attachments_json,
      created_at
    )
    VALUES (
      ${normalizedContactId},
      ${normalizedThreadId || null},
      ${normalizedBody},
      ${authorUserId || null},
      ${JSON.stringify(Array.isArray(attachments) ? attachments : [])}::jsonb,
      ${createdAtIso}
    )
    RETURNING
      id,
      contact_id,
      thread_id,
      body,
      author_user_id,
      attachments_json,
      created_at
  `;

  const note = mapNote(rows[0]);

  await sql`
    UPDATE communication_contacts
    SET last_activity_at = ${createdAtIso},
        updated_at = NOW()
    WHERE id = ${normalizedContactId}
  `;

  if (normalizedThreadId && isBigIntId(normalizedThreadId)) {
    await updateThreadSnapshot({
      threadId: normalizedThreadId,
      preview: buildThreadPreview({ type: "note" }),
      status: "open",
      activityAt: createdAtIso,
    });
  }

  if (!suppressActivity) {
    await createActivity({
      type: "note_created",
      actorUserId: authorUserId,
      contactId: normalizedContactId,
      threadId: normalizedThreadId,
      metadata: {
        bodyPreview: normalizedBody.slice(0, 140),
      },
      createdAt: createdAtIso,
    });
  }

  return note;
}

export async function updateThreadStatus({
  threadId,
  status,
  actorUserId = null,
} = {}) {
  const normalizedThreadId = String(threadId || "").trim();
  if (!normalizedThreadId || !isBigIntId(normalizedThreadId)) {
    const error = new Error("Thread id is required.");
    error.code = "THREAD_NOT_FOUND";
    throw error;
  }

  const existing = await getThreadById(normalizedThreadId);
  if (!existing) {
    const error = new Error("Thread not found.");
    error.code = "THREAD_NOT_FOUND";
    throw error;
  }

  const normalizedStatus = normalizeThreadStatus(status, existing.status);
  const nextUnread = normalizedStatus === "open" ? existing.unreadCount : 0;

  const updated = await updateThreadSnapshot({
    threadId: normalizedThreadId,
    preview:
      existing.lastPreview ||
      (normalizedStatus === "closed"
        ? "Conversation closed"
        : "Conversation reopened"),
    status: normalizedStatus,
    unreadAbsolute: nextUnread,
    activityAt: new Date().toISOString(),
  });

  await createActivity({
    type: normalizedStatus === "closed" ? "thread_closed" : "thread_reopened",
    actorUserId,
    contactId: existing.contactId,
    threadId: existing.id,
    metadata: {
      fromStatus: existing.status,
      toStatus: normalizedStatus,
    },
  });

  return updated;
}

export async function getCommunicationsBootstrap({
  user,
  capabilities = {},
  lightweight = false,
  syncProvider = false,
} = {}) {
  await ensureCommunicationsSchema();
  const permissions = getCommunicationsPermissions({ user, capabilities });
  const defaultInbox = await getDefaultInbox();
  const providerState = resolveCommunicationsProvider({
    providerName: defaultInbox?.provider || "",
    user,
  });

  const baseSnapshot = {
    currentUser: {
      canViewInstallerChats: capabilities.pages?.['installer-chats']?.view === true,
      canMessageInstallers: capabilities.pages?.['installer-chats']?.write === true,
      id: String(user?.id || ""),
      name: user?.name || user?.email || "",
      email: user?.email || "",
      role: user?.role || "",
      status: user?.status || "",
      isOwner: Boolean(user?.isOwner),
    },
    permissions,
    provider: {
      name: providerState.providerName,
      isManual: providerState.isManual,
      supportsSmsSend: Boolean(providerState.supportsSmsSend),
      supportsVoiceDial: Boolean(providerState.supportsVoiceDial),
      supportsWebhook: Boolean(providerState.supportsWebhook),
      supportsBrowserSoftphone: Boolean(providerState.supportsBrowserSoftphone),
      supportsEventBridge: Boolean(providerState.supportsEventBridge),
      softphone: permissions.canWrite ? (providerState.softphone || { enabled: false }) : { enabled: false },
      availableProviders: providerState.availableProviders || [
        DEFAULT_COMMUNICATIONS_PROVIDER,
        "manual",
        "mock",
      ],
      defaultPhoneNumber: providerState.defaultPhoneNumber || "",
      callCenterConfig: providerState.callCenterConfig || {},
      callEventWebhook: providerState.callEventWebhook || null,
      upstreamSources: providerState.upstreamSources || {},
    },
    defaultInbox,
  };

  if (lightweight) return baseSnapshot;

  let voipMsSync = { enabled: true, skipped: true, reason: "background_only" };
  if (syncProvider) {
    try {
      voipMsSync = await syncVoipMsMissedCalls();
    } catch {
      voipMsSync = { enabled: true, skipped: true, reason: "sync_failed" };
    }
  }

  const [
    allInboxes,
    teamMembers,
    communicationTeams,
    contactAccounts,
    customFieldDefinitions,
  ] = await Promise.all([
    listInboxes(),
    listTeamMembers(),
    listCommunicationTeams(),
    listContactAccounts(),
    listCustomFieldDefinitions({ includeInactive: true }),
  ]);
  const inboxes = allInboxes.filter((inbox) => canAccessCommunicationsInbox({ user, inbox }));
  const firstInbox = inboxes.find((inbox) => inbox.isDefault) || inboxes[0] || null;
  const initialTab = String(firstInbox?.provider || "").trim().toLowerCase() === "asterisk" ? "calls" : "chats";
  const visibleThreadSnapshot = firstInbox ? await listThreads({
    tab: initialTab,
    status: initialTab === "calls" ? "" : "open",
    inboxId: firstInbox.id,
    limit: 40,
    cursor: "0",
  }) : { items: [], nextCursor: null };

  return {
    ...baseSnapshot,
    provider: {
      ...baseSnapshot.provider,
      upstreamSources: {
        ...(providerState.upstreamSources || {}),
        voipms: {
          ...(providerState.upstreamSources?.voipms || {}),
          lastSync: voipMsSync,
        },
      },
    },
    inboxes,
    teamMembers,
    communicationTeams,
    contactAccounts,
    customFieldDefinitions,
    defaultInbox: firstInbox,
    initialThreads: visibleThreadSnapshot.items,
    initialNextCursor: visibleThreadSnapshot.nextCursor,
  };
}

export async function listActivity({
  range = "7d",
  filter = "all",
  actorUserId = "",
  limit = 120,
  cursor = "0",
} = {}) {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 400,
    fallback: 120,
  });
  const normalizedOffset = clampNumber(cursor, {
    min: 0,
    max: 20_000,
    fallback: 0,
  });
  const normalizedRange = String(range || "")
    .trim()
    .toLowerCase();
  const normalizedFilter = String(filter || "all")
    .trim()
    .toLowerCase();
  const normalizedActorId = String(actorUserId || "").trim();
  const rangeStart =
    normalizedRange === "today"
      ? new Date(new Date().setHours(0, 0, 0, 0)).toISOString()
      : normalizedRange === "7d"
        ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
        : normalizedRange === "30d"
          ? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
          : null;
  const activityTypes =
    normalizedFilter === "calls"
      ? ["inbound_call", "outbound_call", "missed_call"]
      : normalizedFilter === "messages"
        ? ["inbound_message", "outbound_message"]
        : normalizedFilter === "missed"
          ? ["missed_call"]
          : null;

  const rows = await sql`
    SELECT
      a.id,
      a.type,
      a.actor_user_id,
      a.contact_id,
      a.thread_id,
      a.message_id,
      a.call_id,
      a.metadata_json,
      a.created_at,
      u.name AS actor_name,
      c.name AS contact_name
    FROM communication_activity a
    LEFT JOIN usatii_staff_directory u ON u.id = a.actor_user_id
    LEFT JOIN communication_contacts c ON c.id = a.contact_id
    WHERE (${rangeStart}::timestamptz IS NULL OR a.created_at >= ${rangeStart}::timestamptz)
      AND (${activityTypes}::text[] IS NULL OR a.type = ANY(${activityTypes}::text[]))
      AND (
        ${normalizedActorId && isBigIntId(normalizedActorId) ? normalizedActorId : null}::bigint IS NULL
        OR a.actor_user_id = ${normalizedActorId && isBigIntId(normalizedActorId) ? normalizedActorId : null}::bigint
      )
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT ${normalizedLimit + 1}
    OFFSET ${normalizedOffset}
  `;
  const mapped = rows.map(mapActivity).filter(Boolean);
  const hasMore = mapped.length > normalizedLimit;
  const items = mapped.slice(0, normalizedLimit);
  const nextCursor = hasMore
    ? String(normalizedOffset + normalizedLimit)
    : null;

  return {
    items,
    nextCursor,
  };
}

async function getOmnichannelResponseMetrics(sql, { startAt, endAt, inboxId = null, readableInboxIds = null }) {
  return sql`
    WITH communication_ordered AS (
      SELECT
        m.id,
        m.thread_id,
        m.direction,
        m.created_at,
        LAG(m.direction) OVER (PARTITION BY m.thread_id ORDER BY m.created_at, m.id) AS previous_direction
      FROM communication_messages m
      JOIN communication_threads t ON t.id = m.thread_id
      JOIN communication_contacts c ON c.id = t.contact_id
      WHERE c.phone_e164 IS NOT NULL AND c.phone_e164 <> ''
        AND (${readableInboxIds}::bigint[] IS NULL OR t.inbox_id=ANY(${readableInboxIds}::bigint[]))
        AND (${inboxId}::bigint IS NULL OR t.inbox_id = ${inboxId}::bigint)
    ), communication_responses AS (
      SELECT inbound.created_at AS inbound_at, response.created_at AS response_at
      FROM communication_ordered inbound
      JOIN LATERAL (
        SELECT outbound.created_at
        FROM communication_messages outbound
        WHERE outbound.thread_id = inbound.thread_id
          AND outbound.direction = 'outbound'
          AND outbound.status IN ('sent', 'delivered', 'read', 'logged')
          AND (outbound.created_at, outbound.id) > (inbound.created_at, inbound.id)
        ORDER BY outbound.created_at, outbound.id
        LIMIT 1
      ) response ON TRUE
      WHERE inbound.direction = 'inbound'
        AND inbound.previous_direction IS DISTINCT FROM 'inbound'
        AND inbound.created_at >= ${startAt} AND inbound.created_at < ${endAt}
        AND response.created_at < ${endAt}
    ), live_chat_ordered AS (
      SELECT
        m.id,
        m.conversation_id,
        m.sender_role,
        m.created_at,
        LAG(m.sender_role) OVER (PARTITION BY m.conversation_id ORDER BY m.created_at, m.id) AS previous_role
      FROM live_chat_messages m
      JOIN live_chat_conversations c ON c.id = m.conversation_id
      WHERE ${inboxId}::bigint IS NULL
        AND c.visitor_phone IS NOT NULL AND BTRIM(c.visitor_phone) <> ''
    ), live_chat_responses AS (
      SELECT inbound.created_at AS inbound_at, response.created_at AS response_at
      FROM live_chat_ordered inbound
      JOIN LATERAL (
        SELECT staff.created_at
        FROM live_chat_messages staff
        WHERE staff.conversation_id = inbound.conversation_id
          AND staff.sender_role = 'staff'
          AND (staff.created_at, staff.id) > (inbound.created_at, inbound.id)
        ORDER BY staff.created_at, staff.id
        LIMIT 1
      ) response ON TRUE
      WHERE inbound.sender_role = 'visitor'
        AND inbound.previous_role IS DISTINCT FROM 'visitor'
        AND inbound.created_at >= ${startAt} AND inbound.created_at < ${endAt}
        AND response.created_at < ${endAt}
    ), lead_responses AS (
      SELECT created_at AS inbound_at, first_contacted_at AS response_at
      FROM app_leads
      WHERE ${inboxId}::bigint IS NULL
        AND phone IS NOT NULL AND BTRIM(phone) <> ''
        AND created_at >= ${startAt} AND created_at < ${endAt}
        AND first_contacted_at IS NOT NULL AND first_contacted_at < ${endAt}
    ), responses AS (
      SELECT * FROM communication_responses
      UNION ALL SELECT * FROM live_chat_responses
      UNION ALL SELECT * FROM lead_responses
    )
    SELECT
      COALESCE(AVG(EXTRACT(EPOCH FROM (response_at - inbound_at))), 0)::numeric AS average_seconds,
      COUNT(*) FILTER (WHERE response_at <= inbound_at + INTERVAL '30 minutes')::int AS within_sla,
      COUNT(*)::int AS eligible
    FROM responses
  `;
}

export async function reconcileStaleCommunicationCalls({ ringingMinutes = 30, activeHours = 12 } = {}) {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const ringingCutoff = new Date(Date.now() - clampNumber(ringingMinutes, { min: 5, max: 240, fallback: 30 }) * 60_000).toISOString();
  const sessionCutoff = new Date(Date.now() - clampNumber(activeHours, { min: 1, max: 48, fallback: 12 }) * 3_600_000).toISOString();
  const sessions = await sql`
    UPDATE communication_call_sessions
    SET status = CASE WHEN answered_at IS NULL THEN 'missed' ELSE 'ended' END,
        ended_at = COALESCE(ended_at, NOW()),
        version = version + 1,
        updated_at = NOW()
    WHERE status IN ('ringing','accepted','connecting','active','held','transferring')
      AND (ended_at IS NOT NULL OR updated_at < ${sessionCutoff})
    RETURNING id
  `;
  const calls = await sql`
    UPDATE communication_calls
    SET status = 'failed', ended_at = COALESCE(ended_at, NOW()), updated_at = NOW()
    WHERE status = 'ringing' AND created_at < ${ringingCutoff}
    RETURNING id
  `;
  return { sessionsReconciled: sessions.length, callsReconciled: calls.length };
}

export async function getAnalyticsSnapshot(filters = {}) {
  await Promise.all([ensureCommunicationsSchema(), ensureLiveChatSchema(), ensureAppLeadsSchema()]);
  const sql = getSqlClient();
  const viewer = currentDashboardAcl()?.user;
  const readableInboxIds = viewer ? (await listInboxes()).filter(inbox => canAccessCommunicationsInbox({ user: viewer, inbox })).map(inbox => inbox.id) : null;
  const endAt = toIsoOrNull(filters.endAt) || new Date().toISOString();
  const startAt = toIsoOrNull(filters.startAt) || new Date(Date.now() - 30 * 86_400_000).toISOString();
  const spanMs = Math.max(60_000, new Date(endAt).getTime() - new Date(startAt).getTime());
  const previousStart = new Date(new Date(startAt).getTime() - spanMs).toISOString();
  const inboxId = isBigIntId(filters.inboxId) ? String(filters.inboxId) : null;
  const userId = isBigIntId(filters.userId) ? String(filters.userId) : null;
  const direction = CALL_DIRECTION_SET.has(filters.direction) ? filters.direction : null;
  const tag = normalizeText(filters.tag, 80) || null;
  const outcome = normalizeText(filters.outcome, 120) || null;
  const team = normalizeText(filters.team, 80) || null;
  const propertyKey = normalizeText(filters.contactPropertyKey, 120) || null;
  const propertyValue = normalizeText(filters.contactPropertyValue, 240) || null;
  const [metricsRows, previousRows, peakRows, staffRows, responseRows, eventRows, routeRows, queueRows, drillRows, dailyCallRows, dailyMessageRows, dailyConversationRows, busyTimeRows, memberPerformanceRows] = await Promise.all([
    sql`SELECT COUNT(*)::int total,COUNT(*) FILTER (WHERE c.status IN ('answered','ended','logged'))::int answered,COUNT(*) FILTER (WHERE c.status='missed')::int missed,COUNT(*) FILTER (WHERE c.status='missed' AND c.duration_seconds=0)::int abandoned,COALESCE(SUM(c.duration_seconds),0)::numeric talk_seconds,COALESCE(AVG(c.duration_seconds),0)::numeric avg_talk_seconds,COUNT(*) FILTER (WHERE c.callback_status IN ('needed','scheduled'))::int callbacks_open,COUNT(*) FILTER (WHERE c.callback_status='resolved')::int callbacks_resolved,COUNT(*) FILTER (WHERE c.callback_status='resolved' AND (c.callback_due_at IS NULL OR c.callback_resolved_at<=c.callback_due_at))::int callbacks_in_sla FROM communication_calls c JOIN communication_contacts ct ON ct.id=c.contact_id WHERE c.created_at>=${startAt} AND c.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${userId}::bigint IS NULL OR c.initiated_by_user_id=${userId}::bigint OR c.assigned_to_user_id=${userId}::bigint) AND (${direction}::text IS NULL OR c.direction=${direction}) AND (${tag}::text IS NULL OR c.tags_json ? ${tag}) AND (${outcome}::text IS NULL OR c.intelligence_json->>'outcome'=${outcome}) AND (${team}::text IS NULL OR c.assigned_team_key=${team}) AND (${propertyKey}::text IS NULL OR ct.custom_properties_json->>${propertyKey}=${propertyValue})`,
    sql`SELECT COUNT(*)::int total FROM communication_calls c JOIN communication_contacts ct ON ct.id=c.contact_id WHERE c.created_at>=${previousStart} AND c.created_at<${startAt} AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${userId}::bigint IS NULL OR c.initiated_by_user_id=${userId}::bigint OR c.assigned_to_user_id=${userId}::bigint) AND (${direction}::text IS NULL OR c.direction=${direction}) AND (${tag}::text IS NULL OR c.tags_json ? ${tag}) AND (${outcome}::text IS NULL OR c.intelligence_json->>'outcome'=${outcome}) AND (${team}::text IS NULL OR c.assigned_team_key=${team}) AND (${propertyKey}::text IS NULL OR ct.custom_properties_json->>${propertyKey}=${propertyValue})`,
    sql`SELECT EXTRACT(HOUR FROM c.created_at)::int AS hour_of_day,COUNT(*)::int count FROM communication_calls c JOIN communication_contacts ct ON ct.id=c.contact_id WHERE c.created_at>=${startAt} AND c.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${userId}::bigint IS NULL OR c.initiated_by_user_id=${userId}::bigint OR c.assigned_to_user_id=${userId}::bigint) AND (${direction}::text IS NULL OR c.direction=${direction}) AND (${tag}::text IS NULL OR c.tags_json ? ${tag}) AND (${outcome}::text IS NULL OR c.intelligence_json->>'outcome'=${outcome}) AND (${team}::text IS NULL OR c.assigned_team_key=${team}) AND (${propertyKey}::text IS NULL OR ct.custom_properties_json->>${propertyKey}=${propertyValue}) GROUP BY hour_of_day ORDER BY hour_of_day`,
    sql`SELECT COALESCE(u.name,u.email,'Unassigned') staff_name,COUNT(*)::int count,COALESCE(SUM(c.duration_seconds),0)::numeric talk_seconds FROM communication_calls c JOIN communication_contacts ct ON ct.id=c.contact_id LEFT JOIN usatii_staff_directory u ON u.id=COALESCE(c.assigned_to_user_id,c.initiated_by_user_id) WHERE c.created_at>=${startAt} AND c.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${userId}::bigint IS NULL OR c.initiated_by_user_id=${userId}::bigint OR c.assigned_to_user_id=${userId}::bigint) AND (${direction}::text IS NULL OR c.direction=${direction}) AND (${tag}::text IS NULL OR c.tags_json ? ${tag}) AND (${outcome}::text IS NULL OR c.intelligence_json->>'outcome'=${outcome}) AND (${team}::text IS NULL OR c.assigned_team_key=${team}) AND (${propertyKey}::text IS NULL OR ct.custom_properties_json->>${propertyKey}=${propertyValue}) GROUP BY staff_name ORDER BY count DESC LIMIT 20`,
    sql`SELECT COALESCE(AVG(EXTRACT(EPOCH FROM (s.answered_at-s.created_at))),0)::numeric speed_to_answer,COUNT(*) FILTER (WHERE s.status IN ('ringing','accepted','connecting','active','held','transferring'))::int live_queue FROM communication_call_sessions s WHERE s.created_at>=${startAt} AND s.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR s.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR s.inbox_id=${inboxId}::bigint)`,
    sql`WITH ordered AS (SELECT e.event_type,e.occurred_at,LEAD(e.occurred_at) OVER (PARTITION BY e.call_session_id ORDER BY e.occurred_at) next_at FROM communication_call_events e WHERE e.occurred_at>=${startAt} AND e.occurred_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR e.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR e.inbox_id=${inboxId}::bigint)) SELECT COUNT(*) FILTER (WHERE event_type ILIKE '%transfer%')::int transfers,COALESCE(SUM(CASE WHEN event_type ILIKE '%held%' AND next_at IS NOT NULL THEN EXTRACT(EPOCH FROM (next_at-occurred_at)) ELSE 0 END),0)::numeric hold_events FROM ordered`,
    sql`SELECT COALESCE(s.department_key,'Direct') route,COUNT(*)::int count,COUNT(*) FILTER (WHERE s.status='missed')::int missed FROM communication_call_sessions s WHERE s.created_at>=${startAt} AND s.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR s.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR s.inbox_id=${inboxId}::bigint) GROUP BY route ORDER BY count DESC`,
    sql`SELECT s.id,s.status,s.caller_display_name,s.from_number,s.department_key,s.created_at,u.name AS answered_by_name FROM communication_call_sessions s LEFT JOIN usatii_staff_directory u ON u.id=s.answered_by_user_id WHERE s.status IN ('ringing','accepted','connecting','active','held','transferring') AND (${readableInboxIds}::bigint[] IS NULL OR s.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR s.inbox_id=${inboxId}::bigint) ORDER BY s.created_at ASC LIMIT 50`,
    sql`SELECT c.id,c.thread_id,c.direction,c.status,c.call_type,c.duration_seconds,c.created_at,c.callback_status,c.tags_json,c.intelligence_json,ct.name contact_name,i.name inbox_name,COALESCE(u.name,u.email,'Unassigned') staff_name FROM communication_calls c JOIN communication_contacts ct ON ct.id=c.contact_id JOIN communication_inboxes i ON i.id=c.inbox_id LEFT JOIN usatii_staff_directory u ON u.id=COALESCE(c.assigned_to_user_id,c.initiated_by_user_id) WHERE c.created_at>=${startAt} AND c.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${userId}::bigint IS NULL OR c.initiated_by_user_id=${userId}::bigint OR c.assigned_to_user_id=${userId}::bigint) AND (${direction}::text IS NULL OR c.direction=${direction}) AND (${tag}::text IS NULL OR c.tags_json ? ${tag}) AND (${outcome}::text IS NULL OR c.intelligence_json->>'outcome'=${outcome}) AND (${team}::text IS NULL OR c.assigned_team_key=${team}) AND (${propertyKey}::text IS NULL OR ct.custom_properties_json->>${propertyKey}=${propertyValue}) ORDER BY c.created_at DESC LIMIT 100`,
    sql`SELECT DATE_TRUNC('day',c.created_at) AS day,c.direction,c.status,COUNT(*)::int AS count,COALESCE(SUM(c.duration_seconds),0)::numeric AS talk_seconds,COUNT(DISTINCT c.thread_id)::int AS unique_conversations FROM communication_calls c JOIN communication_contacts ct ON ct.id=c.contact_id WHERE c.created_at>=${startAt} AND c.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${userId}::bigint IS NULL OR c.initiated_by_user_id=${userId}::bigint OR c.assigned_to_user_id=${userId}::bigint) AND (${direction}::text IS NULL OR c.direction=${direction}) AND (${tag}::text IS NULL OR c.tags_json ? ${tag}) AND (${outcome}::text IS NULL OR c.intelligence_json->>'outcome'=${outcome}) AND (${team}::text IS NULL OR c.assigned_team_key=${team}) AND (${propertyKey}::text IS NULL OR ct.custom_properties_json->>${propertyKey}=${propertyValue}) GROUP BY day,c.direction,c.status ORDER BY day`,
    sql`SELECT DATE_TRUNC('day',m.created_at) AS day,m.direction,COUNT(*)::int AS count,COUNT(DISTINCT m.thread_id)::int AS unique_conversations FROM communication_messages m JOIN communication_threads t ON t.id=m.thread_id JOIN communication_contacts ct ON ct.id=m.contact_id WHERE m.created_at>=${startAt} AND m.created_at<${endAt} AND m.direction IN ('inbound','outbound') AND (${readableInboxIds}::bigint[] IS NULL OR m.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR m.inbox_id=${inboxId}::bigint) AND (${userId}::bigint IS NULL OR m.author_user_id=${userId}::bigint OR t.assigned_to_user_id=${userId}::bigint) AND (${team}::text IS NULL OR t.assigned_team_key=${team}) AND (${propertyKey}::text IS NULL OR ct.custom_properties_json->>${propertyKey}=${propertyValue}) GROUP BY day,m.direction ORDER BY day`,
    sql`SELECT day,COUNT(DISTINCT thread_id)::int AS count FROM (
      SELECT DATE_TRUNC('day',c.created_at) AS day,c.thread_id FROM communication_calls c JOIN communication_contacts ct ON ct.id=c.contact_id WHERE c.created_at>=${startAt} AND c.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${userId}::bigint IS NULL OR c.initiated_by_user_id=${userId}::bigint OR c.assigned_to_user_id=${userId}::bigint) AND (${team}::text IS NULL OR c.assigned_team_key=${team}) AND (${propertyKey}::text IS NULL OR ct.custom_properties_json->>${propertyKey}=${propertyValue})
      UNION ALL
      SELECT DATE_TRUNC('day',m.created_at) AS day,m.thread_id FROM communication_messages m JOIN communication_threads t ON t.id=m.thread_id JOIN communication_contacts ct ON ct.id=m.contact_id WHERE m.created_at>=${startAt} AND m.created_at<${endAt} AND m.direction IN ('inbound','outbound') AND (${readableInboxIds}::bigint[] IS NULL OR m.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR m.inbox_id=${inboxId}::bigint) AND (${userId}::bigint IS NULL OR m.author_user_id=${userId}::bigint OR t.assigned_to_user_id=${userId}::bigint) AND (${team}::text IS NULL OR t.assigned_team_key=${team}) AND (${propertyKey}::text IS NULL OR ct.custom_properties_json->>${propertyKey}=${propertyValue})
    ) activity GROUP BY day ORDER BY day`,
    sql`SELECT EXTRACT(ISODOW FROM c.created_at)::int AS weekday,EXTRACT(HOUR FROM c.created_at)::int AS hour_of_day,COUNT(*)::int AS count FROM communication_calls c JOIN communication_contacts ct ON ct.id=c.contact_id WHERE c.created_at>=${startAt} AND c.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${userId}::bigint IS NULL OR c.initiated_by_user_id=${userId}::bigint OR c.assigned_to_user_id=${userId}::bigint) AND (${direction}::text IS NULL OR c.direction=${direction}) AND (${team}::text IS NULL OR c.assigned_team_key=${team}) AND (${propertyKey}::text IS NULL OR ct.custom_properties_json->>${propertyKey}=${propertyValue}) GROUP BY weekday,hour_of_day ORDER BY weekday,hour_of_day`,
    sql`WITH members AS (
      SELECT u.id,u.name,u.email FROM usatii_staff_directory u WHERE u.status='active'
    ), current_calls AS (
      SELECT COALESCE(c.assigned_to_user_id,c.initiated_by_user_id) AS user_id,COUNT(*)::int AS total_calls,COUNT(*) FILTER (WHERE c.direction='outbound')::int AS outgoing_calls,COUNT(*) FILTER (WHERE c.status IN ('answered','ended','logged'))::int AS answered_calls,COALESCE(SUM(c.duration_seconds),0)::numeric AS talk_seconds
      FROM communication_calls c WHERE c.created_at>=${startAt} AND c.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${team}::text IS NULL OR c.assigned_team_key=${team}) GROUP BY user_id
    ), previous_calls AS (
      SELECT COALESCE(c.assigned_to_user_id,c.initiated_by_user_id) AS user_id,COUNT(*)::int AS total_calls,COUNT(*) FILTER (WHERE c.direction='outbound')::int AS outgoing_calls,COUNT(*) FILTER (WHERE c.status IN ('answered','ended','logged'))::int AS answered_calls,COALESCE(SUM(c.duration_seconds),0)::numeric AS talk_seconds
      FROM communication_calls c WHERE c.created_at>=${previousStart} AND c.created_at<${startAt} AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${team}::text IS NULL OR c.assigned_team_key=${team}) GROUP BY user_id
    ), current_messages AS (
      SELECT m.author_user_id AS user_id,COUNT(*)::int AS sent_messages FROM communication_messages m JOIN communication_threads t ON t.id=m.thread_id WHERE m.direction='outbound' AND m.created_at>=${startAt} AND m.created_at<${endAt} AND (${readableInboxIds}::bigint[] IS NULL OR m.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR m.inbox_id=${inboxId}::bigint) AND (${team}::text IS NULL OR t.assigned_team_key=${team}) GROUP BY m.author_user_id
    ), previous_messages AS (
      SELECT m.author_user_id AS user_id,COUNT(*)::int AS sent_messages FROM communication_messages m JOIN communication_threads t ON t.id=m.thread_id WHERE m.direction='outbound' AND m.created_at>=${previousStart} AND m.created_at<${startAt} AND (${readableInboxIds}::bigint[] IS NULL OR m.inbox_id=ANY(${readableInboxIds}::bigint[])) AND (${inboxId}::bigint IS NULL OR m.inbox_id=${inboxId}::bigint) AND (${team}::text IS NULL OR t.assigned_team_key=${team}) GROUP BY m.author_user_id
    )
    SELECT members.id,members.name,members.email,COALESCE(cc.total_calls,0)::int AS total_calls,COALESCE(cc.outgoing_calls,0)::int AS outgoing_calls,COALESCE(cc.answered_calls,0)::int AS answered_calls,COALESCE(cc.talk_seconds,0)::numeric AS talk_seconds,COALESCE(cm.sent_messages,0)::int AS sent_messages,COALESCE(pc.total_calls,0)::int AS previous_total_calls,COALESCE(pc.outgoing_calls,0)::int AS previous_outgoing_calls,COALESCE(pc.answered_calls,0)::int AS previous_answered_calls,COALESCE(pc.talk_seconds,0)::numeric AS previous_talk_seconds,COALESCE(pm.sent_messages,0)::int AS previous_sent_messages
    FROM members LEFT JOIN current_calls cc ON cc.user_id=members.id LEFT JOIN previous_calls pc ON pc.user_id=members.id LEFT JOIN current_messages cm ON cm.user_id=members.id LEFT JOIN previous_messages pm ON pm.user_id=members.id WHERE (${userId}::bigint IS NULL OR members.id=${userId}::bigint) ORDER BY total_calls DESC,sent_messages DESC,members.name`,
  ]);
  const quoQueueRows = await sql`SELECT c.id,c.status,c.started_at,ct.name AS caller,i.name AS route,u.name AS answered_by_name FROM communication_calls c JOIN communication_contacts ct ON ct.id=c.contact_id JOIN communication_inboxes i ON i.id=c.inbox_id LEFT JOIN usatii_staff_directory u ON u.id=c.initiated_by_user_id WHERE i.provider='quo' AND c.status IN ('ringing','answered') AND c.started_at>NOW()-INTERVAL '12 hours' AND (${inboxId}::bigint IS NULL OR c.inbox_id=${inboxId}::bigint) AND (${readableInboxIds}::bigint[] IS NULL OR c.inbox_id=ANY(${readableInboxIds}::bigint[])) ORDER BY c.started_at ASC LIMIT 50`;
  const firstResponseRows = await getOmnichannelResponseMetrics(sql, { startAt, endAt, inboxId, readableInboxIds });
  const metric = metricsRows[0] || {};
  const total = Number(metric.total || 0), answered = Number(metric.answered || 0), missed = Number(metric.missed || 0), previousTotal = Number(previousRows[0]?.total || 0);
  const talkTimeSeconds = Number(metric.talk_seconds || 0);
  const holdTimeSeconds = Number(eventRows[0]?.hold_events || 0);
  const changePercent = (current, previous) => previous ? (current - previous) / previous * 100 : current ? 100 : 0;
  return { range: { startAt, endAt, previousStart }, totalCalls: total, previousTotalCalls: previousTotal, comparisonPercent: previousTotal ? (total - previousTotal) / previousTotal * 100 : null, answerRate: total ? answered / total : 0, missRate: total ? missed / total : 0, abandonmentRate: total ? Number(metric.abandoned || 0) / total : 0, averageSpeedToAnswerSeconds: Number(responseRows[0]?.speed_to_answer || 0), talkTimeSeconds, averageTalkTimeSeconds: Number(metric.avg_talk_seconds || 0), holdTimeSeconds, handleTimeSeconds: talkTimeSeconds + holdTimeSeconds, callbacksOpen: Number(metric.callbacks_open || 0), callbackSlaRate: Number(metric.callbacks_resolved || 0) ? Number(metric.callbacks_in_sla || 0) / Number(metric.callbacks_resolved) : 0, averageFirstResponseSeconds: Number(firstResponseRows[0]?.average_seconds || 0), firstResponseSlaRate: Number(firstResponseRows[0]?.eligible || 0) ? Number(firstResponseRows[0]?.within_sla || 0) / Number(firstResponseRows[0]?.eligible) : 0, transfers: Number(eventRows[0]?.transfers || 0), liveQueueCount: Number(responseRows[0]?.live_queue || 0) + quoQueueRows.length, peakHours: peakRows.map((row) => ({ hour: Number(row.hour_of_day), count: Number(row.count) })), callsByStaffMember: staffRows.map((row) => ({ staffName: row.staff_name, count: Number(row.count), talkTimeSeconds: Number(row.talk_seconds || 0) })), dailyCalls: dailyCallRows.map((row) => ({ day: row.day, direction: row.direction, status: row.status, count: Number(row.count), talkTimeSeconds: Number(row.talk_seconds || 0), uniqueConversations: Number(row.unique_conversations || 0) })), dailyMessages: dailyMessageRows.map((row) => ({ day: row.day, direction: row.direction, count: Number(row.count), uniqueConversations: Number(row.unique_conversations || 0) })), dailyConversations: dailyConversationRows.map((row) => ({ day: row.day, count: Number(row.count || 0) })), busyTimes: busyTimeRows.map((row) => ({ weekday: Number(row.weekday), hour: Number(row.hour_of_day), count: Number(row.count) })), memberPerformance: memberPerformanceRows.map((row) => { const values={totalCalls:Number(row.total_calls||0),outgoingCalls:Number(row.outgoing_calls||0),answeredCalls:Number(row.answered_calls||0),talkTimeSeconds:Number(row.talk_seconds||0),sentMessages:Number(row.sent_messages||0)}; const previous={totalCalls:Number(row.previous_total_calls||0),outgoingCalls:Number(row.previous_outgoing_calls||0),answeredCalls:Number(row.previous_answered_calls||0),talkTimeSeconds:Number(row.previous_talk_seconds||0),sentMessages:Number(row.previous_sent_messages||0)}; return {userId:String(row.id),name:row.name||row.email,email:row.email||"",...values,previous,changes:{totalCalls:changePercent(values.totalCalls,previous.totalCalls),outgoingCalls:changePercent(values.outgoingCalls,previous.outgoingCalls),answeredCalls:changePercent(values.answeredCalls,previous.answeredCalls),talkTimeSeconds:changePercent(values.talkTimeSeconds,previous.talkTimeSeconds),sentMessages:changePercent(values.sentMessages,previous.sentMessages)}}; }), routingPaths: routeRows.map((row) => ({ route: row.route, count: Number(row.count), missed: Number(row.missed) })), liveQueue: [...queueRows, ...quoQueueRows.map(row => ({ ...row, caller_display_name: row.caller, department_key: row.route, created_at: row.started_at }))].map((row) => ({ id: String(row.id), status: row.status, caller: row.caller_display_name || row.from_number || "Unknown", route: row.department_key || "Direct", startedAt: row.created_at, answeredBy: row.answered_by_name || "" })), drilldown: drillRows.map((row) => ({ id: String(row.id), threadId: String(row.thread_id), direction: row.direction, status: row.status, callType: row.call_type, durationSeconds: Number(row.duration_seconds || 0), createdAt: row.created_at, callbackStatus: row.callback_status, tags: parseJsonSafely(row.tags_json, []), outcome: parseJsonSafely(row.intelligence_json, {}).outcome || "", contactName: row.contact_name, inboxName: row.inbox_name, staffName: row.staff_name })), filters: { inboxId, userId, direction, tag, outcome, team, contactPropertyKey: propertyKey, contactPropertyValue: propertyValue } };
}

export async function getAnalyticsDrilldownEvidence(callIds = []) {
  await ensureCommunicationsSchema();
  const ids = [...new Set((Array.isArray(callIds) ? callIds : []).filter(isBigIntId).map(String))].slice(0, 250);
  if (!ids.length) return [];
  const rows = await getSqlClient()`
    WITH ordered_events AS (
      SELECT
        s.call_record_id,
        e.event_type,
        e.occurred_at,
        LEAD(e.occurred_at) OVER (PARTITION BY e.call_session_id ORDER BY e.occurred_at) AS next_at
      FROM communication_call_events e
      JOIN communication_call_sessions s ON s.id = e.call_session_id
      WHERE s.call_record_id = ANY(${ids}::bigint[])
    ), event_metrics AS (
      SELECT
        call_record_id,
        BOOL_OR(event_type ILIKE '%transfer%') AS has_transfer,
        COALESCE(SUM(CASE WHEN event_type ILIKE '%held%' AND next_at IS NOT NULL THEN EXTRACT(EPOCH FROM (next_at - occurred_at)) ELSE 0 END), 0)::numeric AS hold_seconds
      FROM ordered_events
      GROUP BY call_record_id
    ), answer_metrics AS (
      SELECT
        call_record_id,
        MIN(EXTRACT(EPOCH FROM (answered_at - created_at))) FILTER (WHERE answered_at IS NOT NULL) AS answer_speed_seconds
      FROM communication_call_sessions
      WHERE call_record_id = ANY(${ids}::bigint[])
      GROUP BY call_record_id
    )
    SELECT
      c.id,
      COALESCE(e.has_transfer, FALSE) AS has_transfer,
      COALESCE(e.hold_seconds, 0)::numeric AS hold_seconds,
      a.answer_speed_seconds
    FROM communication_calls c
    LEFT JOIN event_metrics e ON e.call_record_id = c.id
    LEFT JOIN answer_metrics a ON a.call_record_id = c.id
    WHERE c.id = ANY(${ids}::bigint[])
  `;
  return rows.map((row) => ({ id: String(row.id), hasTransfer: Boolean(row.has_transfer), holdSeconds: Number(row.hold_seconds || 0), answerSpeedSeconds: row.answer_speed_seconds == null ? null : Number(row.answer_speed_seconds) }));
}

export async function getMobileAnalyticsSnapshot(filters = {}) {
  await Promise.all([ensureCommunicationsSchema(), ensureLiveChatSchema(), ensureAppLeadsSchema()]);
  const sql = getSqlClient();
  const now = new Date();
  const weekStart = new Date(now.getTime() - (7 * 86_400_000));
  const [calls, conversationRows, contactRows, responseRows, messageStaffRows] = await Promise.all([
    getAnalyticsSnapshot(filters),
    sql`SELECT COUNT(*) FILTER (WHERE status='open')::int AS open_count,COUNT(*) FILTER (WHERE status='open' AND is_unresponded=TRUE)::int AS unresponded_count,COUNT(*) FILTER (WHERE status='closed')::int AS closed_count FROM communication_threads`,
    sql`SELECT COUNT(*)::int AS count FROM communication_contacts WHERE created_at>=${weekStart.toISOString()}`,
    getOmnichannelResponseMetrics(sql, { startAt: weekStart.toISOString(), endAt: now.toISOString(), inboxId: null }),
    sql`SELECT COALESCE(u.name,u.email,'Unassigned') AS staff_name,COUNT(*)::int AS count FROM communication_messages m LEFT JOIN usatii_staff_directory u ON u.id=m.author_user_id WHERE m.direction='outbound' AND m.created_at>=${weekStart.toISOString()} GROUP BY staff_name ORDER BY count DESC LIMIT 20`,
  ]);
  const conversations = conversationRows[0] || {};
  return {
    ...calls,
    callsToday: Number(calls.totalCalls || 0),
    missedCallsToday: Math.round(Number(calls.totalCalls || 0) * Number(calls.missRate || 0)),
    openConversations: Number(conversations.open_count || 0),
    unrespondedConversations: Number(conversations.unresponded_count || 0),
    averageResponseTimeSeconds: Number(responseRows[0]?.average_seconds || 0),
    contactsCreatedThisWeek: Number(contactRows[0]?.count || 0),
    closedConversations: Number(conversations.closed_count || 0),
    callsByStaffMember: calls.callsByStaffMember || [],
    messagesByStaffMember: messageStaffRows.map((row) => ({ staffName: row.staff_name, count: Number(row.count || 0) })),
  };
}

export async function findOrCreateContactByPhone({
  phoneNumber,
  fallbackName = "Unknown Contact",
  creatorUserId = null,
  callerIdentityJson = {},
} = {}) {
  const e164 = normalizePhoneToE164(phoneNumber);
  if (!e164) {
    const rawPhone = normalizeText(phoneNumber, 60);
    if (rawPhone) {
      const existingRaw = await findContactByRawPhone(rawPhone);
      if (existingRaw) {
        const normalizedCallerIdentity =
          normalizeCallerIdentity(callerIdentityJson);
        if (
          Object.keys(normalizedCallerIdentity).length > 0 ||
          !normalizeText(existingRaw.name, 180)
        ) {
          return updateContact({
            contactId: existingRaw.id,
            patch: {
              callerIdentityJson: mergeCallerIdentity(
                existingRaw.callerIdentityJson,
                normalizedCallerIdentity,
              ),
              name: existingRaw.name || fallbackName,
            },
          });
        }
        return existingRaw;
      }
    }

    return createContact({
      name: fallbackName,
      phone: rawPhone || "",
      creatorUserId,
      callerIdentityJson,
    });
  }

  const existing = await findContactByPhone(e164);
  if (existing) {
    const normalizedCallerIdentity =
      normalizeCallerIdentity(callerIdentityJson);
    if (
      Object.keys(normalizedCallerIdentity).length > 0 ||
      !normalizeText(existing.name, 180)
    ) {
      return updateContact({
        contactId: existing.id,
        patch: {
          callerIdentityJson: mergeCallerIdentity(
            existing.callerIdentityJson,
            normalizedCallerIdentity,
          ),
          name: existing.name || fallbackName,
        },
      });
    }
    return existing;
  }

  return createContact({
    name: fallbackName,
    phone: e164,
    creatorUserId,
    callerIdentityJson,
  });
}

function resolveEventDirection(event = {}) {
  const explicit = String(event?.direction || "")
    .trim()
    .toLowerCase();
  if (explicit === "inbound" || explicit === "outbound") return explicit;

  const fromExtension = String(event?.fromExtension || "").replace(
    /[^\d]/g,
    "",
  );
  const toExtension = String(event?.toExtension || "").replace(/[^\d]/g, "");
  if (fromExtension && !toExtension) return "outbound";
  if (!fromExtension && toExtension) return "inbound";
  return "inbound";
}

function pickParticipantPhoneToken(event = {}, direction = "inbound") {
  const fromCandidate = normalizeText(
    event?.fromNumber || event?.fromExtension || event?.from || "",
    80,
  );
  const toCandidate = normalizeText(
    event?.toNumber || event?.toExtension || event?.to || "",
    80,
  );
  return direction === "inbound"
    ? fromCandidate || toCandidate
    : toCandidate || fromCandidate;
}

function buildParticipantName(event = {}, token = "") {
  const explicit = normalizeText(event?.contactName || "", 180);
  if (explicit) return explicit;

  const extension = String(token || "").replace(/[^\d]/g, "");
  if (extension) return `Extension ${extension}`;
  return "Unknown Contact";
}

function mapProviderEventActivityType(status, direction) {
  if (status === "missed") return "missed_call";
  if (direction === "inbound") return "inbound_call";
  return "outbound_call";
}

function shouldIncrementUnread(status, direction) {
  if (direction !== "inbound") return false;
  return status === "missed";
}

function getCallStatusRank(status) {
  const normalized = String(status || "")
    .trim()
    .toLowerCase();
  if (normalized === "ringing") return 1;
  if (normalized === "answered") return 2;
  if (
    normalized === "ended" ||
    normalized === "missed" ||
    normalized === "failed"
  )
    return 3;
  return 0;
}

async function getProviderSyncState(providerKey) {
  const normalizedProviderKey = normalizeText(providerKey, 180);
  if (!normalizedProviderKey) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      provider_key,
      last_synced_at,
      metadata_json,
      updated_at
    FROM communication_provider_sync_state
    WHERE provider_key = ${normalizedProviderKey}
    LIMIT 1
  `;

  if (!rows[0]?.provider_key) return null;
  return {
    providerKey: rows[0].provider_key,
    lastSyncedAt: rows[0].last_synced_at,
    metadataJson: parseJsonSafely(rows[0].metadata_json, {}),
    updatedAt: rows[0].updated_at,
  };
}

async function upsertProviderSyncState({
  providerKey,
  lastSyncedAt,
  metadata = {},
} = {}) {
  const normalizedProviderKey = normalizeText(providerKey, 180);
  if (!normalizedProviderKey) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO communication_provider_sync_state (
      provider_key,
      last_synced_at,
      metadata_json,
      updated_at
    )
    VALUES (
      ${normalizedProviderKey},
      ${toIsoDate(lastSyncedAt || new Date())},
      ${JSON.stringify(metadata || {})}::jsonb,
      NOW()
    )
    ON CONFLICT (provider_key)
    DO UPDATE SET
      last_synced_at = EXCLUDED.last_synced_at,
      metadata_json = EXCLUDED.metadata_json,
      updated_at = NOW()
    RETURNING
      provider_key,
      last_synced_at,
      metadata_json,
      updated_at
  `;

  return {
    providerKey: rows[0]?.provider_key || normalizedProviderKey,
    lastSyncedAt: rows[0]?.last_synced_at || null,
    metadataJson: parseJsonSafely(rows[0]?.metadata_json, {}),
    updatedAt: rows[0]?.updated_at || null,
  };
}

function subtractSeconds(isoLike, seconds = 0) {
  const base = new Date(isoLike || new Date());
  if (Number.isNaN(base.getTime())) return new Date().toISOString();
  return new Date(
    base.getTime() - Math.max(0, Number(seconds || 0)) * 1000,
  ).toISOString();
}

async function syncVoipMsMissedCalls() {
  const config = getVoipMsSyncConfig();
  if (!config.enabled) {
    return {
      enabled: false,
      skipped: true,
      reason: "not_configured",
    };
  }

  const state = await getProviderSyncState(config.stateKey);
  const nowIso = new Date().toISOString();
  const minIntervalMs =
    Math.max(60, Number(config.minSyncIntervalSeconds || 900)) * 1000;
  const lastSyncedMs = state?.lastSyncedAt
    ? new Date(state.lastSyncedAt).getTime()
    : 0;
  if (lastSyncedMs && Date.now() - lastSyncedMs < minIntervalMs) {
    return {
      enabled: true,
      skipped: true,
      reason: "throttled",
      lastSyncedAt: state.lastSyncedAt,
    };
  }

  const fromIso = state?.lastSyncedAt
    ? subtractSeconds(state.lastSyncedAt, 900)
    : subtractSeconds(
        nowIso,
        Math.max(1, Number(config.lookbackHours || 72)) * 3600,
      );
  const fromDate = new Date(fromIso);
  const toDate = new Date(nowIso);

  let payload = null;
  try {
    payload = await fetchVoipMsCdr({
      fromDate,
      toDate,
    });
  } catch (error) {
    const errorMessage = normalizeText(
      error?.message || "VoIP.ms sync failed.",
      300,
    );
    await upsertProviderSyncState({
      providerKey: config.stateKey,
      lastSyncedAt: nowIso,
      metadata: {
        source: "voipms_cdr",
        error: errorMessage,
        failedAt: nowIso,
      },
    });

    return {
      enabled: true,
      skipped: true,
      reason: "sync_failed",
      error: errorMessage,
      lastSyncedAt: nowIso,
    };
  }

  const normalizedEvents = normalizeVoipMsWebhookPayload(payload);
  const didFilter = new Set(
    (config.didNumbers || []).map(
      (value) => normalizePhoneToE164(value) || value,
    ),
  );

  let examined = 0;
  let imported = 0;
  let latestOccurredAt =
    state?.metadataJson?.latestOccurredAt || state?.lastSyncedAt || null;

  for (const event of normalizedEvents) {
    examined += 1;
    if (event.direction !== "inbound" || event.status !== "missed") continue;

    const normalizedDid =
      normalizePhoneToE164(event.toNumber || "") ||
      normalizeText(event.toNumber, 60);
    if (didFilter.size > 0 && !didFilter.has(normalizedDid)) {
      continue;
    }

    try {
      await ingestProviderCallEvent({
        event: {
          ...event,
          callerSource: "voipms_cdr",
        },
        providerName: "voipms",
        actorUserId: null,
      });
      imported += 1;
      latestOccurredAt = chooseLaterIso(
        latestOccurredAt,
        event.occurredAt || null,
      );
    } catch {
      // Best-effort sync only; continue importing the remaining records.
    }
  }

  await upsertProviderSyncState({
    providerKey: config.stateKey,
    lastSyncedAt: nowIso,
    metadata: {
      imported,
      examined,
      latestOccurredAt: latestOccurredAt || nowIso,
      source: "voipms_cdr",
    },
  });

  return {
    enabled: true,
    skipped: false,
    examined,
    imported,
    lastSyncedAt: nowIso,
  };
}

async function resolveInboxForProviderEvent(event = {}, providerName = "") {
  const inlineInboxId = String(event?.inboxId || "").trim();
  if (inlineInboxId && isBigIntId(inlineInboxId)) {
    const inbox = await getInboxById(inlineInboxId);
    if (inbox) return inbox;
  }

  const inboxes = await listInboxes();
  const toE164 = normalizePhoneToE164(event?.toNumber || event?.to || "");
  const fromE164 = normalizePhoneToE164(event?.fromNumber || event?.from || "");

  const byTo = toE164
    ? inboxes.find(
        (item) => item.phoneNumberE164 && item.phoneNumberE164 === toE164,
      )
    : null;
  if (byTo) return byTo;

  const byFrom = fromE164
    ? inboxes.find(
        (item) => item.phoneNumberE164 && item.phoneNumberE164 === fromE164,
      )
    : null;
  if (byFrom) return byFrom;

  if (String(event?.kind || "").toLowerCase() === "message") {
    const error = new Error("No VoIP.ms inbox matches the destination DID.");
    error.code = "MESSAGE_DID_NOT_CONFIGURED";
    throw error;
  }

  const normalizedProviderName = String(providerName || "")
    .trim()
    .toLowerCase();
  if (normalizedProviderName) {
    const byProvider = inboxes.find(
      (item) =>
        String(item.provider || "")
          .trim()
          .toLowerCase() === normalizedProviderName,
    );
    if (byProvider) return byProvider;
  }

  return (
    inboxes.find((item) => item.isDefault) ||
    inboxes[0] ||
    (await getDefaultInbox())
  );
}

function buildCallerIdentityFromEvent(event = {}, providerName = "") {
  return normalizeCallerIdentity({
    callerName: event?.contactName || event?.callerName || "",
    callerIdName: event?.callerIdName || event?.displayName || "",
    email: event?.callerEmail || event?.email || "",
    company: event?.callerCompany || event?.company || "",
    city: event?.callerCity || event?.city || "",
    state: event?.callerState || event?.state || "",
    country: event?.callerCountry || event?.country || "",
    timezone: event?.callerTimezone || event?.timezone || "",
    carrier: event?.carrier || "",
    lineType: event?.lineType || "",
    website: event?.website || "",
    source:
      event?.callerSource || providerName || DEFAULT_COMMUNICATIONS_PROVIDER,
    spamLikely: event?.spamLikely,
  });
}

export async function ingestProviderCallEvent({
  event = {},
  providerName = "",
  actorUserId = null,
} = {}) {
  const resolvedStatus = normalizeProviderEventStatus(event?.status, "ringing");
  const resolvedDirection = resolveEventDirection(event);
  const occurredAt = toIsoDate(
    event?.occurredAt || event?.createdAt || new Date().toISOString(),
  );
  const externalCallId = normalizeText(
    event?.externalCallId || event?.callId || "",
    300,
  );

  const resolvedInbox = await resolveInboxForProviderEvent(event, providerName);
  if (!resolvedInbox?.id) {
    const error = new Error("No inbox configured.");
    error.code = "PROVIDER_INBOX_NOT_FOUND";
    throw error;
  }

  const participantToken = pickParticipantPhoneToken(event, resolvedDirection);
  const callerIdentityJson = buildCallerIdentityFromEvent(event, providerName);
  const contact = await findOrCreateContactByPhone({
    phoneNumber: participantToken,
    fallbackName: buildParticipantName(event, participantToken),
    creatorUserId: actorUserId,
    callerIdentityJson,
  });

  const thread = await ensureThreadForContact({
    contactId: contact.id,
    inboxId: resolvedInbox.id,
  });

  const fromE164 = normalizePhoneToE164(event?.fromNumber || "");
  const toE164 = normalizePhoneToE164(event?.toNumber || "");
  const startedAt = toIsoDate(
    event?.startedAt || event?.occurredAt || event?.createdAt || occurredAt,
  );
  const shouldSetEndedAt = Boolean(
    event?.endedAt || ["ended", "missed", "failed"].includes(resolvedStatus),
  );
  const endedAt = shouldSetEndedAt
    ? toIsoDate(event?.endedAt || occurredAt)
    : null;
  const durationSeconds = clampNumber(event?.durationSeconds, {
    min: 0,
    max: 172800,
    fallback: 0,
  });
  const transcriptText = normalizeText(event?.transcriptText, 40_000);
  const summaryText = normalizeText(event?.summaryText, 14_000);
  const recordingUrl = normalizeText(event?.recordingUrl, 2000);
  const recordingStatus = normalizeRecordingStatus(event?.recordingStatus, "");

  const existing = externalCallId
    ? await getCallByExternalCallId({
        externalCallId,
        inboxId: resolvedInbox.id,
      })
    : null;

  let call = null;
  if (!existing) {
    const created = await createCall({
      threadId: thread.id,
      contactId: contact.id,
      inboxId: resolvedInbox.id,
      direction: resolvedDirection,
      status: resolvedStatus,
      startedAt,
      endedAt,
      durationSeconds,
      transcriptText,
      summaryText,
      recordingUrl,
      recordingStatus,
      externalCallId,
      fromNumber: fromE164 || event?.fromNumber || "",
      toNumber: toE164 || event?.toNumber || "",
      initiatedByUserId: actorUserId,
      generateSummary: !summaryText,
    });
    call = created.call;
  } else {
    const finalStatus =
      getCallStatusRank(resolvedStatus) >= getCallStatusRank(existing.status)
        ? resolvedStatus
        : existing.status;
    const finalEndedAt = endedAt || existing.endedAt || null;
    const finalRecordingStatus = inferRecordingStatus({
      recordingStatus: recordingStatus || existing.recordingStatus || "",
      recordingUrl: recordingUrl || existing.recordingUrl || "",
      status: finalStatus,
      endedAt: finalEndedAt,
      durationSeconds: Math.max(
        Number(existing.durationSeconds || 0),
        durationSeconds,
      ),
    });

    await ensureCommunicationsSchema();
    const sql = getSqlClient();
    const rows = await sql`
      UPDATE communication_calls
      SET
        status = ${finalStatus},
        started_at = COALESCE(started_at, ${startedAt}),
        ended_at = COALESCE(${finalEndedAt}, ended_at),
        duration_seconds = GREATEST(duration_seconds, ${durationSeconds}),
        from_number_e164 = COALESCE(from_number_e164, ${fromE164 || null}),
        to_number_e164 = COALESCE(to_number_e164, ${toE164 || null}),
        recording_url = COALESCE(${recordingUrl || null}, recording_url),
        recording_status = COALESCE(${finalRecordingStatus || null}, recording_status),
        transcript_text = COALESCE(${transcriptText || null}, transcript_text),
        summary_text = COALESCE(${summaryText || null}, summary_text),
        updated_at = NOW()
      WHERE id = ${existing.id}
      RETURNING
        id,
        thread_id,
        contact_id,
        inbox_id,
        direction,
        status,
        started_at,
        ended_at,
        duration_seconds,
        from_number_e164,
        to_number_e164,
        recording_url,
        recording_status,
        transcript_text,
        summary_text,
        next_steps_json,
        external_call_id,
        initiated_by_user_id,
        created_at,
        updated_at
    `;
    call = mapCall(rows[0]);

    const preview =
      finalStatus === "missed"
        ? "Missed call"
        : buildThreadPreview({
            type: "call",
            direction: resolvedDirection,
            durationSeconds: call?.durationSeconds,
          });

    await updateThreadSnapshot({
      threadId: thread.id,
      preview,
      touchInboundAt: resolvedDirection === "inbound",
      touchOutboundAt: resolvedDirection === "outbound",
      unreadDelta:
        shouldIncrementUnread(finalStatus, resolvedDirection) &&
        existing.status !== "missed"
          ? 1
          : 0,
      status: "open",
      activityAt: occurredAt,
    });

    await sql`
      UPDATE communication_contacts
      SET last_activity_at = ${occurredAt},
          updated_at = NOW()
      WHERE id = ${contact.id}
    `;

    await createActivity({
      type: mapProviderEventActivityType(resolvedStatus, resolvedDirection),
      actorUserId,
      contactId: contact.id,
      threadId: thread.id,
      callId: call?.id,
      metadata: {
        source: "provider_event_update",
        providerName: String(providerName || DEFAULT_COMMUNICATIONS_PROVIDER),
        status: finalStatus,
        durationSeconds: call?.durationSeconds || 0,
      },
      createdAt: occurredAt,
    });
  }

  return {
    inbox: resolvedInbox,
    contact,
    thread: await getThreadById(thread.id),
    call,
  };
}

export async function ingestProviderMessageEvent({ event = {}, providerName = "", actorUserId = null } = {}) {
  const resolvedInbox = await resolveInboxForProviderEvent(event, providerName);
  if (!resolvedInbox?.id) throw new Error("No inbox configured for the destination DID.");
  const participant = normalizePhoneToE164(event?.fromNumber || event?.from || "");
  const contact = await findOrCreateContactByPhone({
    phoneNumber: participant,
    fallbackName: event?.contactName || participant || "SMS contact",
    creatorUserId: actorUserId,
  });
  const thread = await ensureThreadForContact({ contactId: contact.id, inboxId: resolvedInbox.id });
  const externalMessageId = normalizeText(event?.externalMessageId || event?.messageId || "", 200);
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  if (externalMessageId) {
    const existing = await sql`SELECT * FROM communication_messages WHERE inbox_id=${resolvedInbox.id} AND external_message_id=${externalMessageId} LIMIT 1`;
    if (existing[0]) return { inbox: resolvedInbox, contact, thread, message: mapMessage(existing[0]), created: false };
  }
  const created = await createMessage({
    threadId: thread.id,
    contactId: contact.id,
    inboxId: resolvedInbox.id,
    direction: "inbound",
    channel: "sms",
    body: event?.body || "MMS attachment",
    status: "delivered",
    externalMessageId,
    authorUserId: actorUserId,
    attachments: event?.attachments || [],
    createdAt: event?.occurredAt || null,
  });
  return { inbox: resolvedInbox, contact, thread: created.thread, message: created.message, created: true };
}

async function notifyMobileStaffOfInboundMessage({ inbox, contact, thread, message } = {}) {
  if (!inbox?.id || !thread?.id || !message?.id) return;
  const staff = await listActiveStaffUsers();
  const recipients = staff.filter((user) => canAccessCommunicationsInbox({ user, inbox }));
  const preview = normalizeText(message.body || "New message", 180) || "New message";
  await Promise.allSettled(recipients.map((user) => createStaffAccountChangeLog({
    targetUserId: user.id,
    eventType: "communication_message_received",
    summary: `${contact?.name || contact?.phone || "New message"}: ${preview}`,
    fieldDiff: {
      source: "communications",
      threadId: String(thread.id),
      contactId: contact?.id ? String(contact.id) : "",
      inboxId: String(inbox.id),
      messageId: String(message.id),
    },
  })));
}

export async function updateProviderMessageStatus({
  externalMessageId = "",
  status = "",
  occurredAt = null,
} = {}) {
  const normalizedExternalId = normalizeText(externalMessageId, 200);
  const normalizedStatus = normalizeProviderMessageDeliveryStatus(status);
  if (!normalizedExternalId || !normalizedStatus) return null;
  await ensureCommunicationsSchema();
  const updatedAt = occurredAt ? toIsoDate(occurredAt) : new Date().toISOString();
  const rows = await getSqlClient()`
    UPDATE communication_messages
    SET status=${normalizedStatus},updated_at=${updatedAt}
    WHERE external_message_id=${normalizedExternalId} AND direction='outbound'
    RETURNING *
  `;
  return mapMessage(rows[0]);
}

export async function ingestProviderEvents({
  payload = {},
  providerName = "",
  actorUserId = null,
} = {}) {
  const preferredProviderName =
    normalizeText(
      providerName ||
        payload?.provider ||
        payload?.providerName ||
        process.env.COMMUNICATIONS_PROVIDER ||
        DEFAULT_COMMUNICATIONS_PROVIDER,
      80,
    ) || DEFAULT_COMMUNICATIONS_PROVIDER;
  const provider = resolveProviderByName(preferredProviderName);
  const normalizedEvents =
    provider?.normalizeWebhookPayload?.(payload || {}) || [];
  const rawType = String(payload?.eventType || payload?.type || "")
    .trim()
    .toLowerCase();
  const rawExternalMessageId = normalizeText(payload?.externalMessageId || payload?.messageId || payload?.id || "", 200);
  const rawMessageStatus = normalizeText(payload?.deliveryStatus || payload?.messageStatus || payload?.status || "", 40).toLowerCase();
  const isMessageStatusPayload = Boolean(
    rawExternalMessageId &&
    ["sent", "delivered", "read", "seen", "failed", "undelivered", "rejected"].includes(rawMessageStatus) &&
    (rawType.includes("message") || rawType.includes("delivery") || payload?.deliveryStatus || payload?.messageStatus)
  );

  if (normalizedEvents.length === 0 && isMessageStatusPayload) {
    const normalizedStatus = normalizeProviderMessageDeliveryStatus(rawMessageStatus);
    const message = await updateProviderMessageStatus({
      externalMessageId: rawExternalMessageId,
      status: normalizedStatus,
      occurredAt: payload?.occurredAt || payload?.timestamp || payload?.createdAt || null,
    });
    return {
      provider: provider.id,
      eventsProcessed: message ? 1 : 0,
      results: message ? [{ kind: "message_status", messageId: message.id, threadId: message.threadId, status: message.status }] : [],
    };
  }

  // VoIP.ms SMS callbacks must never fall through to the legacy generic call
  // event. A malformed SMS callback would otherwise create a phantom call in
  // the first VoIP.ms inbox and discard the message body.
  if (normalizedEvents.length === 0 && provider.id === "voipms") {
    return {
      provider: provider.id,
      eventsProcessed: 0,
      results: [],
    };
  }

  if (
    normalizedEvents.length === 0 &&
    rawType.includes("message") &&
    !payload?.callStatus &&
    !payload?.externalCallId &&
    !payload?.callId
  ) {
    return {
      provider: provider.id,
      eventsProcessed: 0,
      results: [],
    };
  }

  const events =
    normalizedEvents.length > 0
      ? normalizedEvents
      : [
          {
            kind: "call",
            status: normalizeCallStatus(
              payload?.callStatus ||
                (String(payload?.type || "")
                  .toLowerCase()
                  .includes("miss")
                  ? "missed"
                  : "ended"),
              "ended",
            ),
            direction: "inbound",
            fromNumber: payload?.from || payload?.fromNumber || "",
            toNumber: payload?.to || payload?.toNumber || "",
            externalCallId: payload?.externalCallId || payload?.callId || "",
            occurredAt: payload?.createdAt || new Date().toISOString(),
            durationSeconds: payload?.durationSeconds || 0,
            transcriptText: payload?.transcriptText || "",
            summaryText: payload?.summaryText || "",
            recordingUrl: payload?.recordingUrl || "",
            contactName: payload?.contactName || "",
          },
        ];

  const results = [];
  for (const event of events) {
    const eventKind = String(event?.kind || "call")
      .trim()
      .toLowerCase();
    if (eventKind === "message") {
      const ingested = await ingestProviderMessageEvent({ event, providerName: provider.id, actorUserId });
      if (ingested.created) {
        await notifyMobileStaffOfInboundMessage(ingested);
      }
      results.push({ kind: "message", messageId: ingested.message?.id || null, threadId: ingested.thread?.id || null, contactId: ingested.contact?.id || null, inboxId: ingested.inbox?.id || null, externalMessageId: event?.externalMessageId || null });
      continue;
    }
    if (eventKind === "message_status") {
      const message = await updateProviderMessageStatus({
        externalMessageId: event?.externalMessageId || event?.messageId,
        status: event?.status,
        occurredAt: event?.occurredAt,
      });
      if (message) results.push({ kind: "message_status", messageId: message.id, threadId: message.threadId, status: message.status });
      continue;
    }
    if (eventKind !== "call") continue;

    const ingested = await ingestProviderCallEvent({
      event,
      providerName: provider.id,
      actorUserId,
    });
    results.push({
      kind: "call",
      eventType: event?.eventType || "",
      callId: ingested.call?.id || null,
      threadId: ingested.thread?.id || null,
      contactId: ingested.contact?.id || null,
      inboxId: ingested.inbox?.id || null,
      status: ingested.call?.status || event?.status || "",
      externalCallId: event?.externalCallId || null,
    });
  }

  return {
    provider: provider.id,
    eventsProcessed: results.length,
    results,
  };
}

export async function handleProviderWebhookEvent(payload = {}) {
  return ingestProviderEvents({
    payload,
    providerName: payload?.provider || payload?.providerName || "",
    actorUserId: null,
  });
}

export async function originateProviderCall({
  contactId,
  threadId = null,
  inboxId = null,
  actorUser = null,
  actorUserId = null,
  fromExtension = "",
  toExtension = "",
  toNumber = "",
  metadata = {},
} = {}) {
  const normalizedContactId = String(contactId || "").trim();
  if (!normalizedContactId || !isBigIntId(normalizedContactId)) {
    const error = new Error("Contact id is required.");
    error.code = "CALL_INVALID_PAYLOAD";
    throw error;
  }

  const contact = await getContactById(normalizedContactId);
  if (!contact) {
    const error = new Error("Contact not found.");
    error.code = "CONTACT_NOT_FOUND";
    throw error;
  }

  let resolvedInboxId = String(inboxId || "").trim();
  let resolvedThreadId = String(threadId || "").trim();

  if (!resolvedThreadId || !isBigIntId(resolvedThreadId)) {
    const ensured = await ensureThreadForContact({
      contactId: normalizedContactId,
      inboxId: resolvedInboxId || null,
    });
    resolvedThreadId = String(ensured?.id || "");
    resolvedInboxId = String(ensured?.inboxId || resolvedInboxId || "");
  }

  if (!resolvedInboxId || !isBigIntId(resolvedInboxId)) {
    const existingThread = await getThreadById(resolvedThreadId);
    resolvedInboxId = String(existingThread?.inboxId || "");
  }

  if (!resolvedInboxId || !isBigIntId(resolvedInboxId)) {
    const defaultInbox = await getDefaultInbox();
    resolvedInboxId = String(defaultInbox?.id || "");
  }

  const inbox = await getInboxById(resolvedInboxId);
  if (!inbox) {
    const error = new Error("Inbox not found.");
    error.code = "INBOX_NOT_FOUND";
    throw error;
  }

  const providerState = resolveCommunicationsProvider({
    providerName: inbox.provider || "",
    user: actorUser,
  });
  if (
    !providerState.provider?.supportsVoiceDial ||
    typeof providerState.provider?.originateCall !== "function"
  ) {
    const error = new Error(
      "This provider does not support server-originated calls.",
    );
    error.code = "PROVIDER_ORIGINATE_UNSUPPORTED";
    throw error;
  }

  const targetPhone = normalizeText(
    toNumber || contact.phoneE164 || contact.phone || "",
    60,
  );
  if (await isCommunicationNumberBlocked(targetPhone)) {
    const error = new Error("This number is blocked and cannot be called.");
    error.code = "COMMUNICATION_NUMBER_BLOCKED";
    throw error;
  }
  const response = await measureMobileTiming("provider", () =>
    providerState.provider.originateCall({
      user: actorUser,
      fromExtension,
      toExtension,
      toNumber: targetPhone,
      contactName: contact.name,
      metadata: {
        contactId: contact.id,
        threadId: resolvedThreadId,
        inboxId: resolvedInboxId,
        ...metadata,
      },
    }),
  );

  const events = Array.isArray(response?.events) ? response.events : [];
  const processed = [];

  if (events.length > 0) {
    for (const event of events) {
      const result = await ingestProviderCallEvent({
        event: {
          ...event,
          inboxId: resolvedInboxId,
          direction: event?.direction || "outbound",
          toNumber: event?.toNumber || targetPhone,
          contactName: event?.contactName || contact.name,
        },
        providerName: providerState.providerName,
        actorUserId: actorUserId || actorUser?.id || null,
      });
      processed.push(result);
    }
  } else {
    const result = await ingestProviderCallEvent({
      event: {
        kind: "call",
        status: "ringing",
        direction: "outbound",
        occurredAt: response?.startedAt || new Date().toISOString(),
        externalCallId: response?.externalCallId || "",
        toNumber: targetPhone,
        contactName: contact.name,
        inboxId: resolvedInboxId,
      },
      providerName: providerState.providerName,
      actorUserId: actorUserId || actorUser?.id || null,
    });
    processed.push(result);
  }

  const latest = processed[processed.length - 1] || null;
  return {
    ok: true,
    provider: providerState.providerName,
    providerResponse: response || null,
    call: latest?.call || null,
    contact: latest?.contact || contact,
    thread: latest?.thread || (await getThreadById(resolvedThreadId)),
    inbox,
  };
}

function normalizeCallSessionStatus(value, fallback = "created") {
  return normalizeSetValue(value, CALL_SESSION_STATUS_SET, fallback);
}

function normalizeRingAttemptStatus(value, fallback = "pending") {
  return normalizeSetValue(value, RING_ATTEMPT_STATUS_SET, fallback);
}

function normalizeCallSurface(value, fallback = "system") {
  return normalizeSetValue(value, CALL_SURFACE_SET, fallback);
}

function normalizePresenceStatusValue(value, fallback = "offline") {
  return normalizeSetValue(value, PRESENCE_STATUS_SET, fallback);
}

function callSessionSelect() {
  return `
    s.*,
    u.name AS answered_by_name,
    d.device_name AS answered_from_device_name
  `;
}

export async function getCallSessionById(callSessionId) {
  const normalizedId = String(callSessionId || "").trim();
  if (!normalizedId || !isBigIntId(normalizedId)) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      s.*,
      u.name AS answered_by_name,
      d.device_name AS answered_from_device_name
    FROM communication_call_sessions s
    LEFT JOIN usatii_staff_directory u ON u.id = s.answered_by_user_id
    LEFT JOIN communication_mobile_devices d ON d.id = s.answered_from_device_id
    WHERE s.id = ${normalizedId}
    LIMIT 1
  `;
  return mapCallSession(rows[0]);
}

export async function getCallSessionByProviderExternalId({
  provider = DEFAULT_COMMUNICATIONS_PROVIDER,
  externalCallId = "",
} = {}) {
  const normalizedProvider =
    normalizeText(provider, 80) || DEFAULT_COMMUNICATIONS_PROVIDER;
  const normalizedExternalCallId = normalizeText(externalCallId, 300);
  if (!normalizedExternalCallId) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      s.*,
      u.name AS answered_by_name,
      d.device_name AS answered_from_device_name
    FROM communication_call_sessions s
    LEFT JOIN usatii_staff_directory u ON u.id = s.answered_by_user_id
    LEFT JOIN communication_mobile_devices d ON d.id = s.answered_from_device_id
    WHERE s.provider = ${normalizedProvider}
      AND s.external_call_id = ${normalizedExternalCallId}
    LIMIT 1
  `;
  return mapCallSession(rows[0]);
}

export async function listActiveCallSessions({
  workspaceId = "usatii",
  inboxId = null,
  limit = 50,
} = {}) {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const ringTimeoutSeconds = Math.max(
    15,
    Math.min(
      120,
      Number(process.env.COMMUNICATIONS_RING_TIMEOUT_SECONDS || 45),
    ),
  );
  const expiredSessions = await sql`
    UPDATE communication_call_sessions
    SET status='missed',ended_at=COALESCE(ended_at,NOW()),failure_reason=COALESCE(failure_reason,'ring_timeout'),version=version+1,updated_at=NOW()
    WHERE workspace_id=${workspaceId}
      AND status IN ('created','ringing')
      AND created_at < NOW() - (${ringTimeoutSeconds} * INTERVAL '1 second')
    RETURNING id
  `;
  if (expiredSessions.length > 0) {
    await sql`
      UPDATE communication_call_ring_attempts
      SET status='timed_out',timed_out_at=COALESCE(timed_out_at,NOW()),updated_at=NOW()
      WHERE call_session_id = ANY(${expiredSessions.map((row) => String(row.id))}::bigint[])
        AND status IN ('pending','push_sent','ringing','displayed')
    `;
  }
  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 100,
    fallback: 50,
  });
  const normalizedInboxId = String(inboxId || "").trim();
  const liveStatuses = [
    "created",
    "ringing",
    "accepted",
    "connecting",
    "active",
    "held",
    "transferring",
  ];

  const rows =
    normalizedInboxId && isBigIntId(normalizedInboxId)
      ? await sql`
        SELECT
          s.*,
          u.name AS answered_by_name,
          d.device_name AS answered_from_device_name
        FROM communication_call_sessions s
        LEFT JOIN usatii_staff_directory u ON u.id = s.answered_by_user_id
        LEFT JOIN communication_mobile_devices d ON d.id = s.answered_from_device_id
        WHERE s.workspace_id = ${workspaceId}
          AND s.inbox_id = ${normalizedInboxId}
          AND s.status = ANY(${liveStatuses})
        ORDER BY s.updated_at DESC, s.id DESC
        LIMIT ${normalizedLimit}
      `
      : await sql`
        SELECT
          s.*,
          u.name AS answered_by_name,
          d.device_name AS answered_from_device_name
        FROM communication_call_sessions s
        LEFT JOIN usatii_staff_directory u ON u.id = s.answered_by_user_id
        LEFT JOIN communication_mobile_devices d ON d.id = s.answered_from_device_id
        WHERE s.workspace_id = ${workspaceId}
          AND s.status = ANY(${liveStatuses})
        ORDER BY s.updated_at DESC, s.id DESC
        LIMIT ${normalizedLimit}
      `;

  return rows.map(mapCallSession).filter(Boolean);
}

export async function upsertMobileSoftphoneDevice({
  workspaceId = "usatii",
  userId,
  platform = "ios",
  appInstallId,
  deviceName = "",
  systemVersion = "",
  appVersion = "",
  apnsToken = "",
  voipPushToken = "",
  tokenEnvironment = "sandbox",
  callbackNumber = "",
  mediaMode = "notification_only",
} = {}) {
  const normalizedUserId = String(userId || "").trim();
  const normalizedInstallId = normalizeText(appInstallId || "", 180);
  if (!normalizedUserId || !isBigIntId(normalizedUserId)) {
    const error = new Error("User id is required.");
    error.code = "MOBILE_DEVICE_INVALID_USER";
    throw error;
  }
  if (!normalizedInstallId) {
    const error = new Error("App install id is required.");
    error.code = "MOBILE_DEVICE_INVALID_INSTALL";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO communication_mobile_devices (
      workspace_id,
      user_id,
      platform,
      app_install_id,
      device_name,
      system_version,
      app_version,
      apns_token,
      voip_push_token,
      token_environment,
      callback_number,
      media_mode,
      last_seen_at,
      is_active,
      revoked_at,
      updated_at
    )
    VALUES (
      ${normalizeText(workspaceId, 120) || "usatii"},
      ${normalizedUserId},
      ${normalizeText(platform, 30) || "ios"},
      ${normalizedInstallId},
      ${normalizeText(deviceName, 180)},
      ${normalizeText(systemVersion, 120)},
      ${normalizeText(appVersion, 80)},
      ${normalizeText(apnsToken, 500)},
      ${normalizeText(voipPushToken, 500)},
      ${normalizeText(tokenEnvironment, 30) || "sandbox"},
      ${normalizePhoneToE164(callbackNumber) || normalizeText(callbackNumber, 40)},
      ${["callback", "native_sip"].includes(normalizeText(mediaMode, 40)) ? normalizeText(mediaMode, 40) : "notification_only"},
      NOW(),
      TRUE,
      NULL,
      NOW()
    )
    ON CONFLICT (app_install_id)
    DO UPDATE SET
      user_id = EXCLUDED.user_id,
      platform = EXCLUDED.platform,
      device_name = EXCLUDED.device_name,
      system_version = EXCLUDED.system_version,
      app_version = EXCLUDED.app_version,
      apns_token = EXCLUDED.apns_token,
      voip_push_token = EXCLUDED.voip_push_token,
      token_environment = EXCLUDED.token_environment,
      callback_number = EXCLUDED.callback_number,
      media_mode = EXCLUDED.media_mode,
      last_seen_at = NOW(),
      is_active = TRUE,
      revoked_at = NULL,
      updated_at = NOW()
    RETURNING *
  `;

  const registeredDevice = rows[0];
  const normalizedVoipPushToken = normalizeText(voipPushToken, 500);
  if (registeredDevice?.id && normalizedVoipPushToken) {
    await sql`
      UPDATE communication_mobile_devices
      SET
        is_active = FALSE,
        revoked_at = COALESCE(revoked_at, NOW()),
        updated_at = NOW()
      WHERE user_id = ${normalizedUserId}
        AND id <> ${registeredDevice.id}
        AND voip_push_token = ${normalizedVoipPushToken}
        AND is_active = TRUE
    `;
  }

  return mapMobileDevice(registeredDevice);
}

export async function getMobileSoftphoneDeviceById(deviceId) {
  const normalizedId = String(deviceId || "").trim();
  if (!normalizedId || !isBigIntId(normalizedId)) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT *
    FROM communication_mobile_devices
    WHERE id = ${normalizedId}
    LIMIT 1
  `;
  return mapMobileDevice(rows[0]);
}

export async function updateSoftphoneRegistration({
  workspaceId = "usatii",
  userId,
  deviceId = null,
  extensionId = "",
  extensionNumber = "",
  surface = "mobile",
  presenceStatus = "offline",
  currentCallSessionId = null,
} = {}) {
  const normalizedUserId = String(userId || "").trim();
  if (!normalizedUserId || !isBigIntId(normalizedUserId)) {
    const error = new Error("User id is required.");
    error.code = "SOFTPHONE_REGISTRATION_INVALID_USER";
    throw error;
  }

  const normalizedDeviceId = String(deviceId || "").trim();
  const normalizedSurface = normalizeCallSurface(surface, "mobile");
  let normalizedPresence = normalizePresenceStatusValue(
    presenceStatus,
    "offline",
  );
  const normalizedCallSessionId = String(currentCallSessionId || "").trim();

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const preferenceRows=await sql`SELECT availability_status FROM communication_user_preferences WHERE user_id=${normalizedUserId} LIMIT 1`;
  const availabilityPreference=preferenceRows[0]?.availability_status||"available";
  if(availabilityPreference==="away")normalizedPresence="away";
  if(availabilityPreference==="dnd")normalizedPresence="offline";
  const rows = await sql`
    INSERT INTO communication_softphone_registrations (
      workspace_id,
      user_id,
      device_id,
      extension_id,
      extension_number,
      surface,
      presence_status,
      registered_at,
      last_heartbeat_at,
      current_call_session_id,
      updated_at
    )
    VALUES (
      ${normalizeText(workspaceId, 120) || "usatii"},
      ${normalizedUserId},
      ${normalizedDeviceId && isBigIntId(normalizedDeviceId) ? normalizedDeviceId : null},
      ${normalizeText(extensionId, 120)},
      ${normalizeText(extensionNumber, 30)},
      ${normalizedSurface},
      ${normalizedPresence},
      ${normalizedPresence === "offline" ? null : new Date().toISOString()},
      NOW(),
      ${normalizedCallSessionId && isBigIntId(normalizedCallSessionId) ? normalizedCallSessionId : null},
      NOW()
    )
    ON CONFLICT (user_id, COALESCE(device_id, 0), surface)
    DO UPDATE SET
      extension_id = EXCLUDED.extension_id,
      extension_number = EXCLUDED.extension_number,
      presence_status = EXCLUDED.presence_status,
      registered_at = COALESCE(communication_softphone_registrations.registered_at, EXCLUDED.registered_at),
      last_heartbeat_at = NOW(),
      current_call_session_id = EXCLUDED.current_call_session_id,
      updated_at = NOW()
    RETURNING *
  `;

  return mapSoftphoneRegistration(rows[0]);
}

export async function setCommunicationAvailabilityPreference({ userId, status = "available", customStatusText } = {}) {
  const normalizedUserId=String(userId||"").trim();
  const normalizedStatus=["available","away","dnd"].includes(String(status||"").toLowerCase())?String(status).toLowerCase():"available";
  if(!isBigIntId(normalizedUserId))throw new Error("A valid user is required.");
  await ensureCommunicationsSchema();
  const rows=await getSqlClient()`
    INSERT INTO communication_user_preferences (user_id,availability_status,notifications_enabled,custom_status_text)
    VALUES (${normalizedUserId},${normalizedStatus},${normalizedStatus!=="dnd"},${normalizeText(customStatusText, 120)})
    ON CONFLICT (user_id) DO UPDATE SET availability_status=EXCLUDED.availability_status,notifications_enabled=EXCLUDED.notifications_enabled,custom_status_text=CASE WHEN ${customStatusText === undefined} THEN communication_user_preferences.custom_status_text ELSE EXCLUDED.custom_status_text END,updated_at=NOW()
    RETURNING *
  `;
  await getSqlClient()`UPDATE communication_softphone_registrations SET presence_status=${normalizedStatus==="dnd"?"offline":normalizedStatus},updated_at=NOW() WHERE user_id=${normalizedUserId}`;
  return {userId:normalizedUserId,status:normalizedStatus,notificationsEnabled:Boolean(rows[0]?.notifications_enabled),customStatusText:rows[0]?.custom_status_text||"",updatedAt:rows[0]?.updated_at};
}

export async function getCommunicationAvailabilityPreference(userId) {
  const normalizedUserId=String(userId||"").trim();
  if(!isBigIntId(normalizedUserId))return {userId:normalizedUserId,status:"available",notificationsEnabled:true,customStatusText:""};
  await ensureCommunicationsSchema();
  const rows=await getSqlClient()`SELECT * FROM communication_user_preferences WHERE user_id=${normalizedUserId} LIMIT 1`;
  return rows[0]?{userId:normalizedUserId,status:rows[0].availability_status,notificationsEnabled:Boolean(rows[0].notifications_enabled),customStatusText:rows[0].custom_status_text||"",updatedAt:rows[0].updated_at}:{userId:normalizedUserId,status:"available",notificationsEnabled:true,customStatusText:""};
}

export async function upsertWebPushSubscription({
  workspaceId = "usatii",
  userId,
  endpoint = "",
  authKey = "",
  p256dhKey = "",
  userAgent = "",
  extensionId = "",
  extensionNumber = "",
} = {}) {
  const normalizedUserId = String(userId || "").trim();
  const normalizedEndpoint = normalizeText(endpoint, 2000);
  const normalizedAuthKey = normalizeText(authKey, 500);
  const normalizedP256dhKey = normalizeText(p256dhKey, 500);
  if (
    !normalizedUserId ||
    !isBigIntId(normalizedUserId) ||
    !normalizedEndpoint ||
    !normalizedAuthKey ||
    !normalizedP256dhKey
  ) {
    const error = new Error(
      "User and valid web push subscription keys are required.",
    );
    error.code = "WEB_PUSH_SUBSCRIPTION_INVALID";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO communication_web_push_subscriptions (
      workspace_id,
      user_id,
      endpoint,
      auth_key,
      p256dh_key,
      user_agent,
      extension_id,
      extension_number,
      is_active,
      last_seen_at,
      updated_at,
      revoked_at
    )
    VALUES (
      ${normalizeText(workspaceId, 120) || "usatii"},
      ${normalizedUserId},
      ${normalizedEndpoint},
      ${normalizedAuthKey},
      ${normalizedP256dhKey},
      ${normalizeText(userAgent, 500)},
      ${normalizeText(extensionId, 120)},
      ${normalizeText(extensionNumber, 30)},
      TRUE,
      NOW(),
      NOW(),
      NULL
    )
    ON CONFLICT (endpoint)
    DO UPDATE SET
      workspace_id = EXCLUDED.workspace_id,
      user_id = EXCLUDED.user_id,
      auth_key = EXCLUDED.auth_key,
      p256dh_key = EXCLUDED.p256dh_key,
      user_agent = EXCLUDED.user_agent,
      extension_id = EXCLUDED.extension_id,
      extension_number = EXCLUDED.extension_number,
      is_active = TRUE,
      last_seen_at = NOW(),
      updated_at = NOW(),
      revoked_at = NULL
    RETURNING *
  `;

  return mapWebPushSubscription(rows[0]);
}

export async function deactivateWebPushSubscription({
  userId,
  endpoint = "",
} = {}) {
  const normalizedUserId = String(userId || "").trim();
  const normalizedEndpoint = normalizeText(endpoint, 2000);
  if (!normalizedUserId || !isBigIntId(normalizedUserId) || !normalizedEndpoint)
    return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE communication_web_push_subscriptions
    SET
      is_active = FALSE,
      revoked_at = COALESCE(revoked_at, NOW()),
      updated_at = NOW()
    WHERE user_id = ${normalizedUserId}
      AND endpoint = ${normalizedEndpoint}
    RETURNING *
  `;
  return mapWebPushSubscription(rows[0]);
}

export async function createCallEventRecord({
  workspaceId = "usatii",
  inboxId = null,
  phoneNumberId = "",
  threadId = null,
  callSessionId,
  callVersion = 1,
  eventType,
  actorType = "system",
  actorUserId = null,
  surface = "system",
  deviceId = null,
  providerPayloadJson = {},
  payloadJson = {},
  occurredAt = null,
} = {}) {
  const normalizedCallSessionId = String(callSessionId || "").trim();
  const normalizedEventType = normalizeText(eventType, 160);
  if (
    !normalizedCallSessionId ||
    !isBigIntId(normalizedCallSessionId) ||
    !normalizedEventType
  ) {
    return null;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO communication_call_events (
      event_id,
      workspace_id,
      inbox_id,
      phone_number_id,
      thread_id,
      call_session_id,
      call_version,
      event_type,
      actor_type,
      actor_user_id,
      surface,
      device_id,
      provider_payload_json,
      payload_json,
      occurred_at
    )
    VALUES (
      ${`evt_${randomUUID()}`},
      ${normalizeText(workspaceId, 120) || "usatii"},
      ${inboxId && isBigIntId(inboxId) ? String(inboxId) : null},
      ${normalizeText(phoneNumberId, 120)},
      ${threadId && isBigIntId(threadId) ? String(threadId) : null},
      ${normalizedCallSessionId},
      ${clampNumber(callVersion, { min: 1, max: 1_000_000, fallback: 1 })},
      ${normalizedEventType},
      ${normalizeText(actorType, 40) || "system"},
      ${actorUserId && isBigIntId(actorUserId) ? String(actorUserId) : null},
      ${normalizeCallSurface(surface, "system")},
      ${deviceId && isBigIntId(deviceId) ? String(deviceId) : null},
      ${JSON.stringify(providerPayloadJson || {})}::jsonb,
      ${JSON.stringify(payloadJson || {})}::jsonb,
      ${toIsoDate(occurredAt || new Date())}
    )
    RETURNING *
  `;
  return mapCallEvent(rows[0]);
}

export function mapCallEventEnvelope(event = null) {
  if (!event) return null;
  return {
    eventId: event.eventId || "",
    eventType: event.eventType || "",
    workspaceId: event.workspaceId || "usatii",
    inboxId: event.inboxId || null,
    phoneNumberId: event.phoneNumberId || null,
    threadId: event.threadId || null,
    callSessionId: event.callSessionId || null,
    callVersion: Number(event.callVersion || 0),
    occurredAt: event.occurredAt || event.createdAt || null,
    actor: {
      type: event.actorType || "system",
      userId: event.actorUserId || null,
      displayName: event.actorName || "",
    },
    surface: event.surface || "system",
    device: {
      deviceId: event.deviceId || null,
      displayName: event.deviceName || "",
    },
    payload: event.payloadJson || {},
  };
}

export async function listCallEvents({
  workspaceId = "usatii",
  inboxId = null,
  phoneNumberId = "",
  threadId = null,
  callSessionId = null,
  afterEventId = "",
  limit = 100,
} = {}) {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedWorkspaceId = normalizeText(workspaceId, 120) || "usatii";
  const normalizedInboxId = String(inboxId || "").trim();
  const normalizedThreadId = String(threadId || "").trim();
  const normalizedCallSessionId = String(callSessionId || "").trim();
  const normalizedPhoneNumberId = normalizeText(phoneNumberId, 120);
  const filterInboxId =
    normalizedInboxId && isBigIntId(normalizedInboxId)
      ? normalizedInboxId
      : null;
  const filterThreadId =
    normalizedThreadId && isBigIntId(normalizedThreadId)
      ? normalizedThreadId
      : null;
  const filterCallSessionId =
    normalizedCallSessionId && isBigIntId(normalizedCallSessionId)
      ? normalizedCallSessionId
      : null;
  const normalizedLimit = clampNumber(limit, {
    min: 1,
    max: 500,
    fallback: 100,
  });
  const normalizedAfterEventId = normalizeText(afterEventId, 180);

  let afterRowId = 0;
  if (normalizedAfterEventId) {
    const cursorRows = await sql`
      SELECT id
      FROM communication_call_events
      WHERE event_id = ${normalizedAfterEventId}
        AND workspace_id = ${normalizedWorkspaceId}
      LIMIT 1
    `;
    afterRowId = Number(cursorRows[0]?.id || 0);
  }

  const rows = await sql`
    SELECT
      e.id,
      e.event_id,
      e.workspace_id,
      e.inbox_id,
      e.phone_number_id,
      e.thread_id,
      e.call_session_id,
      e.call_version,
      e.event_type,
      e.actor_type,
      e.actor_user_id,
      e.surface,
      e.device_id,
      e.payload_json,
      e.occurred_at,
      e.created_at,
      u.name AS actor_name,
      d.device_name
    FROM communication_call_events e
    LEFT JOIN usatii_staff_directory u ON u.id = e.actor_user_id
    LEFT JOIN communication_mobile_devices d ON d.id = e.device_id
    WHERE e.workspace_id = ${normalizedWorkspaceId}
      AND e.id > ${afterRowId}
      AND (${filterInboxId}::bigint IS NULL OR e.inbox_id = ${filterInboxId}::bigint)
      AND (${filterThreadId}::bigint IS NULL OR e.thread_id = ${filterThreadId}::bigint)
      AND (${filterCallSessionId}::bigint IS NULL OR e.call_session_id = ${filterCallSessionId}::bigint)
      AND (${normalizedPhoneNumberId || null}::text IS NULL OR e.phone_number_id = ${normalizedPhoneNumberId})
    ORDER BY e.id ASC
    LIMIT ${normalizedLimit}
  `;

  return rows.map(mapCallEvent).filter(Boolean);
}

export async function getLatestCallEventId({
  workspaceId = "usatii",
  inboxId = null,
  phoneNumberId = "",
  threadId = null,
  callSessionId = null,
} = {}) {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedWorkspaceId = normalizeText(workspaceId, 120) || "usatii";
  const normalizedInboxId = String(inboxId || "").trim();
  const normalizedThreadId = String(threadId || "").trim();
  const normalizedCallSessionId = String(callSessionId || "").trim();
  const normalizedPhoneNumberId = normalizeText(phoneNumberId, 120);
  const filterInboxId =
    normalizedInboxId && isBigIntId(normalizedInboxId)
      ? normalizedInboxId
      : null;
  const filterThreadId =
    normalizedThreadId && isBigIntId(normalizedThreadId)
      ? normalizedThreadId
      : null;
  const filterCallSessionId =
    normalizedCallSessionId && isBigIntId(normalizedCallSessionId)
      ? normalizedCallSessionId
      : null;

  const rows = await sql`
    SELECT event_id
    FROM communication_call_events
    WHERE workspace_id = ${normalizedWorkspaceId}
      AND (${filterInboxId}::bigint IS NULL OR inbox_id = ${filterInboxId}::bigint)
      AND (${filterThreadId}::bigint IS NULL OR thread_id = ${filterThreadId}::bigint)
      AND (${filterCallSessionId}::bigint IS NULL OR call_session_id = ${filterCallSessionId}::bigint)
      AND (${normalizedPhoneNumberId || null}::text IS NULL OR phone_number_id = ${normalizedPhoneNumberId})
    ORDER BY id DESC
    LIMIT 1
  `;
  return rows[0]?.event_id || "";
}

export async function listActiveCallSnapshots({
  workspaceId = "usatii",
  inboxId = null,
  limit = 50,
} = {}) {
  const sessions = await listActiveCallSessions({
    workspaceId,
    inboxId,
    limit,
  });
  if (sessions.length === 0) return [];

  const sql = getSqlClient();
  const sessionIds = sessions.map((session) => String(session.id));
  const rows = await sql`
    SELECT
      a.*,
      u.name AS user_name,
      d.device_name
    FROM communication_call_ring_attempts a
    LEFT JOIN usatii_staff_directory u ON u.id = a.user_id
    LEFT JOIN communication_mobile_devices d ON d.id = a.device_id
    WHERE a.call_session_id = ANY(${sessionIds}::bigint[])
    ORDER BY a.call_session_id ASC, a.created_at ASC, a.id ASC
  `;
  const attemptsBySession = new Map();
  for (const attempt of rows.map(mapRingAttempt).filter(Boolean)) {
    const attempts = attemptsBySession.get(attempt.callSessionId) || [];
    attempts.push(attempt);
    attemptsBySession.set(attempt.callSessionId, attempts);
  }

  return sessions.map((callSession) => ({
    callSession,
    ringAttempts: attemptsBySession.get(String(callSession.id)) || [],
  }));
}

export async function createOrUpdateCallSession({
  workspaceId = "usatii",
  inboxId = null,
  phoneNumberId = "",
  departmentKey = "",
  threadId = null,
  contactId = null,
  callRecordId = null,
  provider = DEFAULT_COMMUNICATIONS_PROVIDER,
  providerCallId = "",
  externalCallId = "",
  pbxChannelId = "",
  bridgeId = "",
  direction = "inbound",
  status = "created",
  fromNumber = "",
  toNumber = "",
  callerDisplayName = "",
  recordingStatus = "",
  recordingUrl = "",
  transcriptStatus = "",
  summaryStatus = "",
} = {}) {
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedExternalCallId = normalizeText(
    externalCallId || providerCallId,
    300,
  );
  const normalizedProvider =
    normalizeText(provider, 80) || DEFAULT_COMMUNICATIONS_PROVIDER;
  const normalizedStatus = normalizeCallSessionStatus(status, "created");
  const normalizedDirection = normalizeCallDirection(direction, "inbound");

  const existingRows = normalizedExternalCallId
    ? await sql`
        SELECT id
        FROM communication_call_sessions
        WHERE provider = ${normalizedProvider}
          AND external_call_id = ${normalizedExternalCallId}
        LIMIT 1
      `
    : [];

  const existingId = existingRows[0]?.id ? String(existingRows[0].id) : "";
  const rows = existingId
    ? await sql`
        UPDATE communication_call_sessions
        SET
          inbox_id = COALESCE(${inboxId && isBigIntId(inboxId) ? String(inboxId) : null}, inbox_id),
          phone_number_id = COALESCE(${normalizeText(phoneNumberId, 120) || null}, phone_number_id),
          department_key = COALESCE(${normalizeText(departmentKey, 120) || null}, department_key),
          thread_id = COALESCE(${threadId && isBigIntId(threadId) ? String(threadId) : null}, thread_id),
          contact_id = COALESCE(${contactId && isBigIntId(contactId) ? String(contactId) : null}, contact_id),
          call_record_id = COALESCE(${callRecordId && isBigIntId(callRecordId) ? String(callRecordId) : null}, call_record_id),
          provider_call_id = COALESCE(${normalizeText(providerCallId, 300) || null}, provider_call_id),
          pbx_channel_id = COALESCE(${normalizeText(pbxChannelId, 300) || null}, pbx_channel_id),
          bridge_id = COALESCE(${normalizeText(bridgeId, 300) || null}, bridge_id),
          direction = ${normalizedDirection},
          status = CASE
            WHEN status IN ('ended','missed','failed') THEN status
            WHEN status IN ('active','held','transferring') AND ${normalizedStatus} IN ('created','ringing','accepted','connecting') THEN status
            ELSE ${normalizedStatus} END,
          from_number = COALESCE(${normalizeText(fromNumber, 80) || null}, from_number),
          to_number = COALESCE(${normalizeText(toNumber, 80) || null}, to_number),
          caller_display_name = COALESCE(${normalizeText(callerDisplayName, 180) || null}, caller_display_name),
          recording_status = COALESCE(${normalizeText(recordingStatus, 80) || null}, recording_status),
          recording_url = COALESCE(${normalizeText(recordingUrl, 2000) || null}, recording_url),
          transcript_status = COALESCE(${normalizeText(transcriptStatus, 80) || null}, transcript_status),
          summary_status = COALESCE(${normalizeText(summaryStatus, 80) || null}, summary_status),
          version = version + 1,
          updated_at = NOW()
        WHERE id = ${existingId}
        RETURNING *
      `
    : await sql`
        INSERT INTO communication_call_sessions (
          workspace_id,
          inbox_id,
          phone_number_id,
          department_key,
          thread_id,
          contact_id,
          call_record_id,
          provider,
          provider_call_id,
          external_call_id,
          pbx_channel_id,
          bridge_id,
          direction,
          status,
          from_number,
          to_number,
          caller_display_name,
          recording_status,
          recording_url,
          transcript_status,
          summary_status
        )
        VALUES (
          ${normalizeText(workspaceId, 120) || "usatii"},
          ${inboxId && isBigIntId(inboxId) ? String(inboxId) : null},
          ${normalizeText(phoneNumberId, 120)},
          ${normalizeText(departmentKey, 120)},
          ${threadId && isBigIntId(threadId) ? String(threadId) : null},
          ${contactId && isBigIntId(contactId) ? String(contactId) : null},
          ${callRecordId && isBigIntId(callRecordId) ? String(callRecordId) : null},
          ${normalizedProvider},
          ${normalizeText(providerCallId, 300)},
          ${normalizedExternalCallId},
          ${normalizeText(pbxChannelId, 300)},
          ${normalizeText(bridgeId, 300)},
          ${normalizedDirection},
          ${normalizedStatus},
          ${normalizeText(fromNumber, 80)},
          ${normalizeText(toNumber, 80)},
          ${normalizeText(callerDisplayName, 180)},
          ${normalizeText(recordingStatus, 80)},
          ${normalizeText(recordingUrl, 2000)},
          ${normalizeText(transcriptStatus, 80)},
          ${normalizeText(summaryStatus, 80)}
        )
        RETURNING *
      `;

  return getCallSessionById(rows[0]?.id);
}

export async function createRingAttempt({
  workspaceId = "usatii",
  callSessionId,
  userId = null,
  deviceId = null,
  extensionId = "",
  extensionNumber = "",
  surface = "mobile",
  status = "pending",
  metadataJson = {},
} = {}) {
  const normalizedCallSessionId = String(callSessionId || "").trim();
  if (!normalizedCallSessionId || !isBigIntId(normalizedCallSessionId))
    return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedStatus = normalizeRingAttemptStatus(status, "pending");
  const nowColumn =
    normalizedStatus === "push_sent"
      ? "push_sent_at"
      : normalizedStatus === "displayed"
        ? "displayed_at"
        : normalizedStatus === "accepted"
          ? "accepted_at"
          : normalizedStatus === "answered"
            ? "answered_at"
            : "";
  const rows = await sql`
    INSERT INTO communication_call_ring_attempts (
      workspace_id,
      call_session_id,
      user_id,
      device_id,
      extension_id,
      extension_number,
      surface,
      status,
      push_sent_at,
      displayed_at,
      accepted_at,
      answered_at,
      metadata_json
    )
    VALUES (
      ${normalizeText(workspaceId, 120) || "usatii"},
      ${normalizedCallSessionId},
      ${userId && isBigIntId(userId) ? String(userId) : null},
      ${deviceId && isBigIntId(deviceId) ? String(deviceId) : null},
      ${normalizeText(extensionId, 120)},
      ${normalizeText(extensionNumber, 30)},
      ${normalizeCallSurface(surface, "mobile")},
      ${normalizedStatus},
      ${nowColumn === "push_sent_at" ? new Date().toISOString() : null},
      ${nowColumn === "displayed_at" ? new Date().toISOString() : null},
      ${nowColumn === "accepted_at" ? new Date().toISOString() : null},
      ${nowColumn === "answered_at" ? new Date().toISOString() : null},
      ${JSON.stringify(metadataJson && typeof metadataJson === "object" ? metadataJson : {})}::jsonb
    )
    RETURNING *
  `;
  return mapRingAttempt(rows[0]);
}

export async function listSoftphoneRingCandidates({
  workspaceId = "usatii",
  inboxId = null,
  extensionNumbers = [],
} = {}) {
  await Promise.all([ensureCommunicationsSchema(), ensurePushPreferenceSchema()]);
  const sql = getSqlClient();
  const normalizedExtensionNumbers = Array.from(
    new Set(
      (Array.isArray(extensionNumbers) ? extensionNumbers : [])
        .map((value) => normalizeText(value, 30).replace(/[^\d]/g, ""))
        .filter(Boolean),
    ),
  );
  const rows = await sql`
    SELECT
      r.*,
      d.device_name,
      d.voip_push_token,
      d.token_environment,
      d.callback_number,
      d.media_mode,
      d.is_active AS device_is_active,
      u.name AS user_name,
      u.email AS user_email,
      u.status AS user_status,
      u.role AS user_role
    FROM communication_softphone_registrations r
    LEFT JOIN communication_mobile_devices d ON d.id = r.device_id
    LEFT JOIN usatii_staff_directory u ON u.id = r.user_id
    LEFT JOIN communication_user_preferences preference ON preference.user_id=r.user_id
    WHERE r.workspace_id = ${normalizeText(workspaceId, 120) || "usatii"}
      AND r.surface = 'mobile'
      AND r.presence_status = 'available'
      AND COALESCE(preference.availability_status,'available')='available'
      AND u.status = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM mobile_push_mutes mute
        WHERE mute.principal_kind = 'staff' AND mute.principal_id = r.user_id
          AND mute.preference_key = ANY(${pushMuteKeys(incomingCallPreference)}::text[])
      )
      AND NOT EXISTS (
        SELECT 1 FROM communication_call_sessions outbound
        WHERE outbound.answered_by_user_id=r.user_id AND outbound.direction='outbound'
          AND outbound.status IN ('created','connecting','ringing','active','held','transferring')
          AND (outbound.pbx_channel_id IS NOT NULL OR outbound.created_at>NOW()-INTERVAL '2 minutes')
      )
      AND (
        ${normalizedExtensionNumbers.length === 0}
        OR r.extension_number = ANY(${normalizedExtensionNumbers}::text[])
      )
      AND d.is_active = TRUE
      AND d.revoked_at IS NULL
      AND d.voip_push_token IS NOT NULL
      AND d.voip_push_token <> ''
    ORDER BY r.last_heartbeat_at DESC NULLS LAST, r.id ASC
    LIMIT 50
  `;

  const seenMobilePushTokens = new Set();
  const softphoneCandidates = rows
    .map((row) => {
      const pushToken = String(row.voip_push_token || "").trim();
      if (!pushToken || seenMobilePushTokens.has(pushToken)) return null;
      seenMobilePushTokens.add(pushToken);
      return {
        userId: row.user_id ? String(row.user_id) : "",
        userName: row.user_name || row.user_email || "Staff",
        deviceId: row.device_id ? String(row.device_id) : null,
        deviceName:
          row.device_name ||
          (row.surface === "mobile" ? "iPhone" : row.surface),
        extensionId: row.extension_id || "",
        extensionNumber: row.extension_number || "",
        surface: "mobile",
        displayName:
          row.device_name || row.user_name || row.user_email || "Staff device",
        ringPriority: row.surface === "mobile" ? 10 : 5,
        voipPushToken: row.voip_push_token || "",
        tokenEnvironment: row.token_environment || "sandbox",
        callbackNumber: row.callback_number || "",
        mediaMode: row.media_mode || "notification_only",
      };
    })
    .filter((item) => item?.userId);

  return softphoneCandidates;
}

export async function listRingAttemptsForCall(callSessionId) {
  const normalizedCallSessionId = String(callSessionId || "").trim();
  if (!normalizedCallSessionId || !isBigIntId(normalizedCallSessionId))
    return [];

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      a.*,
      u.name AS user_name,
      d.device_name
    FROM communication_call_ring_attempts a
    LEFT JOIN usatii_staff_directory u ON u.id = a.user_id
    LEFT JOIN communication_mobile_devices d ON d.id = a.device_id
    WHERE a.call_session_id = ${normalizedCallSessionId}
    ORDER BY a.created_at ASC, a.id ASC
  `;
  return rows.map(mapRingAttempt).filter(Boolean);
}

export async function listMobileRingAttemptPushTargets({
  callSessionId,
  statuses = ["cancelled"],
} = {}) {
  const normalizedCallSessionId = String(callSessionId || "").trim();
  if (!normalizedCallSessionId || !isBigIntId(normalizedCallSessionId))
    return [];
  const normalizedStatuses = (Array.isArray(statuses) ? statuses : [])
    .map((status) => normalizeText(status, 40).toLowerCase())
    .filter((status) => RING_ATTEMPT_STATUS_SET.has(status));
  if (normalizedStatuses.length === 0) return [];

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      a.*,
      d.voip_push_token,
      d.token_environment,
      d.is_active AS device_is_active,
      d.revoked_at AS device_revoked_at
    FROM communication_call_ring_attempts a
    LEFT JOIN communication_mobile_devices d ON d.id = a.device_id
    WHERE a.call_session_id = ${normalizedCallSessionId}
      AND a.surface = 'mobile'
      AND a.status = ANY(${normalizedStatuses}::text[])
      AND d.is_active = TRUE
      AND d.revoked_at IS NULL
      AND d.voip_push_token IS NOT NULL
      AND d.voip_push_token <> ''
    ORDER BY a.updated_at DESC, a.id ASC
  `;

  return rows
    .map((row) => ({
      ringAttempt: mapRingAttempt(row),
      userId: row.user_id ? String(row.user_id) : "",
      deviceId: row.device_id ? String(row.device_id) : null,
      voipPushToken: row.voip_push_token || "",
      tokenEnvironment: row.token_environment || "sandbox",
    }))
    .filter((item) => item.ringAttempt?.id && item.voipPushToken);
}

export async function updateRingAttemptPushStatus({
  ringAttemptId,
  status = "push_sent",
  failureReason = "",
} = {}) {
  const normalizedRingAttemptId = String(ringAttemptId || "").trim();
  if (!normalizedRingAttemptId || !isBigIntId(normalizedRingAttemptId))
    return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedStatus = normalizeRingAttemptStatus(status, "push_sent");
  const rows = await sql`
    UPDATE communication_call_ring_attempts
    SET
      status = ${normalizedStatus},
      push_sent_at = CASE WHEN ${normalizedStatus} = 'push_sent' THEN COALESCE(push_sent_at, NOW()) ELSE push_sent_at END,
      failed_at = CASE WHEN ${normalizedStatus} = 'failed' THEN COALESCE(failed_at, NOW()) ELSE failed_at END,
      failure_reason = CASE WHEN ${normalizeText(failureReason, 300) || null}::text IS NOT NULL THEN ${normalizeText(failureReason, 300)} ELSE failure_reason END,
      updated_at = NOW()
    WHERE id = ${normalizedRingAttemptId}
    RETURNING *
  `;
  return mapRingAttempt(rows[0]);
}

export async function markRingAttemptDisplayed({
  ringAttemptId,
  userId,
  callSessionId = null,
  deviceId = null,
} = {}) {
  const normalizedRingAttemptId = String(ringAttemptId || "").trim();
  const normalizedUserId = String(userId || "").trim();
  const normalizedCallSessionId = String(callSessionId || "").trim();
  const normalizedDeviceId = String(deviceId || "").trim();
  if (
    !normalizedRingAttemptId ||
    !isBigIntId(normalizedRingAttemptId) ||
    !normalizedUserId ||
    !isBigIntId(normalizedUserId)
  ) {
    return null;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE communication_call_ring_attempts
    SET
      status = CASE
        WHEN status IN ('pending', 'push_sent', 'ringing') THEN 'displayed'
        ELSE status
      END,
      displayed_at = COALESCE(displayed_at, NOW()),
      updated_at = NOW()
    WHERE id = ${normalizedRingAttemptId}
      AND user_id = ${normalizedUserId}
      AND surface = 'mobile'
      AND (${normalizedCallSessionId && isBigIntId(normalizedCallSessionId) ? normalizedCallSessionId : null}::bigint IS NULL OR call_session_id = ${normalizedCallSessionId && isBigIntId(normalizedCallSessionId) ? normalizedCallSessionId : null})
      AND (${normalizedDeviceId && isBigIntId(normalizedDeviceId) ? normalizedDeviceId : null}::bigint IS NULL OR device_id = ${normalizedDeviceId && isBigIntId(normalizedDeviceId) ? normalizedDeviceId : null})
      AND status IN ('pending', 'push_sent', 'ringing', 'displayed')
    RETURNING *
  `;
  return mapRingAttempt(rows[0]);
}

export async function updateCallSessionLifecycle({
  callSessionId = null,
  provider = DEFAULT_COMMUNICATIONS_PROVIDER,
  externalCallId = "",
  status,
  pbxChannelId = "",
  bridgeId = "",
  failureReason = "",
  occurredAt = null,
} = {}) {
  const normalizedCallSessionId = String(callSessionId || "").trim();
  const normalizedProvider =
    normalizeText(provider, 80) || DEFAULT_COMMUNICATIONS_PROVIDER;
  const normalizedExternalCallId = normalizeText(externalCallId, 300);
  const normalizedStatus = normalizeCallSessionStatus(status, "active");
  if (
    (!normalizedCallSessionId || !isBigIntId(normalizedCallSessionId)) &&
    !normalizedExternalCallId
  )
    return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const timestamp = toIsoDate(occurredAt || new Date());
  const rows = await sql`
    UPDATE communication_call_sessions
    SET
      status = ${normalizedStatus},
      pbx_channel_id = COALESCE(${normalizeText(pbxChannelId, 300) || null}, pbx_channel_id),
      bridge_id = COALESCE(${normalizeText(bridgeId, 300) || null}, bridge_id),
      answered_at = CASE WHEN ${normalizedStatus} = 'active' THEN COALESCE(answered_at, ${timestamp}) ELSE answered_at END,
      bridged_at = CASE WHEN ${normalizedStatus} = 'active' THEN COALESCE(bridged_at, ${timestamp}) ELSE bridged_at END,
      ended_at = CASE WHEN ${normalizedStatus} = 'ended' THEN COALESCE(ended_at, ${timestamp}) ELSE ended_at END,
      missed_at = CASE WHEN ${normalizedStatus} = 'missed' THEN COALESCE(missed_at, ${timestamp}) ELSE missed_at END,
      failed_at = CASE WHEN ${normalizedStatus} = 'failed' THEN COALESCE(failed_at, ${timestamp}) ELSE failed_at END,
      failure_reason = CASE WHEN ${normalizeText(failureReason, 300) || null}::text IS NOT NULL THEN ${normalizeText(failureReason, 300)} ELSE failure_reason END,
      version = version + 1,
      updated_at = NOW()
    WHERE ((
        ${normalizedCallSessionId && isBigIntId(normalizedCallSessionId) ? normalizedCallSessionId : null}::bigint IS NOT NULL
        AND id = ${normalizedCallSessionId && isBigIntId(normalizedCallSessionId) ? normalizedCallSessionId : null}::bigint
      )
      OR (
        ${normalizedExternalCallId || null}::text IS NOT NULL
        AND provider = ${normalizedProvider}
        AND external_call_id = ${normalizedExternalCallId}
      ))
      AND (status NOT IN ('ended','missed','failed') OR status=${normalizedStatus})
      AND NOT (status IN ('active','held','transferring') AND ${normalizedStatus} IN ('created','ringing','accepted','connecting'))
    RETURNING id
  `;

  return rows[0]?.id ? getCallSessionById(rows[0].id) : null;
}

export async function markMobileCallMediaEstablished({
  callSessionId,
  userId,
  deviceId = null,
  ringAttemptId = null,
  occurredAt = null,
} = {}) {
  const sessionId = String(callSessionId || "").trim();
  const actorUserId = String(userId || "").trim();
  const targetDeviceId = String(deviceId || "").trim();
  const attemptId = String(ringAttemptId || "").trim();
  if (!isBigIntId(sessionId) || !isBigIntId(actorUserId)) return null;

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const timestamp = toIsoDate(occurredAt || new Date());
  const attempts = await sql`
    UPDATE communication_call_ring_attempts
    SET status='answered', answered_at=COALESCE(answered_at,${timestamp}), updated_at=NOW()
    WHERE call_session_id=${sessionId}
      AND user_id=${actorUserId}
      AND (${attemptId || null}::bigint IS NULL OR id=${attemptId || null})
      AND (${targetDeviceId || null}::bigint IS NULL OR device_id=${targetDeviceId || null})
      AND surface='mobile'
      AND status IN ('accepted','answered')
    RETURNING *
  `;
  if (!attempts[0]) return null;

  const callSession = await updateCallSessionLifecycle({
    callSessionId: sessionId,
    status: "active",
    occurredAt: timestamp,
  });
  return { callSession, ringAttempt: mapRingAttempt(attempts[0]) };
}

export async function markAcceptedCallAttemptFailed({
  callSessionId,
  nextStatus = "ringing",
  failureReason = "",
  occurredAt = null,
} = {}) {
  const normalizedCallSessionId = String(callSessionId || "").trim();
  if (!normalizedCallSessionId || !isBigIntId(normalizedCallSessionId))
    return null;

  const normalizedNextStatus = normalizeCallSessionStatus(
    nextStatus,
    "ringing",
  );
  const normalizedFailureReason = normalizeText(failureReason, 300);
  const timestamp = toIsoDate(occurredAt || new Date());

  await ensureCommunicationsSchema();
  const sql = getSqlClient();

  const failedAttemptRows = await sql`
    UPDATE communication_call_ring_attempts
    SET
      status = 'failed',
      failed_at = COALESCE(failed_at, ${timestamp}),
      failure_reason = COALESCE(${normalizedFailureReason || null}, failure_reason),
      updated_at = NOW()
    WHERE call_session_id = ${normalizedCallSessionId}
      AND status IN ('accepted', 'answered')
    RETURNING *
  `;

  const sessionRows = await sql`
    UPDATE communication_call_sessions
    SET
      status = ${normalizedNextStatus},
      answered_by_user_id = CASE WHEN ${normalizedNextStatus} = 'ringing' THEN NULL ELSE answered_by_user_id END,
      answered_from_device_id = CASE WHEN ${normalizedNextStatus} = 'ringing' THEN NULL ELSE answered_from_device_id END,
      answered_from_surface = CASE WHEN ${normalizedNextStatus} = 'ringing' THEN NULL ELSE answered_from_surface END,
      accepted_at = CASE WHEN ${normalizedNextStatus} = 'ringing' THEN NULL ELSE accepted_at END,
      failed_at = CASE WHEN ${normalizedNextStatus} = 'failed' THEN COALESCE(failed_at, ${timestamp}) ELSE failed_at END,
      missed_at = CASE WHEN ${normalizedNextStatus} = 'missed' THEN COALESCE(missed_at, ${timestamp}) ELSE missed_at END,
      failure_reason = COALESCE(${normalizedFailureReason || null}, failure_reason),
      version = version + 1,
      updated_at = NOW()
    WHERE id = ${normalizedCallSessionId}
      AND status IN ('accepted', 'connecting')
    RETURNING id
  `;

  const callSession = sessionRows[0]?.id
    ? await getCallSessionById(sessionRows[0].id)
    : await getCallSessionById(normalizedCallSessionId);
  return {
    callSession,
    failedAttempts: failedAttemptRows.map(mapRingAttempt).filter(Boolean),
    ringAttempts: await listRingAttemptsForCall(normalizedCallSessionId),
  };
}

export async function acceptCallSessionRingAttempt({
  callSessionId,
  userId,
  deviceId = null,
  ringAttemptId = null,
  surface = "mobile",
} = {}) {
  const normalizedCallSessionId = String(callSessionId || "").trim();
  const normalizedUserId = String(userId || "").trim();
  const normalizedDeviceId = String(deviceId || "").trim();
  const normalizedRingAttemptId = String(ringAttemptId || "").trim();
  if (
    !normalizedCallSessionId ||
    !isBigIntId(normalizedCallSessionId) ||
    !normalizedUserId ||
    !isBigIntId(normalizedUserId)
  ) {
    const error = new Error("Call and user are required.");
    error.code = "CALL_CONTROL_INVALID_PAYLOAD";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const normalizedSurface = normalizeCallSurface(surface, "mobile");

  try {
    if (
      ["mobile", "web", "web_active", "browser_softphone"].includes(
        normalizedSurface,
      )
    ) {
      const audioRouteRows = await sql`
        SELECT *
        FROM communication_call_ring_attempts
        WHERE call_session_id = ${normalizedCallSessionId}
          AND user_id = ${normalizedUserId}
          AND (${normalizedRingAttemptId || null}::text IS NULL OR id = ${normalizedRingAttemptId || null})
          AND (${normalizedDeviceId || null}::text IS NULL OR device_id = ${normalizedDeviceId || null})
          AND surface = ${normalizedSurface}
          AND status IN ('pending', 'push_sent', 'ringing', 'displayed')
        ORDER BY id ASC
        LIMIT 1
      `;
      const audioRouteAttempt = mapRingAttempt(audioRouteRows[0]);
      if (
        audioRouteAttempt &&
        !ringAttemptHasAnswerableAudioRoute(audioRouteAttempt)
      ) {
        const error = new Error(
          `${normalizedSurface === "mobile" ? "Mobile" : "Web"} audio route is not configured for this device.`,
        );
        error.code =
          normalizedSurface === "mobile"
            ? "MOBILE_AUDIO_ROUTE_REQUIRED"
            : "WEB_AUDIO_ROUTE_REQUIRED";
        error.details = {
          ringAttemptId: audioRouteAttempt.id,
          deviceId: audioRouteAttempt.deviceId,
        };
        throw error;
      }
    }

    const acceptedRows = await sql`
      UPDATE communication_call_ring_attempts
      SET
        status = 'accepted',
        accepted_at = COALESCE(accepted_at, NOW()),
        updated_at = NOW()
      WHERE call_session_id = ${normalizedCallSessionId}
        AND user_id = ${normalizedUserId}
        AND (${normalizedRingAttemptId || null}::text IS NULL OR id = ${normalizedRingAttemptId || null})
        AND (${normalizedDeviceId || null}::text IS NULL OR device_id = ${normalizedDeviceId || null})
        AND status IN ('pending', 'push_sent', 'ringing', 'displayed')
      RETURNING *
    `;

    let acceptedAttempt = mapRingAttempt(acceptedRows[0]);
    if (!acceptedAttempt) {
      const currentAttempts = await listRingAttemptsForCall(
        normalizedCallSessionId,
      );
      const winning = currentAttempts.find((item) =>
        ["accepted", "answered"].includes(item.status),
      );
      if (
        winning &&
        String(winning.userId || "") === normalizedUserId &&
        (!normalizedDeviceId ||
          String(winning.deviceId || "") === normalizedDeviceId)
      ) {
        acceptedAttempt = winning;
      } else if (winning) {
        const error = new Error(
          "Call was already accepted by another user or device.",
        );
        error.code = "CALL_ALREADY_ACCEPTED";
        error.details = { winningAttempt: winning };
        throw error;
      } else {
        const error = new Error(
          "No eligible ring attempt exists for this user/device.",
        );
        error.code = "RING_ATTEMPT_NOT_ELIGIBLE";
        throw error;
      }
    }

    const sessionRows = await sql`
      UPDATE communication_call_sessions
      SET
        status = CASE WHEN status = 'active' THEN status ELSE 'connecting' END,
        answered_by_user_id = COALESCE(answered_by_user_id, ${normalizedUserId}),
        answered_from_device_id = COALESCE(answered_from_device_id, ${acceptedAttempt.deviceId || normalizedDeviceId || null}),
        answered_from_surface = COALESCE(answered_from_surface, ${normalizedSurface}),
        accepted_at = COALESCE(accepted_at, NOW()),
        version = version + 1,
        updated_at = NOW()
      WHERE id = ${normalizedCallSessionId}
        AND status IN ('created', 'ringing', 'accepted', 'connecting', 'active')
        AND (answered_by_user_id IS NULL OR answered_by_user_id = ${normalizedUserId})
      RETURNING *
    `;

    if (!sessionRows[0]) {
      const error = new Error("Call is not available to accept.");
      error.code = "CALL_NOT_ACCEPTABLE";
      throw error;
    }

    const session = await getCallSessionById(normalizedCallSessionId);
    await sql`
      UPDATE communication_call_ring_attempts
      SET
        status = 'cancelled',
        cancelled_at = COALESCE(cancelled_at, NOW()),
        updated_at = NOW()
      WHERE call_session_id = ${normalizedCallSessionId}
        AND id <> ${acceptedAttempt.id}
        AND status IN ('pending', 'push_sent', 'ringing', 'displayed')
    `;

    await createCallEventRecord({
      workspaceId: session.workspaceId,
      inboxId: session.inboxId,
      threadId: session.threadId,
      callSessionId: session.id,
      callVersion: session.version,
      eventType: "call.accepted",
      actorType: "user",
      actorUserId: normalizedUserId,
      surface,
      deviceId: acceptedAttempt.deviceId || normalizedDeviceId || null,
      payloadJson: { ringAttemptId: acceptedAttempt.id },
    });

    await createCallEventRecord({
      workspaceId: session.workspaceId,
      inboxId: session.inboxId,
      threadId: session.threadId,
      callSessionId: session.id,
      callVersion: session.version,
      eventType: "call.connecting",
      actorType: "system",
      surface: "system",
      payloadJson: { acceptedByUserId: normalizedUserId },
    });

    return {
      callSession: session,
      acceptedAttempt,
      ringAttempts: await listRingAttemptsForCall(normalizedCallSessionId),
    };
  } catch (error) {
    if (
      String(error?.code || "") === "23505" ||
      String(error?.message || "").includes(
        "communication_call_ring_attempts_winning_idx",
      )
    ) {
      const conflict = new Error(
        "Call was already accepted by another user or device.",
      );
      conflict.code = "CALL_ALREADY_ACCEPTED";
      throw conflict;
    }
    throw error;
  }
}

export async function declineCallSessionRingAttempt({
  callSessionId,
  userId,
  deviceId = null,
  ringAttemptId = null,
  surface = "mobile",
} = {}) {
  const normalizedCallSessionId = String(callSessionId || "").trim();
  const normalizedUserId = String(userId || "").trim();
  const normalizedDeviceId = String(deviceId || "").trim();
  const normalizedRingAttemptId = String(ringAttemptId || "").trim();
  if (
    !normalizedCallSessionId ||
    !isBigIntId(normalizedCallSessionId) ||
    !normalizedUserId ||
    !isBigIntId(normalizedUserId)
  ) {
    const error = new Error("Call and user are required.");
    error.code = "CALL_CONTROL_INVALID_PAYLOAD";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE communication_call_ring_attempts
    SET
      status = 'declined',
      declined_at = COALESCE(declined_at, NOW()),
      updated_at = NOW()
    WHERE call_session_id = ${normalizedCallSessionId}
      AND user_id = ${normalizedUserId}
      AND (${normalizedRingAttemptId || null}::text IS NULL OR id = ${normalizedRingAttemptId || null})
      AND (${normalizedDeviceId || null}::text IS NULL OR device_id = ${normalizedDeviceId || null})
      AND status IN ('pending', 'push_sent', 'ringing', 'displayed')
    RETURNING *
  `;

  const attempt = mapRingAttempt(rows[0]);
  if (!attempt) {
    const error = new Error(
      "No eligible ring attempt exists for this user/device.",
    );
    error.code = "RING_ATTEMPT_NOT_ELIGIBLE";
    throw error;
  }

  const session = await getCallSessionById(normalizedCallSessionId);
  await createCallEventRecord({
    workspaceId: session?.workspaceId || "usatii",
    inboxId: session?.inboxId || null,
    threadId: session?.threadId || null,
    callSessionId: normalizedCallSessionId,
    callVersion: session?.version || 1,
    eventType: "call.ring_attempt.declined",
    actorType: "user",
    actorUserId: normalizedUserId,
    surface,
    deviceId: attempt.deviceId || normalizedDeviceId || null,
    payloadJson: { ringAttemptId: attempt.id },
  });

  return {
    callSession: session,
    declinedAttempt: attempt,
    ringAttempts: await listRingAttemptsForCall(normalizedCallSessionId),
  };
}

export async function endCallSession({
  callSessionId,
  userId = null,
  deviceId = null,
  surface = "mobile",
  reason = "hangup",
} = {}) {
  const normalizedCallSessionId = String(callSessionId || "").trim();
  if (!normalizedCallSessionId || !isBigIntId(normalizedCallSessionId)) {
    const error = new Error("Call id is required.");
    error.code = "CALL_CONTROL_INVALID_PAYLOAD";
    throw error;
  }

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE communication_call_sessions
    SET
      status = 'ended',
      ended_at = COALESCE(ended_at, NOW()),
      failure_reason = COALESCE(${normalizeText(reason, 300) || null}, failure_reason),
      version = version + 1,
      updated_at = NOW()
    WHERE id = ${normalizedCallSessionId}
      AND status NOT IN ('ended', 'missed', 'failed')
    RETURNING *
  `;

  const session = rows[0]
    ? await getCallSessionById(normalizedCallSessionId)
    : await getCallSessionById(normalizedCallSessionId);
  if (!session) {
    const error = new Error("Call session not found.");
    error.code = "CALL_SESSION_NOT_FOUND";
    throw error;
  }

  await sql`
    UPDATE communication_call_ring_attempts
    SET
      status = CASE WHEN status IN ('accepted', 'answered') THEN status ELSE 'cancelled' END,
      cancelled_at = CASE WHEN status IN ('pending', 'push_sent', 'ringing', 'displayed') THEN COALESCE(cancelled_at, NOW()) ELSE cancelled_at END,
      updated_at = NOW()
    WHERE call_session_id = ${normalizedCallSessionId}
      AND status IN ('pending', 'push_sent', 'ringing', 'displayed', 'accepted', 'answered')
  `;

  await createCallEventRecord({
    workspaceId: session.workspaceId,
    inboxId: session.inboxId,
    threadId: session.threadId,
    callSessionId: session.id,
    callVersion: session.version,
    eventType: "call.ended",
    actorType: userId ? "user" : "system",
    actorUserId: userId,
    surface,
    deviceId,
    payloadJson: { reason },
  });

  return {
    callSession: session,
    ringAttempts: await listRingAttemptsForCall(normalizedCallSessionId),
  };
}

export async function findThreadByContactId(contactId, inboxId = null) {
  const normalizedContactId = String(contactId || "").trim();
  if (!normalizedContactId || !isBigIntId(normalizedContactId)) return null;

  const normalizedInboxId = String(inboxId || "").trim();

  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows =
    normalizedInboxId && isBigIntId(normalizedInboxId)
      ? await sql`
        SELECT
          t.id,
          t.inbox_id,
          t.contact_id,
          t.status,
          t.assigned_to_user_id,
          t.assigned_team_key,
          t.last_activity_at,
          t.last_inbound_at,
          t.last_outbound_at,
          t.last_preview,
          t.unread_count,
          t.is_unresponded,
          t.created_at,
          t.updated_at,
          c.name AS contact_name,
          c.company AS contact_company,
          c.role AS contact_role,
          c.phone AS contact_phone,
          c.phone_e164 AS contact_phone_e164,
          c.email AS contact_email,
          i.name AS inbox_name,
          i.emoji AS inbox_emoji,
          i.phone_number AS inbox_phone_number,
          i.phone_number_e164 AS inbox_phone_number_e164,
          i.provider AS inbox_provider
        FROM communication_threads t
        INNER JOIN communication_contacts c ON c.id = t.contact_id
        INNER JOIN communication_inboxes i ON i.id = t.inbox_id
        WHERE t.contact_id = ${normalizedContactId}
          AND t.inbox_id = ${normalizedInboxId}
        ORDER BY t.last_activity_at DESC, t.id DESC
        LIMIT 1
      `
      : await sql`
        SELECT
          t.id,
          t.inbox_id,
          t.contact_id,
          t.status,
          t.assigned_to_user_id,
          t.assigned_team_key,
          t.last_activity_at,
          t.last_inbound_at,
          t.last_outbound_at,
          t.last_preview,
          t.unread_count,
          t.is_unresponded,
          t.created_at,
          t.updated_at,
          c.name AS contact_name,
          c.company AS contact_company,
          c.role AS contact_role,
          c.phone AS contact_phone,
          c.phone_e164 AS contact_phone_e164,
          c.email AS contact_email,
          i.name AS inbox_name,
          i.emoji AS inbox_emoji,
          i.phone_number AS inbox_phone_number,
          i.phone_number_e164 AS inbox_phone_number_e164,
          i.provider AS inbox_provider
        FROM communication_threads t
        INNER JOIN communication_contacts c ON c.id = t.contact_id
        INNER JOIN communication_inboxes i ON i.id = t.inbox_id
        WHERE t.contact_id = ${normalizedContactId}
        ORDER BY t.last_activity_at DESC, t.id DESC
        LIMIT 1
      `;

  return mapThread(rows[0]);
}

export async function getContactThreadByContactId(
  contactId,
  inboxId = null,
  { createIfMissing = false } = {},
) {
  if (createIfMissing) {
    const normalizedContactId = String(contactId || "").trim();
    if (!normalizedContactId || !isBigIntId(normalizedContactId)) return null;
    return ensureThreadForContact({ contactId: normalizedContactId, inboxId });
  }

  return findThreadByContactId(contactId, inboxId);
}

export async function getCurrentStaffUser(userId) {
  const normalizedUserId = String(userId || "").trim();
  if (!normalizedUserId || !isBigIntId(normalizedUserId)) return null;
  return findStaffUserById(normalizedUserId);
}

export async function listVoicemailGreetings(inboxId) {
  if (!isBigIntId(inboxId)) return [];
  await ensureCommunicationsSchema();
  const rows = await getSqlClient()`SELECT * FROM communication_voicemail_greetings WHERE inbox_id=${String(inboxId)} ORDER BY is_active DESC, created_at DESC`;
  return rows.map((row) => ({ id: String(row.id), inboxId: String(row.inbox_id), name: row.name, objectKey: row.object_key, contentType: row.content_type, durationSeconds: Number(row.duration_seconds || 0), isActive: Boolean(row.is_active), createdAt: row.created_at }));
}

export async function createVoicemailGreeting({ inboxId, name, objectKey, contentType, durationSeconds = 0, actorUserId = null } = {}) {
  if (!isBigIntId(inboxId) || !normalizeText(objectKey, 2000)) throw new Error("A valid inbox and greeting object are required.");
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`INSERT INTO communication_voicemail_greetings (inbox_id,name,object_key,content_type,duration_seconds,created_by_user_id) VALUES (${String(inboxId)},${normalizeText(name,140)||"Voicemail greeting"},${normalizeText(objectKey,2000)},${normalizeText(contentType,120)||"audio/mpeg"},${clampNumber(durationSeconds,{min:0,max:3600,fallback:0})},${isBigIntId(actorUserId)?String(actorUserId):null}) RETURNING *`;
  return (await listVoicemailGreetings(inboxId)).find((item) => item.id === String(rows[0]?.id)) || null;
}

export async function activateVoicemailGreeting({ inboxId, greetingId } = {}) {
  if (!isBigIntId(inboxId) || !isBigIntId(greetingId)) return null;
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  await sql`UPDATE communication_voicemail_greetings SET is_active=FALSE,updated_at=NOW() WHERE inbox_id=${String(inboxId)}`;
  await sql`UPDATE communication_voicemail_greetings SET is_active=TRUE,updated_at=NOW() WHERE id=${String(greetingId)} AND inbox_id=${String(inboxId)}`;
  return (await listVoicemailGreetings(inboxId)).find((item) => item.id === String(greetingId)) || null;
}

export async function deleteVoicemailGreetingRecord({ inboxId, greetingId } = {}) {
  if (!isBigIntId(inboxId) || !isBigIntId(greetingId)) return null;
  await ensureCommunicationsSchema();
  const rows = await getSqlClient()`DELETE FROM communication_voicemail_greetings WHERE id=${String(greetingId)} AND inbox_id=${String(inboxId)} RETURNING *`;
  return rows[0] ? { id: String(rows[0].id), objectKey: rows[0].object_key } : null;
}

export async function createCommunicationNotifications({ userIds = [], type, title, body = "", threadId = null, callId = null } = {}) {
  const ids = Array.from(new Set(userIds.map(String).filter(isBigIntId)));
  if (!ids.length) return [];
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const created = [];
  for (const userId of ids) {
    const preference=await getCommunicationAvailabilityPreference(userId);
    if(!preference.notificationsEnabled)continue;
    const rows = await sql`INSERT INTO communication_notifications (user_id,type,title,body,thread_id,call_id) VALUES (${userId},${normalizeText(type,80)||"communications"},${normalizeText(title,180)||"Calls update"},${normalizeText(body,500)||null},${isBigIntId(threadId)?String(threadId):null},${isBigIntId(callId)?String(callId):null}) RETURNING id,user_id,type,title,body,thread_id,call_id,read_at,created_at`;
    if (rows[0]) {
      const notification = { ...rows[0], id: String(rows[0].id), userId: String(rows[0].user_id), threadId: rows[0].thread_id ? String(rows[0].thread_id) : null, callId: rows[0].call_id ? String(rows[0].call_id) : null };
      created.push(notification);
      await fanoutMobileNotificationToUser({
        userId,
        notification: {
          id: `communication-notification-${notification.id}`,
          eventType: `communication_${normalizeText(type, 80) || "update"}`,
          summary: [notification.title, notification.body].filter(Boolean).join(": "),
          createdAt: notification.created_at,
          fieldDiff: { threadId: notification.threadId, callId: notification.callId },
        },
      }).catch(() => {});
    }
  }
  return created;
}

export async function listCallComments(callId) {
  if (!isBigIntId(callId)) return [];
  await ensureCommunicationsSchema();
  const rows = await getSqlClient()`SELECT c.*,u.name AS author_name,u.email AS author_email FROM communication_call_comments c LEFT JOIN usatii_staff_directory u ON u.id=c.author_user_id WHERE c.call_id=${String(callId)} ORDER BY c.created_at ASC`;
  return rows.map((row) => ({ id: String(row.id), callId: String(row.call_id), threadId: String(row.thread_id), body: row.body, authorUserId: row.author_user_id ? String(row.author_user_id) : null, authorName: row.author_name || row.author_email || "Team member", mentionedUserIds: parseJsonSafely(row.mentioned_user_ids_json, []).map(String), createdAt: row.created_at }));
}

export async function createCallComment({ callId, threadId, body, authorUserId = null, mentionedUserIds = [] } = {}) {
  if (!isBigIntId(callId) || !isBigIntId(threadId) || !normalizeText(body, 4000)) throw new Error("Call, thread, and comment are required.");
  await ensureCommunicationsSchema();
  const mentions = Array.from(new Set(mentionedUserIds.map(String).filter(isBigIntId))).slice(0, 30);
  await getSqlClient()`INSERT INTO communication_call_comments (call_id,thread_id,body,author_user_id,mentioned_user_ids_json) VALUES (${String(callId)},${String(threadId)},${normalizeText(body,4000)},${isBigIntId(authorUserId)?String(authorUserId):null},${JSON.stringify(mentions)}::jsonb)`;
  if (mentions.length) await createCommunicationNotifications({ userIds: mentions, type: "call_mention", title: "Mentioned on a call", body: normalizeText(body, 180), threadId, callId });
  return (await listCallComments(callId)).at(-1) || null;
}

export async function listFollowUpTasks({ threadId = null, callId = null } = {}) {
  if (!isBigIntId(threadId) && !isBigIntId(callId)) return [];
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = isBigIntId(callId)
    ? await sql`SELECT t.*,u.name AS owner_name,u.email AS owner_email FROM communication_follow_up_tasks t LEFT JOIN usatii_staff_directory u ON u.id=t.owner_user_id WHERE t.call_id=${String(callId)} ORDER BY t.status ASC,t.due_at ASC NULLS LAST,t.created_at ASC`
    : await sql`SELECT t.*,u.name AS owner_name,u.email AS owner_email FROM communication_follow_up_tasks t LEFT JOIN usatii_staff_directory u ON u.id=t.owner_user_id WHERE t.thread_id=${String(threadId)} ORDER BY t.status ASC,t.due_at ASC NULLS LAST,t.created_at ASC`;
  return rows.map((row) => ({ id: String(row.id), threadId: String(row.thread_id), callId: row.call_id ? String(row.call_id) : null, title: row.title, status: row.status, ownerUserId: row.owner_user_id ? String(row.owner_user_id) : null, ownerName: row.owner_name || row.owner_email || "Unassigned", dueAt: row.due_at, completedAt: row.completed_at, createdAt: row.created_at }));
}

export async function createFollowUpTask({ threadId, callId = null, title, ownerUserId = null, dueAt = null, actorUserId = null } = {}) {
  if (!isBigIntId(threadId) || !normalizeText(title, 240)) throw new Error("Thread and task title are required.");
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const rows = await sql`INSERT INTO communication_follow_up_tasks (thread_id,call_id,title,owner_user_id,due_at,created_by_user_id) VALUES (${String(threadId)},${isBigIntId(callId)?String(callId):null},${normalizeText(title,240)},${isBigIntId(ownerUserId)?String(ownerUserId):null},${toIsoOrNull(dueAt)},${isBigIntId(actorUserId)?String(actorUserId):null}) RETURNING id`;
  if (isBigIntId(ownerUserId)) await createCommunicationNotifications({ userIds: [ownerUserId], type: "follow_up_assigned", title: "Follow-up assigned", body: normalizeText(title, 180), threadId, callId });
  return (await listFollowUpTasks({ callId: isBigIntId(callId) ? callId : null, threadId })).find((item) => item.id === String(rows[0]?.id)) || null;
}

export async function updateFollowUpTask({ taskId, status, ownerUserId, dueAt, actorUserId = null } = {}) {
  if (!isBigIntId(taskId)) return null;
  await ensureCommunicationsSchema();
  const sql = getSqlClient();
  const current = (await sql`SELECT * FROM communication_follow_up_tasks WHERE id=${String(taskId)} LIMIT 1`)[0];
  if (!current) return null;
  const nextStatus = ["open", "completed", "cancelled"].includes(status) ? status : current.status;
  await sql`UPDATE communication_follow_up_tasks SET status=${nextStatus},owner_user_id=${ownerUserId===null?null:(isBigIntId(ownerUserId)?String(ownerUserId):current.owner_user_id)},due_at=${dueAt===null?null:(toIsoOrNull(dueAt)||current.due_at)},completed_at=${nextStatus==="completed"?new Date().toISOString():null},completed_by_user_id=${nextStatus==="completed"&&isBigIntId(actorUserId)?String(actorUserId):null},updated_at=NOW() WHERE id=${String(taskId)}`;
  return (await listFollowUpTasks({ callId: current.call_id, threadId: current.thread_id })).find((item) => item.id === String(taskId)) || null;
}

export async function updateThreadAssignment({ threadId, assignedToUserId, assignedTeamKey } = {}) {
  if (!isBigIntId(threadId)) return null;
  await ensureCommunicationsSchema();
  const current = await getThreadById(threadId);
  if (!current) return null;
  const nextUserId = assignedToUserId === undefined ? current.assignedToUserId : (isBigIntId(assignedToUserId) ? String(assignedToUserId) : null);
  const nextTeamKey = assignedTeamKey === undefined ? current.assignedTeamKey : normalizeText(assignedTeamKey, 80);
  const rows = await getSqlClient()`UPDATE communication_threads SET assigned_to_user_id=${nextUserId},assigned_team_key=${nextTeamKey||null},updated_at=NOW() WHERE id=${String(threadId)} RETURNING *`;
  if (assignedToUserId !== undefined && isBigIntId(nextUserId)) await createCommunicationNotifications({ userIds: [nextUserId], type: "conversation_assigned", title: "Conversation assigned", threadId });
  return mapThread(rows[0]);
}

export async function markCallRecordingDeleted(callId) {
  if (!isBigIntId(callId)) return null;
  await ensureCommunicationsSchema();
  const rows = await getSqlClient()`UPDATE communication_calls SET recording_url=NULL,recording_status='deleted',recording_deleted_at=NOW(),updated_at=NOW() WHERE id=${String(callId)} RETURNING *`;
  return mapCall(rows[0]);
}

export async function listExpiredCallRecordings({ limit = 100 } = {}) {
  await ensureCommunicationsSchema();
  const rows = await getSqlClient()`SELECT id,recording_url FROM communication_calls WHERE recording_url IS NOT NULL AND recording_deleted_at IS NULL AND recording_expires_at IS NOT NULL AND recording_expires_at<=NOW() ORDER BY recording_expires_at ASC LIMIT ${clampNumber(limit,{min:1,max:500,fallback:100})}`;
  return rows.map((row) => ({ id: String(row.id), recordingUrl: row.recording_url }));
}

export async function getLatestProviderBalance(provider = "voipms") {
  await ensureCommunicationsSchema();
  const row = (await getSqlClient()`SELECT * FROM communication_provider_balance_snapshots WHERE provider=${normalizeText(provider,80)} ORDER BY captured_at DESC LIMIT 1`)[0];
  return row ? { id: String(row.id), provider: row.provider, balance: Number(row.balance || 0), currency: row.currency || "USD", spendToday: Number(row.spend_today || 0), spendPeriod: Number(row.spend_period || 0), periodStart: row.period_start, usage: parseJsonSafely(row.usage_json, {}), lowBalanceNotifiedAt: row.low_balance_notified_at, capturedAt: row.captured_at } : null;
}

export async function saveProviderBalanceSnapshot({ provider = "voipms", balance, currency = "USD", spendToday = 0, spendPeriod = 0, periodStart = null, usage = {}, lowBalanceNotifiedAt = null } = {}) {
  await ensureCommunicationsSchema();
  const rows = await getSqlClient()`INSERT INTO communication_provider_balance_snapshots (provider,balance,currency,spend_today,spend_period,period_start,usage_json,low_balance_notified_at) VALUES (${normalizeText(provider,80)},${Number.isFinite(Number(balance))?Number(balance):null},${normalizeText(currency,12)||"USD"},${Number(spendToday)||0},${Number(spendPeriod)||0},${toIsoOrNull(periodStart)},${JSON.stringify(usage&&typeof usage==='object'?usage:{})}::jsonb,${toIsoOrNull(lowBalanceNotifiedAt)}) RETURNING id`;
  return rows[0] ? getLatestProviderBalance(provider) : null;
}

export async function listCommunicationReportSchedules() {
  await ensureCommunicationsSchema();
  const rows = await getSqlClient()`SELECT * FROM communication_report_schedules ORDER BY is_active DESC,name ASC`;
  return rows.map((row) => ({ id: String(row.id), name: row.name, cadence: row.cadence, recipients: parseJsonSafely(row.recipients_json, []), filters: parseJsonSafely(row.filters_json, {}), nextRunAt: row.next_run_at, lastSentAt: row.last_sent_at, isActive: Boolean(row.is_active) }));
}

export async function createCommunicationReportSchedule({ name, cadence = "weekly", recipients = [], filters = {}, actorUserId = null } = {}) {
  if (!normalizeText(name,140) || !recipients.length) throw new Error("A report name and recipient are required.");
  await ensureCommunicationsSchema();
  const nextRun = new Date(Date.now() + (cadence === "daily" ? 86_400_000 : cadence === "monthly" ? 30 * 86_400_000 : 7 * 86_400_000));
  await getSqlClient()`INSERT INTO communication_report_schedules (name,cadence,recipients_json,filters_json,next_run_at,created_by_user_id) VALUES (${normalizeText(name,140)},${["daily","weekly","monthly"].includes(cadence)?cadence:"weekly"},${JSON.stringify(recipients.map((item)=>normalizeText(item,240)).filter(Boolean).slice(0,20))}::jsonb,${JSON.stringify(filters&&typeof filters==='object'?filters:{})}::jsonb,${nextRun.toISOString()},${isBigIntId(actorUserId)?String(actorUserId):null})`;
  return listCommunicationReportSchedules();
}

export async function deleteCommunicationReportSchedule(id) {
  if (!isBigIntId(id)) return false;
  await ensureCommunicationsSchema();
  return Boolean((await getSqlClient()`DELETE FROM communication_report_schedules WHERE id=${String(id)} RETURNING id`)[0]);
}

export async function listCallTagDefinitions({ activeOnly = false } = {}) {
  await ensureCommunicationsSchema();
  const rows = await getSqlClient()`SELECT * FROM communication_call_tag_definitions WHERE (${Boolean(activeOnly)}=FALSE OR is_active=TRUE) ORDER BY name ASC`;
  return rows.map((row) => ({ id: String(row.id), name: row.name, color: row.color, description: row.description || "", detectionPrompt: row.detection_prompt || "", isActive: Boolean(row.is_active) }));
}

export async function createCallTagDefinition({ name, color = "slate", description = "", detectionPrompt = "", actorUserId = null } = {}) {
  if (!normalizeText(name,80)) throw new Error("Tag name is required.");
  await ensureCommunicationsSchema();
  await getSqlClient()`INSERT INTO communication_call_tag_definitions (name,color,description,detection_prompt,created_by_user_id) VALUES (${normalizeText(name,80)},${normalizeText(color,30)||"slate"},${normalizeText(description,300)||null},${normalizeText(detectionPrompt,500)||null},${isBigIntId(actorUserId)?String(actorUserId):null}) ON CONFLICT ((lower(name))) DO UPDATE SET color=EXCLUDED.color,description=EXCLUDED.description,detection_prompt=EXCLUDED.detection_prompt,is_active=TRUE,updated_at=NOW()`;
  return listCallTagDefinitions();
}

export async function updateCallTagDefinition({ id, isActive, name, description, detectionPrompt } = {}) {
  if (!isBigIntId(id)) return null;
  await ensureCommunicationsSchema();
  const current=(await getSqlClient()`SELECT * FROM communication_call_tag_definitions WHERE id=${String(id)} LIMIT 1`)[0];
  if(!current)return null;
  await getSqlClient()`UPDATE communication_call_tag_definitions SET name=${normalizeText(name??current.name,80)||current.name},description=${normalizeText(description??current.description,300)||null},detection_prompt=${normalizeText(detectionPrompt??current.detection_prompt,500)||null},is_active=${typeof isActive==='boolean'?isActive:Boolean(current.is_active)},updated_at=NOW() WHERE id=${String(id)}`;
  return (await listCallTagDefinitions()).find((item)=>item.id===String(id))||null;
}

export async function listDueCommunicationReportSchedules({ limit = 20 } = {}) {
  await ensureCommunicationsSchema();
  const rows=await getSqlClient()`SELECT * FROM communication_report_schedules WHERE is_active=TRUE AND next_run_at<=NOW() ORDER BY next_run_at ASC LIMIT ${clampNumber(limit,{min:1,max:100,fallback:20})}`;
  return rows.map((row)=>({id:String(row.id),name:row.name,cadence:row.cadence,recipients:parseJsonSafely(row.recipients_json,[]),filters:parseJsonSafely(row.filters_json,{})}));
}

export async function markCommunicationReportSent({ id, cadence = "weekly" } = {}) {
  if(!isBigIntId(id))return false;
  const days=cadence==="daily"?1:cadence==="monthly"?30:7;
  await ensureCommunicationsSchema();
  await getSqlClient()`UPDATE communication_report_schedules SET last_sent_at=NOW(),next_run_at=NOW()+(${days}||' days')::interval,updated_at=NOW() WHERE id=${String(id)}`;
  return true;
}
