import "server-only";

import { neon } from "@/lib/database";
import { measureMobileTiming, timedSqlClient } from "@/lib/mobile/timing";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";
import { encryptBrowserSecret, decryptBrowserSecret } from "@/lib/ai/browser/secrets";
import { isBrowserSessionTerminal, redactBrowserValue } from "@/lib/ai/browser/policy";

import { ensureRealtimeSchema, withRealtimeSql } from "@/lib/realtime/server";
import { playgroundContext } from "@/lib/playground/context";
import { ensureBrowserLiveTriggers } from "./live-schema";

const SCHEMA_VERSION = 2;
let client;
let productionClient;
const schemaByWorkspace = new Map();

function sql() {
  if (!client) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
    const raw = neon(url);
    client = timedSqlClient(raw);
    productionClient = timedSqlClient(withRealtimeSql(raw));
  }
  return playgroundContext()?.mode === "playground" ? client : productionClient;
}

function clean(value, max = 1000) { return String(value ?? "").trim().slice(0, max); }
function json(value, fallback = {}) { if (value == null) return fallback; if (typeof value === "object") return value; try { return JSON.parse(value); } catch { return fallback; } }
function camelRow(row) {
  if (!row) return null;
  const mapped = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/_([a-z])/g, (_match, letter) => letter.toUpperCase()), value]));
  for (const key of ["metadata", "inputSummary", "outputSummary", "requestedFields", "pages"]) if (key in mapped) mapped[key] = json(mapped[key], key === "pages" || key === "requestedFields" ? [] : {});
  for (const key of ["id", "agentRunId", "conversationId", "bidCaseId", "customerId", "actorUserId", "sessionId", "bidSourceId", "bidSourceVersionId", "customerEntryId", "fulfilledByUserId", "approvalId"]) if (mapped[key] != null) mapped[key] = String(mapped[key]);
  return mapped;
}

export async function ensureBrowserSchema() {
  const playground = playgroundContext()?.mode === "playground";
  const workspace = playground ? "playground" : "company";
  if (schemaByWorkspace.has(workspace)) return schemaByWorkspace.get(workspace);
  const readyPromise = (async () => {
    const q = sql();
    if (await isRuntimeSchemaCurrent(q, "ai_browser_sessions", SCHEMA_VERSION)) return;
    await q`CREATE TABLE IF NOT EXISTS ai_browser_sessions (
      id BIGSERIAL PRIMARY KEY, agent_run_id BIGINT NULL REFERENCES bid_agent_runs(id) ON DELETE SET NULL,
      conversation_id BIGINT NULL, bid_case_id BIGINT NULL REFERENCES bid_cases(id) ON DELETE CASCADE,
      customer_id BIGINT NULL REFERENCES customers(id) ON DELETE SET NULL, actor_user_id BIGINT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'browserbase', provider_session_id TEXT NOT NULL DEFAULT '', provider_context_id TEXT NOT NULL DEFAULT '',
      task TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'QUEUED', control_owner TEXT NOT NULL DEFAULT 'AGENT',
      start_url TEXT NOT NULL, current_url TEXT NOT NULL DEFAULT '', live_view_url TEXT NOT NULL DEFAULT '', live_view_status TEXT NOT NULL DEFAULT 'PENDING',
      started_at TIMESTAMPTZ NULL, last_heartbeat_at TIMESTAMPTZ NULL, expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '2 hours', ended_at TIMESTAMPTZ NULL,
      error_code TEXT NOT NULL DEFAULT '', error_message TEXT NOT NULL DEFAULT '', cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await q`CREATE INDEX IF NOT EXISTS ai_browser_sessions_queue_idx ON ai_browser_sessions(status,created_at)`;
    await q`CREATE INDEX IF NOT EXISTS ai_browser_sessions_bid_idx ON ai_browser_sessions(bid_case_id,created_at DESC)`;
    await q`CREATE TABLE IF NOT EXISTS ai_browser_events (
      id BIGSERIAL PRIMARY KEY, session_id BIGINT NOT NULL REFERENCES ai_browser_sessions(id) ON DELETE CASCADE,
      sequence INTEGER NOT NULL, event_type TEXT NOT NULL, risk_class TEXT NOT NULL DEFAULT 'READ', status TEXT NOT NULL DEFAULT 'COMPLETED',
      page_url TEXT NOT NULL DEFAULT '', page_title TEXT NOT NULL DEFAULT '', input_summary JSONB NOT NULL DEFAULT '{}'::jsonb, output_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
      screenshot_storage_key TEXT NOT NULL DEFAULT '', provider_event_id TEXT NOT NULL DEFAULT '', duration_ms INTEGER NOT NULL DEFAULT 0,
      error_code TEXT NOT NULL DEFAULT '', error_message TEXT NOT NULL DEFAULT '', metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(session_id,sequence)
    )`;
    await q`CREATE TABLE IF NOT EXISTS ai_browser_artifacts (
      id BIGSERIAL PRIMARY KEY, session_id BIGINT NOT NULL REFERENCES ai_browser_sessions(id) ON DELETE CASCADE,
      agent_run_id BIGINT NULL, bid_case_id BIGINT NULL REFERENCES bid_cases(id) ON DELETE CASCADE, customer_id BIGINT NULL REFERENCES customers(id) ON DELETE SET NULL,
      bid_source_id BIGINT NULL REFERENCES bid_sources(id) ON DELETE SET NULL, bid_source_version_id BIGINT NULL REFERENCES bid_source_versions(id) ON DELETE SET NULL,
      customer_entry_id BIGINT NULL REFERENCES customer_entries(id) ON DELETE SET NULL, original_url TEXT NOT NULL DEFAULT '', referrer_url TEXT NOT NULL DEFAULT '',
      original_filename TEXT NOT NULL, storage_key TEXT NOT NULL DEFAULT '', mime_type TEXT NOT NULL DEFAULT '', size_bytes BIGINT NOT NULL DEFAULT 0,
      sha256 TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'DETECTED', metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(session_id,sha256)
    )`;
    await q`CREATE TABLE IF NOT EXISTS ai_browser_auth_requests (
      id BIGSERIAL PRIMARY KEY, session_id BIGINT NOT NULL REFERENCES ai_browser_sessions(id) ON DELETE CASCADE, portal_domain TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN', auth_mode TEXT NOT NULL DEFAULT 'EMPLOYEE_TAKEOVER', secret_reference TEXT NOT NULL DEFAULT '',
      requested_fields JSONB NOT NULL DEFAULT '[]'::jsonb, expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '15 minutes',
      fulfilled_by_user_id BIGINT NULL, fulfilled_at TIMESTAMPTZ NULL, metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await q`CREATE TABLE IF NOT EXISTS ai_browser_auth_secrets (
      secret_reference TEXT PRIMARY KEY, session_id BIGINT NOT NULL REFERENCES ai_browser_sessions(id) ON DELETE CASCADE,
      encrypted_payload TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, consumed_at TIMESTAMPTZ NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await q`CREATE TABLE IF NOT EXISTS ai_browser_approvals (
      id BIGSERIAL PRIMARY KEY, session_id BIGINT NOT NULL REFERENCES ai_browser_sessions(id) ON DELETE CASCADE,
      action_type TEXT NOT NULL, risk_class TEXT NOT NULL, summary TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'OPEN',
      request_payload JSONB NOT NULL DEFAULT '{}'::jsonb, response_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), decided_at TIMESTAMPTZ NULL, decided_by_user_id BIGINT NULL
    )`;
    await q`CREATE TABLE IF NOT EXISTS ai_browser_contexts (
      id BIGSERIAL PRIMARY KEY, owner_user_id BIGINT NOT NULL, sharing_scope TEXT NOT NULL DEFAULT 'EMPLOYEE', portal_domain TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'browserbase', provider_context_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), last_used_at TIMESTAMPTZ NULL, expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '30 days',
      revoked_at TIMESTAMPTZ NULL, metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    )`;
    if (!playground) {
      await ensureRealtimeSchema();
      await ensureBrowserLiveTriggers(q);
    }
    await markRuntimeSchemaCurrent(q, "ai_browser_sessions", SCHEMA_VERSION);
  })().catch((error) => { schemaByWorkspace.delete(workspace); throw error; });
  schemaByWorkspace.set(workspace, readyPromise);
  return readyPromise;
}

export async function createBrowserSession({ agentRunId = null, bidCaseId = null, customerId = null, conversationId = null, actorUserId, startUrl, task, provider = "browserbase", metadata = {} }) {
  await ensureBrowserSchema();
  const rows = await sql()`INSERT INTO ai_browser_sessions(agent_run_id,bid_case_id,customer_id,conversation_id,actor_user_id,provider,start_url,current_url,task,metadata)
    VALUES(${agentRunId},${bidCaseId},${customerId},${conversationId},${actorUserId},${clean(provider,40)},${clean(startUrl,4000)},${clean(startUrl,4000)},${clean(task,12000)},${JSON.stringify(redactBrowserValue(metadata))}::jsonb) RETURNING *`;
  await appendBrowserEvent(rows[0].id, { eventType: "browser.session.queued", outputSummary: { task: clean(task, 500), startUrl } });
  return camelRow(rows[0]);
}

export async function getBrowserSession(id) { await ensureBrowserSchema(); const rows = await sql()`SELECT * FROM ai_browser_sessions WHERE id=${id} LIMIT 1`; return camelRow(rows[0]); }
export async function listBrowserSessions({ bidCaseId, actorUserId = null, limit = 50 } = {}) {
  await ensureBrowserSchema();
  const rows = await sql()`SELECT * FROM ai_browser_sessions WHERE bid_case_id=${bidCaseId} AND (${actorUserId}::bigint IS NULL OR actor_user_id=${actorUserId}) ORDER BY created_at DESC LIMIT ${Math.min(100, Math.max(1, Number(limit) || 50))}`;
  return rows.map(camelRow);
}

export async function getBrowserSessionDetail(id, { afterSequence = 0 } = {}) {
  await ensureBrowserSchema();
  const [[sessionRow], events, artifacts, authRequests, approvals] = await measureMobileTiming("db", () =>
    sql().transaction((q) => [
      q`SELECT * FROM ai_browser_sessions WHERE id=${id} LIMIT 1`,
      q`SELECT * FROM ai_browser_events WHERE session_id=${id} AND sequence > ${afterSequence} ORDER BY sequence`,
      q`SELECT * FROM ai_browser_artifacts WHERE session_id=${id} ORDER BY created_at`,
      q`SELECT id,session_id,portal_domain,status,auth_mode,requested_fields,expires_at,fulfilled_by_user_id,fulfilled_at,metadata,created_at,updated_at FROM ai_browser_auth_requests WHERE session_id=${id} ORDER BY created_at DESC`,
      q`SELECT * FROM ai_browser_approvals WHERE session_id=${id} ORDER BY requested_at DESC`,
    ], { readOnly: true, isolationLevel: "RepeatableRead" }),
  );
  const session = camelRow(sessionRow);
  if (!session) return null;
  return { session, events: events.map(camelRow), artifacts: artifacts.map(camelRow), authRequests: authRequests.map(camelRow), approvals: approvals.map(camelRow) };
}

export async function listRecentBrowserActions(sessionId, limit = 8) {
  await ensureBrowserSchema();
  const rows = await sql()`SELECT status,input_summary,error_code,error_message FROM ai_browser_events
    WHERE session_id=${sessionId} AND event_type IN ('browser.agent.action.completed','browser.agent.action.failed')
    ORDER BY sequence DESC LIMIT ${Math.max(1,Math.min(20,Number(limit)||8))}`;
  return rows.reverse().map((row) => ({...json(row.input_summary,{}),status:row.status,error:row.error_code||row.error_message||undefined}));
}

export async function claimNextBrowserSession() {
  await ensureBrowserSchema();
  await sql()`UPDATE ai_browser_sessions SET status='EXPIRED',ended_at=NOW(),error_code='BROWSER_SESSION_EXPIRED',error_message='Browser session expired before completion.',updated_at=NOW() WHERE status NOT IN ('COMPLETED','FAILED','CANCELLED','EXPIRED') AND expires_at<=NOW() RETURNING id`;
  await sql()`UPDATE bid_agent_runs r SET status='FAILED',completed_at=NOW(),error='Browser session expired before completion.',updated_at=NOW() FROM ai_browser_sessions s WHERE s.agent_run_id=r.id AND s.status='EXPIRED' AND r.status NOT IN ('COMPLETED','FAILED')`;
  await sql()`UPDATE ai_browser_sessions SET status='QUEUED',error_code='BROWSER_WORKER_INTERRUPTED',error_message='The browser worker stopped heartbeating and the session was released for recovery.',updated_at=NOW() WHERE status IN ('STARTING','RUNNING') AND COALESCE(last_heartbeat_at,updated_at)<NOW()-INTERVAL '5 minutes' RETURNING id`;
  const rows = await sql()`WITH candidate AS (SELECT id FROM ai_browser_sessions WHERE status='QUEUED' AND cancel_requested=FALSE ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
    UPDATE ai_browser_sessions s SET status='STARTING',started_at=COALESCE(started_at,NOW()),last_heartbeat_at=NOW(),updated_at=NOW() FROM candidate WHERE s.id=candidate.id RETURNING s.*`;
  return camelRow(rows[0]);
}

export async function updateBrowserSession(id, patch = {}) {
  await ensureBrowserSchema(); const current = await getBrowserSession(id); if (!current) return null;
  const status = patch.status === undefined ? current.status : clean(patch.status, 60).toUpperCase();
  const controlOwner = patch.controlOwner === undefined ? current.controlOwner : clean(patch.controlOwner, 20).toUpperCase();
  const terminal = isBrowserSessionTerminal(status);
  const rows = await sql()`UPDATE ai_browser_sessions SET status=CASE WHEN control_owner='PAUSED' AND ${status} IN ('STARTING','RUNNING','QUEUED') THEN status ELSE ${status} END,control_owner=CASE WHEN ${patch.controlOwner===undefined} THEN control_owner ELSE ${controlOwner} END,provider_session_id=${patch.providerSessionId===undefined?current.providerSessionId:clean(patch.providerSessionId,500)},provider_context_id=${patch.providerContextId===undefined?current.providerContextId:clean(patch.providerContextId,500)},current_url=${patch.currentUrl===undefined?current.currentUrl:clean(patch.currentUrl,4000)},live_view_url=${patch.liveViewUrl===undefined?current.liveViewUrl:clean(patch.liveViewUrl,8000)},live_view_status=${patch.liveViewStatus===undefined?current.liveViewStatus:clean(patch.liveViewStatus,40)},last_heartbeat_at=NOW(),expires_at=GREATEST(expires_at,NOW()+INTERVAL '2 hours'),ended_at=CASE WHEN ${terminal} THEN COALESCE(ended_at,NOW()) ELSE ended_at END,error_code=${patch.errorCode===undefined?current.errorCode:clean(patch.errorCode,120)},error_message=${patch.errorMessage===undefined?current.errorMessage:clean(patch.errorMessage,4000)},metadata=metadata||${JSON.stringify(redactBrowserValue(patch.metadata || {}))}::jsonb,updated_at=NOW() WHERE id=${id} AND status NOT IN ('COMPLETED','FAILED','CANCELLED','EXPIRED') RETURNING *`;
  if(rows[0]&&current.agentRunId){const runStatus=status==="COMPLETED"?"COMPLETED":status==="FAILED"?"FAILED":status==="CANCELLED"?"FAILED":status.startsWith("WAITING")?"WAITING_FOR_REVIEWER":"RUNNING";await sql()`UPDATE bid_agent_runs SET status=${runStatus},heartbeat_at=NOW(),completed_at=CASE WHEN ${terminal} THEN NOW() ELSE completed_at END,error=${patch.errorMessage===undefined?current.errorMessage:clean(patch.errorMessage,4000)},metadata=metadata||${JSON.stringify({browserSessionId:String(id),browserStatus:status,...redactBrowserValue(patch.metadata||{})})}::jsonb,updated_at=NOW() WHERE id=${current.agentRunId}`;await sql()`UPDATE bid_cases SET agent_status=${terminal?'IDLE':status.startsWith('WAITING')?'WAITING_FOR_REVIEWER':'RUNNING'},updated_at=NOW() WHERE id=${current.bidCaseId}`;}
  return camelRow(rows[0]);
}

export async function appendBrowserEvent(sessionId, { eventType, riskClass = "READ", status = "COMPLETED", pageUrl = "", pageTitle = "", inputSummary = {}, outputSummary = {}, durationMs = 0, errorCode = "", errorMessage = "", metadata = {} } = {}) {
  await ensureBrowserSchema();
  const rows = await sql()`INSERT INTO ai_browser_events(session_id,sequence,event_type,risk_class,status,page_url,page_title,input_summary,output_summary,duration_ms,error_code,error_message,metadata)
    SELECT ${sessionId},COALESCE(MAX(sequence),0)+1,${clean(eventType,160)},${clean(riskClass,40)},${clean(status,40)},${clean(pageUrl,4000)},${clean(pageTitle,1000)},${JSON.stringify(redactBrowserValue(inputSummary))}::jsonb,${JSON.stringify(redactBrowserValue(outputSummary))}::jsonb,${Math.max(0,Number(durationMs)||0)},${clean(errorCode,120)},${clean(errorMessage,4000)},${JSON.stringify(redactBrowserValue(metadata))}::jsonb FROM ai_browser_events WHERE session_id=${sessionId} RETURNING *`;
  return camelRow(rows[0]);
}

export async function requestBrowserCancellation(id, actorUserId) { await ensureBrowserSchema(); const rows = await sql()`UPDATE ai_browser_sessions SET cancel_requested=TRUE,status=CASE WHEN status IN ('QUEUED','PAUSED','WAITING_FOR_AUTH','WAITING_FOR_USER_CONTROL','WAITING_FOR_APPROVAL') THEN 'CANCELLED' ELSE status END,ended_at=CASE WHEN status IN ('QUEUED','PAUSED','WAITING_FOR_AUTH','WAITING_FOR_USER_CONTROL','WAITING_FOR_APPROVAL') THEN NOW() ELSE ended_at END,metadata=metadata||${JSON.stringify({cancelledByUserId:String(actorUserId)})}::jsonb,updated_at=NOW() WHERE id=${id} AND status NOT IN ('COMPLETED','FAILED','CANCELLED','EXPIRED') RETURNING *`;const session=camelRow(rows[0]);if(session?.status==="CANCELLED"&&session.agentRunId){await sql()`UPDATE bid_agent_runs SET status='FAILED',completed_at=NOW(),error='Browser session cancelled by an employee.',metadata=metadata||${JSON.stringify({browserSessionId:String(id),browserStatus:'CANCELLED'})}::jsonb,updated_at=NOW() WHERE id=${session.agentRunId}`;await sql()`UPDATE bid_cases SET agent_status='IDLE',updated_at=NOW() WHERE id=${session.bidCaseId}`;}return session; }

export async function createBrowserAuthRequest({ sessionId, portalDomain, authMode = "EMPLOYEE_TAKEOVER", requestedFields = ["username","password"] }) {
  await ensureBrowserSchema(); const rows = await sql()`INSERT INTO ai_browser_auth_requests(session_id,portal_domain,auth_mode,requested_fields) VALUES(${sessionId},${clean(portalDomain,500)},${clean(authMode,60)},${JSON.stringify(requestedFields)}::jsonb) RETURNING *`; return camelRow(rows[0]);
}

export async function fulfillBrowserAuthRequest({ requestId, sessionId, actorUserId, credentials }) {
  await ensureBrowserSchema(); const encrypted = encryptBrowserSecret(credentials); const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const rows = await sql()`WITH candidate AS (
      SELECT a.id FROM ai_browser_auth_requests a JOIN ai_browser_sessions s ON s.id=a.session_id
      WHERE a.id=${requestId} AND a.session_id=${sessionId} AND a.status='OPEN'
        AND a.expires_at>NOW() AND s.status IN ('WAITING_FOR_AUTH','WAITING_FOR_USER_CONTROL') AND s.cancel_requested=FALSE
      FOR UPDATE OF a,s
    ), fulfilled AS (
      UPDATE ai_browser_auth_requests a SET status='FULFILLED',auth_mode='SECURE_HANDOFF',secret_reference=${encrypted.reference},
        fulfilled_by_user_id=${actorUserId},fulfilled_at=NOW(),updated_at=NOW()
      FROM candidate WHERE a.id=candidate.id RETURNING a.id
    ), secret AS (
      INSERT INTO ai_browser_auth_secrets(secret_reference,session_id,encrypted_payload,expires_at)
      SELECT ${encrypted.reference},${sessionId},${encrypted.ciphertext},${expiresAt} FROM fulfilled RETURNING secret_reference
    ), released AS (
      UPDATE ai_browser_sessions s SET status='QUEUED',control_owner='AGENT',updated_at=NOW()
      WHERE s.id=${sessionId} AND s.status IN ('WAITING_FOR_AUTH','WAITING_FOR_USER_CONTROL')
        AND EXISTS(SELECT 1 FROM secret) RETURNING s.id
    ) SELECT id FROM released`;
  if (!rows[0]) throw Object.assign(new Error("Authentication request is no longer open."), { code: "BROWSER_AUTH_REQUEST_CLOSED" });
  return { fulfilled: true };
}

export async function completeBrowserAuthTakeover({sessionId,actorUserId}) {
  await ensureBrowserSchema();
  return sql()`UPDATE ai_browser_auth_requests SET status='FULFILLED',auth_mode='EMPLOYEE_TAKEOVER',
    fulfilled_by_user_id=${actorUserId},fulfilled_at=NOW(),updated_at=NOW()
    WHERE session_id=${sessionId} AND status='OPEN' RETURNING id`;
}

export async function consumeBrowserSecret(sessionId) {
  await ensureBrowserSchema();
  const rows = await sql()`DELETE FROM ai_browser_auth_secrets WHERE secret_reference=(SELECT secret_reference FROM ai_browser_auth_requests WHERE session_id=${sessionId} AND status='FULFILLED' ORDER BY fulfilled_at DESC LIMIT 1) AND consumed_at IS NULL AND expires_at>NOW() RETURNING encrypted_payload`;
  return rows[0] ? decryptBrowserSecret(rows[0].encrypted_payload) : null;
}

export async function setBrowserControlOwner({ sessionId, owner, actorUserId }) {
  await ensureBrowserSchema(); const normalized = clean(owner,20).toUpperCase(); if (!['AGENT','EMPLOYEE','PAUSED'].includes(normalized)) throw new Error("Invalid browser control owner.");
  const status = normalized === "EMPLOYEE" ? "WAITING_FOR_USER_CONTROL" : normalized === "PAUSED" ? "PAUSED" : "QUEUED";
  const rows = await sql()`UPDATE ai_browser_sessions SET control_owner=${normalized},status=${status},metadata=metadata||${JSON.stringify({lastControlChangedByUserId:String(actorUserId)})}::jsonb,updated_at=NOW() WHERE id=${sessionId} AND status NOT IN ('COMPLETED','FAILED','CANCELLED','EXPIRED') AND NOT (${normalized}='AGENT' AND status='WAITING_FOR_APPROVAL') RETURNING *`;
  return camelRow(rows[0]);
}

export async function createBrowserApproval({ sessionId, actionType, riskClass, summary, requestPayload = {} }) { await ensureBrowserSchema(); const rows=await sql()`INSERT INTO ai_browser_approvals(session_id,action_type,risk_class,summary,request_payload) VALUES(${sessionId},${clean(actionType,100)},${clean(riskClass,40)},${clean(summary,2000)},${JSON.stringify(redactBrowserValue(requestPayload))}::jsonb) RETURNING *`; await updateBrowserSession(sessionId,{status:"WAITING_FOR_APPROVAL",controlOwner:"PAUSED"}); return camelRow(rows[0]); }
export async function decideBrowserApproval({ sessionId, approvalId, actorUserId, decision }) {
  await ensureBrowserSchema(); const normalized=clean(decision,20).toUpperCase();
  if(!['APPROVED','REJECTED'].includes(normalized))throw new Error("Invalid approval decision.");
  const rows=await sql()`WITH candidate AS (
      SELECT a.id FROM ai_browser_approvals a JOIN ai_browser_sessions s ON s.id=a.session_id
      WHERE a.id=${approvalId} AND a.session_id=${sessionId} AND a.status='OPEN'
        AND s.status='WAITING_FOR_APPROVAL' AND s.cancel_requested=FALSE
      FOR UPDATE OF a,s
    ), decided AS (
      UPDATE ai_browser_approvals a SET status=${normalized},decided_at=NOW(),decided_by_user_id=${actorUserId},
        response_payload=${JSON.stringify({decision:normalized})}::jsonb
      FROM candidate WHERE a.id=candidate.id RETURNING a.*
    ), released AS (
      UPDATE ai_browser_sessions s SET status='QUEUED',control_owner='AGENT',updated_at=NOW()
      WHERE s.id=${sessionId} AND s.status='WAITING_FOR_APPROVAL'
        AND EXISTS(SELECT 1 FROM decided) RETURNING s.id
    ) SELECT decided.* FROM decided JOIN released ON TRUE`;
  return camelRow(rows[0]);
}

export async function consumeApprovedBrowserAction(sessionId) {
  await ensureBrowserSchema();
  const rows=await sql()`UPDATE ai_browser_approvals SET status='EXECUTING',response_payload=response_payload||'{"executionStarted":true}'::jsonb
    WHERE id=(SELECT id FROM ai_browser_approvals WHERE session_id=${sessionId} AND status='APPROVED' ORDER BY decided_at LIMIT 1) RETURNING *`;
  return camelRow(rows[0]);
}

export async function completeApprovedBrowserAction(approvalId,{success,error=""}={}) {
  await ensureBrowserSchema();
  const rows=await sql()`UPDATE ai_browser_approvals SET status=${success?'COMPLETED':'FAILED'},response_payload=response_payload||${JSON.stringify({executed:Boolean(success),error:clean(error,2000)})}::jsonb WHERE id=${approvalId} AND status='EXECUTING' RETURNING *`;
  return camelRow(rows[0]);
}

export async function upsertBrowserArtifact({ sessionId, agentRunId = null, bidCaseId = null, customerId = null, originalUrl = "", referrerUrl = "", originalFilename, storageKey, mimeType, sizeBytes, sha256, status = "SAVED", bidSourceId = null, bidSourceVersionId = null, customerEntryId = null, metadata = {} }) {
  await ensureBrowserSchema(); const rows=await sql()`INSERT INTO ai_browser_artifacts(session_id,agent_run_id,bid_case_id,customer_id,original_url,referrer_url,original_filename,storage_key,mime_type,size_bytes,sha256,status,bid_source_id,bid_source_version_id,customer_entry_id,metadata)
    VALUES(${sessionId},${agentRunId},${bidCaseId},${customerId},${clean(originalUrl,4000)},${clean(referrerUrl,4000)},${clean(originalFilename,1000)},${clean(storageKey,1500)},${clean(mimeType,200)},${Number(sizeBytes)||0},${clean(sha256,128)},${clean(status,40)},${bidSourceId},${bidSourceVersionId},${customerEntryId},${JSON.stringify(redactBrowserValue(metadata))}::jsonb)
    ON CONFLICT(session_id,sha256) DO UPDATE SET status=EXCLUDED.status,storage_key=EXCLUDED.storage_key,bid_source_id=COALESCE(EXCLUDED.bid_source_id,ai_browser_artifacts.bid_source_id),bid_source_version_id=COALESCE(EXCLUDED.bid_source_version_id,ai_browser_artifacts.bid_source_version_id),customer_entry_id=COALESCE(EXCLUDED.customer_entry_id,ai_browser_artifacts.customer_entry_id),metadata=ai_browser_artifacts.metadata||EXCLUDED.metadata,updated_at=NOW() RETURNING *`; return camelRow(rows[0]);
}

export async function listBrowserArtifactsForBidCase(bidCaseId) { await ensureBrowserSchema(); const rows=await sql()`SELECT * FROM ai_browser_artifacts WHERE bid_case_id=${bidCaseId} AND status='SAVED' ORDER BY created_at`; return rows.map(camelRow); }
export async function getBrowserArtifact(id) { await ensureBrowserSchema(); const rows=await sql()`SELECT * FROM ai_browser_artifacts WHERE id=${id} LIMIT 1`; return camelRow(rows[0]); }
export async function attachBrowserArtifactToCustomer({artifactId,customerId,customerEntryId}) { await ensureBrowserSchema(); const rows=await sql()`UPDATE ai_browser_artifacts SET customer_id=${customerId},customer_entry_id=${customerEntryId},metadata=metadata||${JSON.stringify({attachedToCustomerAt:new Date().toISOString()})}::jsonb,updated_at=NOW() WHERE id=${artifactId} RETURNING *`; return camelRow(rows[0]); }

export async function getBrowserContextForDomain({ownerUserId,portalDomain}) { await ensureBrowserSchema(); const rows=await sql()`SELECT * FROM ai_browser_contexts WHERE owner_user_id=${ownerUserId} AND portal_domain=${clean(portalDomain,500).toLowerCase()} AND status='ACTIVE' AND expires_at>NOW() ORDER BY last_used_at DESC NULLS LAST,created_at DESC LIMIT 1`; return camelRow(rows[0]); }
export async function saveBrowserContext({ownerUserId,portalDomain,providerContextId,sharingScope="EMPLOYEE",metadata={}}) { await ensureBrowserSchema(); const rows=await sql()`INSERT INTO ai_browser_contexts(owner_user_id,sharing_scope,portal_domain,provider,provider_context_id,last_used_at,metadata) VALUES(${ownerUserId},${clean(sharingScope,40)},${clean(portalDomain,500).toLowerCase()},'browserbase',${clean(providerContextId,500)},NOW(),${JSON.stringify(redactBrowserValue(metadata))}::jsonb) RETURNING *`; return camelRow(rows[0]); }
export async function touchBrowserContext(id) { await ensureBrowserSchema(); const rows=await sql()`UPDATE ai_browser_contexts SET last_used_at=NOW() WHERE id=${id} AND status='ACTIVE' RETURNING *`; return camelRow(rows[0]); }
export async function revokeBrowserContext({id,ownerUserId}) { await ensureBrowserSchema(); const rows=await sql()`UPDATE ai_browser_contexts SET status='REVOKED',revoked_at=NOW() WHERE id=${id} AND owner_user_id=${ownerUserId} AND status='ACTIVE' RETURNING *`; return camelRow(rows[0]); }
export async function revokeBrowserContextByProviderId({providerContextId,ownerUserId}) { await ensureBrowserSchema(); const rows=await sql()`UPDATE ai_browser_contexts SET status='REVOKED',revoked_at=NOW() WHERE provider_context_id=${clean(providerContextId,500)} AND owner_user_id=${ownerUserId} AND status='ACTIVE' RETURNING *`; return camelRow(rows[0]); }

export function __resetBrowserStoreForTests() { client = null; readyPromise = null; }
