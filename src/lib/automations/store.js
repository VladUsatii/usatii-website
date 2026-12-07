import 'server-only';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { getWorkFlowSql } from '@/lib/workflow-platform/db';
import { ENGINE_VERSION,newDefinition, problem, redact, validateDefinition, actionTestDefinition } from './definition';
import {pollingDefinition} from './polling';
import {migrationEvent} from './migration';
import {serializeRunState,deserializeRunState} from './state-codec';
import {publicRunState,runDataPreview} from './presentation';
import {validateSigning} from './signing-config';
import { oauthConfig } from './oauth-config';
import { validateAction } from './connectors';
import { scheduleSlot } from './triggers';
import { startExecution, resumeExecution } from './interpreter';
let ready;
const INHERITED_BUDGET_SCOPES=Symbol('automationParentBudgetScopes');
const PARENT_RUN_ID=Symbol('automationParentRunId');
export async function ensureAutomationsSchema() {
  if (ready) return ready;
  const sql = getWorkFlowSql();
  ready = (async () => {
    const [schema]=await sql`SELECT obj_description(to_regclass('automation_workflows'),'pg_class') AS version`;
    if(schema?.version==='automations-schema-20261201-bug-reports')return;
    await sql`CREATE TABLE IF NOT EXISTS automation_bug_reports (
      id uuid PRIMARY KEY, received_at timestamptz NOT NULL, platform text NOT NULL,
      report jsonb NOT NULL, screenshot text)`;
    await sql`CREATE INDEX IF NOT EXISTS automation_bug_reports_received ON automation_bug_reports(received_at)`;
    await sql`CREATE TABLE IF NOT EXISTS automation_workflows (
      id text PRIMARY KEY, name text NOT NULL, owner_id text NOT NULL, owner_name text NOT NULL,
      folder text NOT NULL DEFAULT '', draft jsonb NOT NULL, revision integer NOT NULL DEFAULT 1,
      published_version integer NOT NULL DEFAULT 0, enabled boolean NOT NULL DEFAULT false,
      archived boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())`;
    await sql`ALTER TABLE automation_workflows ADD COLUMN IF NOT EXISTS webhook_hash text`;
    await sql`ALTER TABLE automation_workflows ADD COLUMN IF NOT EXISTS enabled_since timestamptz NOT NULL DEFAULT now()`;
    await sql`CREATE TABLE IF NOT EXISTS automation_versions (
      workflow_id text NOT NULL REFERENCES automation_workflows(id), version integer NOT NULL,
      definition jsonb NOT NULL, engine_version text NOT NULL DEFAULT '1', created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(workflow_id,version))`;
    await sql`CREATE TABLE IF NOT EXISTS automation_connections (
      id text PRIMARY KEY, name text NOT NULL, provider text NOT NULL, owner_id text NOT NULL,
      permitted_users jsonb NOT NULL DEFAULT '[]', base_url text NOT NULL, auth_type text NOT NULL,
      secret_encrypted text NOT NULL, status text NOT NULL DEFAULT 'untested', last_used_at timestamptz,
      test_at timestamptz, created_at timestamptz NOT NULL DEFAULT now())`;
    await sql`CREATE TABLE IF NOT EXISTS automation_runs (
      id text PRIMARY KEY, workflow_id text NOT NULL REFERENCES automation_workflows(id), version integer NOT NULL,
      definition jsonb NOT NULL, state jsonb NOT NULL, status text NOT NULL, mode text NOT NULL,
      actor_id text NOT NULL, event_key text, lease_until timestamptz, lease_token text,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(workflow_id,event_key))`;
    await sql`ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS wake_at timestamptz`;
    await sql`ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS data_expired_at timestamptz`;
    await sql`ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS pause_requested boolean NOT NULL DEFAULT false`;
    await sql`ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS cancel_requested boolean NOT NULL DEFAULT false`;
    await sql`CREATE INDEX IF NOT EXISTS automation_runs_queue ON automation_runs(status,updated_at)`;
    await sql`ALTER TABLE automation_connections ADD COLUMN IF NOT EXISTS oauth_refresh_until timestamptz`;
    await sql`ALTER TABLE automation_connections ADD COLUMN IF NOT EXISTS oauth_state_hash text`;
    await sql`ALTER TABLE automation_connections ADD COLUMN IF NOT EXISTS oauth_state_expires timestamptz`;
    await sql`ALTER TABLE automation_connections ADD COLUMN IF NOT EXISTS oauth_state_actor text`;
    await sql`ALTER TABLE automation_connections ADD COLUMN IF NOT EXISTS oauth_pending_encrypted text`;
    await sql`ALTER TABLE automation_connections ADD COLUMN IF NOT EXISTS signing jsonb`;
    await sql`ALTER TABLE automation_connections ADD COLUMN IF NOT EXISTS credential_header text NOT NULL DEFAULT 'X-API-Key'`;
    await sql`CREATE TABLE IF NOT EXISTS automation_connector_actions (
      id text NOT NULL, version integer NOT NULL, name text NOT NULL, owner_id text NOT NULL,
      definition jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(id,version))`;
    await sql`ALTER TABLE automation_connections ADD COLUMN IF NOT EXISTS max_concurrency integer NOT NULL DEFAULT 1`;
    await sql`ALTER TABLE automation_connections ADD COLUMN IF NOT EXISTS requests_per_minute integer NOT NULL DEFAULT 60`;
    await sql`ALTER TABLE automation_connections ADD COLUMN IF NOT EXISTS cooldown_until timestamptz`;
    await sql`CREATE TABLE IF NOT EXISTS automation_connection_requests (
      token text PRIMARY KEY, connection_id text NOT NULL, started_at timestamptz NOT NULL DEFAULT now(), active_until timestamptz NOT NULL)`;
    await sql`CREATE INDEX IF NOT EXISTS automation_connection_requests_time ON automation_connection_requests(connection_id,started_at)`;
    await sql`CREATE OR REPLACE FUNCTION automation_claim_connection(account text,slot text,concurrency_limit integer,minute_limit integer)
      RETURNS boolean LANGUAGE plpgsql AS $body$
      BEGIN
        PERFORM pg_advisory_xact_lock(hashtext('automation-connection:' || account));
        DELETE FROM automation_connection_requests WHERE connection_id=account AND started_at<now()-interval '5 minutes';
        IF EXISTS(SELECT 1 FROM automation_connections WHERE id=account AND cooldown_until>now()) THEN RETURN false; END IF;
        IF (SELECT count(*) FROM automation_connection_requests WHERE connection_id=account AND active_until>now()) >= concurrency_limit THEN RETURN false; END IF;
        IF (SELECT count(*) FROM automation_connection_requests WHERE connection_id=account AND started_at>now()-interval '1 minute') >= minute_limit THEN RETURN false; END IF;
        INSERT INTO automation_connection_requests(token,connection_id,active_until) VALUES(slot,account,now()+interval '90 seconds');
        RETURN true;
      END; $body$`;
    await sql`CREATE TABLE IF NOT EXISTS automation_operations (
      run_id text NOT NULL REFERENCES automation_runs(id), operation_id text NOT NULL,
      status text NOT NULL, output_encrypted text, updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(run_id,operation_id))`;
    await sql`CREATE TABLE IF NOT EXISTS automation_waits (
      run_id text NOT NULL REFERENCES automation_runs(id), operation_id text NOT NULL,
      kind text NOT NULL, wait_key text NOT NULL, ready_at timestamptz, deadline_at timestamptz,
      event_id text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(run_id,operation_id))`;
    await sql`CREATE INDEX IF NOT EXISTS automation_waits_queue ON automation_waits(wait_key,ready_at) WHERE kind='queue'`;
    await sql`CREATE TABLE IF NOT EXISTS automation_signals (
      workflow_id text NOT NULL REFERENCES automation_workflows(id), id text NOT NULL, event_key text NOT NULL,
      payload_encrypted text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(workflow_id,id))`;
    await sql`ALTER TABLE automation_signals ALTER COLUMN payload_encrypted DROP NOT NULL`;
    await sql`CREATE INDEX IF NOT EXISTS automation_signals_lookup ON automation_signals(workflow_id,event_key,created_at)`;
    await sql`CREATE OR REPLACE FUNCTION automation_register_wait(run_key text,operation_key text,wait_kind text,queue_key text,spacing double precision,timeout_seconds double precision)
      RETURNS SETOF automation_waits LANGUAGE plpgsql AS $body$
      DECLARE release_at timestamptz;
      BEGIN
        PERFORM pg_advisory_xact_lock(hashtext('automation-wait:' || queue_key));
        IF EXISTS(SELECT 1 FROM automation_waits WHERE run_id=run_key AND operation_id=operation_key) THEN
          RETURN QUERY SELECT * FROM automation_waits WHERE run_id=run_key AND operation_id=operation_key; RETURN;
        END IF;
        IF wait_kind='queue' THEN
          SELECT GREATEST(clock_timestamp(),MAX(ready_at)+spacing*interval '1 second') INTO release_at FROM automation_waits WHERE kind='queue' AND wait_key=queue_key;
        END IF;
        INSERT INTO automation_waits(run_id,operation_id,kind,wait_key,ready_at,deadline_at)
          VALUES(run_key,operation_key,wait_kind,queue_key,release_at,clock_timestamp()+timeout_seconds*interval '1 second');
        RETURN QUERY SELECT * FROM automation_waits WHERE run_id=run_key AND operation_id=operation_key;
      END; $body$`;
    await sql`ALTER TABLE automation_operations ADD COLUMN IF NOT EXISTS reported_cost numeric`;
    await sql`ALTER TABLE automation_operations ADD COLUMN IF NOT EXISTS charge_id text`;
    await sql`ALTER TABLE automation_operations ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 1`;
    await sql`CREATE TABLE IF NOT EXISTS automation_budgets (
      scope text NOT NULL, period text NOT NULL, limit_cents bigint NOT NULL CHECK(limit_cents>=0),
      reserved_cents bigint NOT NULL DEFAULT 0, PRIMARY KEY(scope,period))`;
    await sql`CREATE TABLE IF NOT EXISTS automation_spend_reservations (
      run_id text NOT NULL,operation_id text NOT NULL,scopes text[] NOT NULL,period text NOT NULL,
      upper_bound_cents bigint,created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(run_id,operation_id))`;
    await sql`ALTER TABLE automation_spend_reservations ADD COLUMN IF NOT EXISTS known_cost numeric`;
    await sql`ALTER TABLE automation_spend_reservations ADD COLUMN IF NOT EXISTS requested_at timestamptz`;
    await sql`ALTER TABLE automation_spend_reservations ADD COLUMN IF NOT EXISTS cost_recorded_at timestamptz`;
    await sql`CREATE OR REPLACE FUNCTION automation_reserve_spend(run_key text,operation_key text,budget_scopes text[],month_key text,amount bigint)
      RETURNS text LANGUAGE plpgsql AS $body$
      BEGIN
        PERFORM pg_advisory_xact_lock(hashtext('automation-spending'));
        IF EXISTS(SELECT 1 FROM automation_spend_reservations WHERE run_id=run_key AND operation_id=operation_key) THEN RETURN 'exists'; END IF;
        INSERT INTO automation_budgets(scope,period,limit_cents) SELECT DISTINCT ON(scope) scope,month_key,limit_cents FROM automation_budgets WHERE scope=ANY(budget_scopes) ORDER BY scope,period DESC ON CONFLICT(scope,period) DO NOTHING;
        IF amount IS NULL AND EXISTS(SELECT 1 FROM automation_budgets WHERE scope=ANY(budget_scopes) AND period=month_key) THEN RETURN 'unknown_cost'; END IF;
        IF EXISTS(SELECT 1 FROM automation_budgets WHERE scope=ANY(budget_scopes) AND period=month_key AND reserved_cents+COALESCE(amount,0)>limit_cents) THEN RETURN 'limit'; END IF;
        UPDATE automation_budgets SET reserved_cents=reserved_cents+COALESCE(amount,0) WHERE scope=ANY(budget_scopes) AND period=month_key;
        INSERT INTO automation_spend_reservations(run_id,operation_id,scopes,period,upper_bound_cents) VALUES(run_key,operation_key,budget_scopes,month_key,amount);
        RETURN 'reserved';
      END; $body$`;
    await sql`CREATE OR REPLACE FUNCTION automation_record_cost(run_key text,operation_key text,actual numeric)
      RETURNS void LANGUAGE plpgsql AS $body$
      DECLARE reservation automation_spend_reservations%ROWTYPE; extra bigint;
      BEGIN
        PERFORM pg_advisory_xact_lock(hashtext('automation-spending'));
        SELECT * INTO reservation FROM automation_spend_reservations WHERE run_id=run_key AND operation_id=operation_key FOR UPDATE;
        IF NOT FOUND OR actual IS NULL OR actual<0 OR reservation.known_cost IS NOT NULL THEN RETURN; END IF;
        extra=CEIL(actual*100)::bigint-COALESCE(reservation.upper_bound_cents,0);
        UPDATE automation_budgets SET reserved_cents=reserved_cents+extra WHERE scope=ANY(reservation.scopes) AND period=reservation.period;
        UPDATE automation_spend_reservations SET known_cost=actual,cost_recorded_at=now(),requested_at=COALESCE(requested_at,now()) WHERE run_id=run_key AND operation_id=operation_key;
      END; $body$`;
    await sql`CREATE TABLE IF NOT EXISTS automation_values (
      scope text NOT NULL, key text NOT NULL, value jsonb NOT NULL, PRIMARY KEY(scope,key))`;
    await sql`CREATE TABLE IF NOT EXISTS automation_state_effects (
      run_id text NOT NULL,operation_id text NOT NULL,value jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(run_id,operation_id))`;
    await sql`CREATE OR REPLACE FUNCTION automation_apply_state(run_key text,operation_key text,state_scope text,state_key text,kind text,payload jsonb)
      RETURNS jsonb LANGUAGE plpgsql AS $body$
      DECLARE prior jsonb;result jsonb;current_value jsonb;
      BEGIN
        PERFORM pg_advisory_xact_lock(hashtext('automation-state:' || state_scope || ':' || state_key));
        SELECT value INTO prior FROM automation_state_effects WHERE run_id=run_key AND operation_id=operation_key;
        IF FOUND THEN RETURN prior; END IF;
        SELECT value INTO current_value FROM automation_values WHERE scope=state_scope AND key=state_key;
        IF kind='get' THEN result=COALESCE(current_value,'null'::jsonb);
        ELSIF kind='set' THEN result=payload;
        ELSIF kind='increment' THEN result=to_jsonb(COALESCE((current_value #>> '{}')::numeric,0)+COALESCE((payload #>> '{}')::numeric,1));
        ELSIF kind='append' THEN
          IF current_value IS NOT NULL AND jsonb_typeof(current_value)<>'array' THEN RAISE EXCEPTION 'Saved value is not a collection'; END IF;
          result=COALESCE(current_value,'[]'::jsonb) || jsonb_build_array(payload);
        ELSIF kind='deduplicate' THEN result=to_jsonb(current_value IS NOT NULL);
        ELSIF kind='drain' THEN
          IF current_value IS NOT NULL AND jsonb_typeof(current_value)<>'array' THEN RAISE EXCEPTION 'Saved value is not a collection'; END IF;
          result=COALESCE(current_value,'[]'::jsonb);
        ELSIF kind='delete' THEN result='null'::jsonb;
        ELSE RAISE EXCEPTION 'Unsupported state action'; END IF;
        IF kind IN ('delete','drain') THEN DELETE FROM automation_values WHERE scope=state_scope AND key=state_key;
        ELSIF kind<>'get' THEN INSERT INTO automation_values(scope,key,value) VALUES(state_scope,state_key,CASE WHEN kind='deduplicate' THEN 'true'::jsonb ELSE result END) ON CONFLICT(scope,key) DO UPDATE SET value=EXCLUDED.value; END IF;
        INSERT INTO automation_state_effects(run_id,operation_id,value) VALUES(run_key,operation_key,COALESCE(result,'null'::jsonb));
        RETURN result;
      END; $body$`;
    await sql`CREATE TABLE IF NOT EXISTS automation_record_sources (record_type text NOT NULL,record_id text NOT NULL,run_id text NOT NULL,operation_id text NOT NULL,provider text NOT NULL,provider_record_id text,original_encrypted text,normalized jsonb NOT NULL,cost jsonb NOT NULL,decision text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL,PRIMARY KEY(run_id,operation_id))`;
    await sql`CREATE INDEX IF NOT EXISTS automation_record_sources_record ON automation_record_sources(record_type,record_id,created_at)`;
    await sql`CREATE INDEX IF NOT EXISTS automation_record_sources_retention ON automation_record_sources(expires_at) WHERE original_encrypted IS NOT NULL`;
    await sql`CREATE TABLE IF NOT EXISTS automation_imports (
      id text PRIMARY KEY, workflow_id text REFERENCES automation_workflows(id), owner_id text NOT NULL,
      source_hash text NOT NULL, source jsonb NOT NULL, report jsonb NOT NULL,
      translator_version text NOT NULL DEFAULT '1', created_at timestamptz NOT NULL DEFAULT now())`;
    await sql`COMMENT ON TABLE automation_workflows IS 'automations-schema-20261201-bug-reports'`;
  })().catch(error => { ready = null; throw error; });
  return ready;
}
export function encryptSecret(secret) {
  const key = process.env.AUTOMATIONS_ENCRYPTION_KEY || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || process.env.PORTAL_AUTH_SECRET;
  if (!key) throw problem('Connection storage is not configured. Ask an owner to configure encryption.', 503);
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(`automations:v1:${key}`).digest(), iv);
  const data = Buffer.concat([cipher.update(String(secret), 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${data.toString('base64')}`;
}
export function decryptSecret(value) {
  const key = process.env.AUTOMATIONS_ENCRYPTION_KEY || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || process.env.PORTAL_AUTH_SECRET;
  if (!key) throw problem('Connection storage is not configured.', 503);
  const [version, iv, tag, data] = value.split('.');
  if (version !== 'v1') throw problem('Reconnect this account.');
  const decipher = createDecipheriv('aes-256-gcm', createHash('sha256').update(`automations:v1:${key}`).digest(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}
export function mayUseConnection(connection, actor) { return String(connection.owner_id) === String(actor.id) || actor.isOwner || (connection.permitted_users || []).map(String).includes(String(actor.id)); }
function connectionPublic(row, actor) {
  return { id: row.id, name: row.name, provider: row.provider, ownerId: row.owner_id, maxConcurrency: row.max_concurrency, requestsPerMinute: row.requests_per_minute, baseUrl: row.base_url, authType: row.auth_type,signing:row.signing, credentialHeader: row.credential_header, status: row.status, lastUsedAt: row.last_used_at, testedAt: row.test_at, permittedUsers: row.permitted_users, canEdit: String(row.owner_id) === String(actor.id) || actor.isOwner === true };
}
export async function recentRunHistory(actor,workflowId) {
  await ensureAutomationsSchema();
  const sql=getWorkFlowSql();
  return sql`SELECT r.id,w.name,r.mode,r.version,r.status,r.created_at,r.updated_at
    FROM automation_runs r JOIN automation_workflows w ON w.id=r.workflow_id
    WHERE (r.actor_id=${String(actor.id)} OR ${actor.isOwner===true})
      AND (${workflowId}='' OR r.workflow_id=${workflowId})
    ORDER BY r.created_at DESC,r.id DESC LIMIT 100`;
}
export async function listWorkspace(actor,{section}={}) {
  await ensureAutomationsSchema(); const sql = getWorkFlowSql();
  const [workflows, connections, runs, imports, actions, budgets] = await Promise.all([
    sql`SELECT w.id,w.name,w.owner_id,w.owner_name,w.folder,w.revision,w.published_version,w.enabled,w.archived,w.created_at,w.updated_at,jsonb_build_object('trigger',w.draft->'trigger') AS draft,usage.known_cost,usage.estimated_cost_cents,usage.unpriced_requests, (SELECT jsonb_build_object('status',r.status,'at',r.created_at,'id',CASE WHEN r.actor_id=${String(actor.id)} OR ${actor.isOwner===true} THEN r.id END,'mode',r.mode) FROM automation_runs r WHERE r.workflow_id=w.id ORDER BY r.created_at DESC LIMIT 1) last_run,
      (SELECT count(*)::int FROM automation_runs r WHERE r.workflow_id=w.id AND r.status='failed' AND r.created_at>now()-interval '7 days') failures
      FROM automation_workflows w LEFT JOIN LATERAL(SELECT SUM(s.known_cost) AS known_cost,SUM(s.upper_bound_cents) FILTER(WHERE s.known_cost IS NULL) AS estimated_cost_cents,COUNT(*) FILTER(WHERE s.known_cost IS NULL AND s.requested_at IS NOT NULL)::int AS unpriced_requests FROM automation_spend_reservations s JOIN automation_runs usage_run ON usage_run.id=s.run_id WHERE usage_run.workflow_id=w.id OR ('workflow:' || w.id)=ANY(s.scopes)) usage ON true
      WHERE NOT w.archived ORDER BY w.updated_at DESC LIMIT 200`,
    sql`SELECT * FROM automation_connections ORDER BY created_at DESC`,
    section&&section!=='Runs'?Promise.resolve([]):sql`SELECT r.id,r.workflow_id,r.version,r.status,r.mode,r.created_at,r.updated_at,w.name,usage.known_cost,usage.estimated_cost_cents,usage.unpriced_requests FROM automation_runs r JOIN automation_workflows w ON w.id=r.workflow_id
      LEFT JOIN LATERAL(SELECT SUM(s.known_cost) AS known_cost,SUM(s.upper_bound_cents) FILTER(WHERE s.known_cost IS NULL) AS estimated_cost_cents,COUNT(*) FILTER(WHERE s.known_cost IS NULL AND s.requested_at IS NOT NULL)::int AS unpriced_requests FROM automation_spend_reservations s WHERE s.run_id=r.id OR ('run:' || r.id)=ANY(s.scopes)) usage ON true ORDER BY r.created_at DESC LIMIT 100`,
    section&&section!=='Imports'?Promise.resolve([]):sql`SELECT id,workflow_id,source_hash,report,created_at FROM automation_imports ORDER BY created_at DESC LIMIT 50`,
    sql`SELECT * FROM automation_connector_actions ORDER BY name,version DESC LIMIT 500`,
    sql`SELECT * FROM automation_budgets WHERE period=${new Date().toISOString().slice(0,7)} ORDER BY scope`,
  ]);
  return { workflows, actions, budgets, canManageOrganizationLimits:actor.isOwner === true, connections: connections.filter(row => mayUseConnection(row, actor)).map(row => connectionPublic(row, actor)), runs, imports };
}
export async function getWorkflow(id) {
  await ensureAutomationsSchema(); const sql = getWorkFlowSql();
  const [workflow] = await sql`SELECT * FROM automation_workflows WHERE id=${id} AND NOT archived`;
  if (!workflow) throw problem('Workflow not found.', 404);
  return workflow;
}
export async function createWorkflow(actor, input = {}) {
  await ensureAutomationsSchema(); const sql = getWorkFlowSql();
  const id = randomUUID(), definition = input.definition || newDefinition();
  const issues = validateDefinition(definition); if (issues.length) throw problem(issues[0].message);
  const [row] = await sql`INSERT INTO automation_workflows(id,name,owner_id,owner_name,folder,draft) VALUES(
    ${id},${String(input.name || 'Untitled workflow').trim().slice(0,150)},${String(actor.id)},${String(actor.name || actor.email || 'Team member')},${String(input.folder || '').slice(0,100)},${JSON.stringify(definition)}::jsonb) RETURNING *`;
  return row;
}
export async function saveWorkflow(id, input) {
  await getWorkflow(id); const sql = getWorkFlowSql();
  const issues = validateDefinition(input.definition); if (issues.length) throw problem(issues[0].message);
  const [row] = await sql`UPDATE automation_workflows SET name=${String(input.name || 'Untitled workflow').slice(0,150)},folder=${String(input.folder || '').slice(0,100)},draft=${JSON.stringify(input.definition)}::jsonb,revision=revision+1,updated_at=now() WHERE id=${id} AND revision=${Number(input.revision)} RETURNING *`;
  if (!row) throw problem('Someone changed this workflow. Reopen it before saving.', 409);
  return row;
}
export async function publishWorkflow(id, revision, actor) {
  const workflow = await getWorkflow(id), sql = getWorkFlowSql();
  if (workflow.revision !== Number(revision)) throw problem('Someone changed this workflow. Reopen it before publishing.', 409);
  const issues = validateDefinition(workflow.draft, { publish: true });
  if(workflow.draft.trigger?.type==='webhook'&&!workflow.webhook_hash)throw problem('Create a webhook key before publishing.');
  for(const node of workflow.draft.nodes.filter(node=>node.type==='subworkflow')){if(node.config.workflowId===id)throw problem('A workflow cannot call itself.');const [version]=await sql`SELECT version FROM automation_versions WHERE workflow_id=${node.config.workflowId} AND version=${Number(node.config.version)}`;if(!version)throw problem('Choose an available published version for each called workflow.');}
  if(workflow.draft.trigger?.type==='poll')pollingDefinition(workflow.draft.trigger);
  if (workflow.draft.trigger?.type === 'schedule') scheduleSlot(workflow.draft.trigger);
  if (issues.length) throw Object.assign(problem('Fix the listed blocks before publishing.'), { issues });
  if(!actor)throw problem('Sign in before publishing.',403);
  const connectionIds=[...new Set([...workflow.draft.nodes.map(node=>node.config?.connectionId),workflow.draft.trigger?.connectionId].filter(Boolean))];
  let owner=actor;
  if(String(actor.id)!==String(workflow.owner_id)){const {getDashboardAcl}=await import('@/lib/dashboard-acl-store');owner=(await getDashboardAcl(workflow.owner_id)).user;}
  if(workflow.draft.trigger?.type==='monday_update'){
    const boardId=workflow.draft.trigger.boardId;
    const [hook]=await sql`SELECT 1 FROM work_flow.migration_identity_map WHERE source_system='monday' AND source_kind='webhook_config'
      AND source_id=${boardId} AND state='active' AND metadata_json->>'enabled'='true' AND metadata_json->'subscriptions'->>'create_update' IS NOT NULL LIMIT 1`;
    if(!hook)throw problem('Connect the Monday board’s update webhook in Work Flow before publishing.');
  }
  if(workflow.draft.trigger?.type==='sales_won'){const {authorizeWonTrigger}=await import('./sales-won');await authorizeWonTrigger(actor);if(String(owner.id)!==String(actor.id))await authorizeWonTrigger(owner);}
  if(workflow.draft.trigger?.type==='website_inquiry'){const {authorizeWebsiteInquiryTrigger}=await import('./website-inquiries');await authorizeWebsiteInquiryTrigger(actor);if(String(owner.id)!==String(actor.id))await authorizeWebsiteInquiryTrigger(owner);}
  if(workflow.draft.trigger?.type==='event'){const {authorizeBoardTrigger}=await import('./native-events');await authorizeBoardTrigger(workflow.draft.trigger,actor);if(String(owner.id)!==String(actor.id))await authorizeBoardTrigger(workflow.draft.trigger,owner);}
  for(const connectionId of connectionIds){
    const [connection]=await sql`SELECT id,owner_id,permitted_users FROM automation_connections WHERE id=${connectionId}`;
    if(!connection||!mayUseConnection(connection,actor)||!mayUseConnection(connection,owner))throw problem('The publisher and workflow owner must both have access to each selected connection.',403);
  }

  for(const node of workflow.draft.nodes)if(['request','ai'].includes(node.type)&&node.config?.actionId)await getConnectorAction(node.config.actionId,node.config.actionVersion);
  const {authorizeNativeActions}=await import('./native-permissions');
  await authorizeNativeActions(workflow.draft,actor);
  if(String(owner.id)!==String(actor.id))await authorizeNativeActions(workflow.draft,owner);

  // Revision check and version insertion are one atomic statement.
  const [published] = await sql`WITH updated AS (UPDATE automation_workflows SET published_version=published_version+1,revision=revision+1,updated_at=now()
    WHERE id=${id} AND revision=${Number(revision)} AND NOT archived RETURNING *),
    inserted AS (INSERT INTO automation_versions(workflow_id,version,definition)
      SELECT id,published_version,draft FROM updated RETURNING workflow_id,version)
    SELECT updated.* FROM updated JOIN inserted ON inserted.workflow_id=updated.id AND inserted.version=updated.published_version`;
  if (!published) throw problem('Someone changed this workflow. Reopen it before publishing.', 409);
  return published;
}
export async function setWorkflowEnabled(id, enabled, expectedRevision = null) {
  const workflow = await getWorkflow(id), sql = getWorkFlowSql();
  if (enabled && !workflow.published_version) throw problem('Publish this workflow before enabling it.');
  const [row] = await sql`UPDATE automation_workflows SET enabled_since=CASE WHEN NOT enabled AND ${Boolean(enabled)} THEN now() ELSE enabled_since END,enabled=${Boolean(enabled)},revision=revision+1,updated_at=now()
    WHERE id=${id} AND NOT archived AND (${expectedRevision}::integer IS NULL OR revision=${expectedRevision}::integer) RETURNING *`;
  if (!row) throw problem('Someone changed this workflow. Reopen it before changing its status.', 409);
  return row;
}
export async function archiveWorkflow(id, expectedRevision = null) {
  await getWorkflow(id);
  const [row] = await getWorkFlowSql()`UPDATE automation_workflows SET archived=true,enabled=false,revision=revision+1,updated_at=now()
    WHERE id=${id} AND NOT archived AND (${expectedRevision}::integer IS NULL OR revision=${expectedRevision}::integer) RETURNING *`;
  if (!row) throw problem('Someone changed this workflow. Reopen it before archiving.', 409);
  return row;
}
export async function saveConnection(actor, input) {
  await ensureAutomationsSchema(); const sql = getWorkFlowSql();
  if (!['none', 'bearer', 'api_key', 'basic', 'basic_encoded', 'query_key','body_key','oauth2','hmac'].includes(input.authType)) throw problem('Choose an authentication type.');
  let url; try { url = new URL(input.baseUrl); } catch { throw problem('Enter a valid HTTPS address.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw problem('Use an HTTPS address without credentials or query values.');
  const signing=input.authType==='hmac'?validateSigning(input.signing):null;
  if(input.authType==='oauth2')input={...input,secret:JSON.stringify(oauthConfig(input.oauth || {}))};
  if (input.authType !== 'none' && !String(input.secret || '').trim()) throw problem('Enter the connection credential.');
  if (['api_key','query_key'].includes(input.authType) && !/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(input.credentialHeader || 'X-API-Key')) throw problem('Enter a valid credential field name.');
  if(input.authType==='body_key'&&(!/^[A-Za-z][A-Za-z0-9_.-]{0,199}$/.test(input.credentialHeader || '')||input.credentialHeader.split('.').some(key=>['__proto__','constructor','prototype'].includes(key))))throw problem('Enter a valid credential body field.');
  if(input.authType==='api_key'&&/^(host|cookie|content-length|connection|transfer-encoding|proxy-|x-forwarded)/i.test(input.credentialHeader || ''))throw problem('Choose a credential header that does not change network routing.');
  const id = input.id || randomUUID();
  if (input.id) { const [prior] = await sql`SELECT owner_id FROM automation_connections WHERE id=${id}`; if (!prior || String(prior.owner_id) !== String(actor.id) && !actor.isOwner) throw problem('Only the connection owner can replace credentials.', 403); }
  const maxConcurrency = Math.min(20,Math.max(1,Math.floor(Number(input.maxConcurrency) || 1))), requestsPerMinute = Math.min(6000,Math.max(1,Math.floor(Number(input.requestsPerMinute) || 60)));
  const [row] = await sql`INSERT INTO automation_connections(id,name,provider,owner_id,permitted_users,base_url,auth_type,secret_encrypted,credential_header,max_concurrency,requests_per_minute,signing)
    VALUES(${id},${String(input.name || url.hostname).slice(0,100)},${String(input.provider || url.hostname).slice(0,100)},${String(actor.id)},${JSON.stringify((input.permittedUsers || []).map(String))}::jsonb,${url.toString()},${input.authType},${encryptSecret(input.secret || '')},${input.oauth?.tokenHeader || input.credentialHeader || 'X-API-Key'},${maxConcurrency},${requestsPerMinute},${JSON.stringify(signing)}::jsonb)
    ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,base_url=EXCLUDED.base_url,auth_type=EXCLUDED.auth_type,credential_header=EXCLUDED.credential_header,signing=EXCLUDED.signing,max_concurrency=EXCLUDED.max_concurrency,requests_per_minute=EXCLUDED.requests_per_minute,secret_encrypted=EXCLUDED.secret_encrypted,permitted_users=EXCLUDED.permitted_users,status='untested',oauth_state_hash=NULL,oauth_pending_encrypted=NULL,oauth_refresh_until=NULL RETURNING *`;
  return connectionPublic(row, actor);
}
export async function getConnection(id, actor) {
  await ensureAutomationsSchema(); const [row] = await getWorkFlowSql()`SELECT * FROM automation_connections WHERE id=${id}`;
  if (!row || !mayUseConnection(row, actor)) throw problem('Choose a connection you can use.', 403);
  return { ...row, secret: decryptSecret(row.secret_encrypted) };
}
const REVIEWED_REVISION = Symbol('reviewedRevision');
export function queueReviewedLiveRun(id, actor, { input, version, expectedRevision, proposalId }) {
  if (!proposalId || !Number.isInteger(expectedRevision) || expectedRevision < 1) throw problem('The live-run review is invalid.');
  return queueRun(id, actor, { mode: 'live', input, version, eventKey: `codex-review:${actor.id}:${proposalId}`, [REVIEWED_REVISION]: expectedRevision });
}
export async function queueRun(id, actor, { mode = 'simulation', input = {}, eventKey = null, version, [REVIEWED_REVISION]:expectedRevision = null, depth = 0, nodeId,invoicePreviewOnly=false,invoiceRevision,[INHERITED_BUDGET_SCOPES]:inheritedScopes=[],[PARENT_RUN_ID]:parentRunId=null } = {}) {
  const workflow = await getWorkflow(id), sql = getWorkFlowSql();
  if(!parentRunId)depth=0;
  if (!['simulation', 'live','action'].includes(mode)) throw problem('Choose a test mode.');
  const chosen = Number(version===undefined?workflow.published_version:version);
  if(version!==undefined&&(!Number.isInteger(chosen)||chosen<1))throw problem('Choose a published workflow version.');
  let definition = workflow.draft;
  if (mode === 'live'||version!==undefined) { const [published] = await sql`SELECT definition,engine_version FROM automation_versions WHERE workflow_id=${id} AND version=${chosen}`; if (!published) throw problem('Publish this workflow before running it live.'); if(published.engine_version!==ENGINE_VERSION)throw problem('This version needs its original interpreter.');definition = published.definition; }
  if(mode==='action') definition=actionTestDefinition(definition,nodeId,input);
  if(invoicePreviewOnly){
    const selected=definition.nodes.find(node=>node.id==='selected_action');
    if(mode!=='action' || workflow.archived || workflow.revision!==invoiceRevision || selected?.type!=='native' || selected.config?.action!=='monday_invoice_preview')throw problem('The invoice action changed. Reload before running.',409);
  }
  // A reviewed manual launch uses the dashboard's live-run behavior. Its key
  // deduplicates approval delivery and does not represent an imported event.
  const migration=mode==='live'&&eventKey&&!parentRunId&&expectedRevision===null?migrationEvent(definition,input,eventKey):null;
  if(migration?.skip)return {skipped:true,duplicate:true};
  if(migration?.identity)eventKey=`migration:${createHash('sha256').update(migration.identity).digest('hex')}`;
  const state = { ...startExecution(definition, input),depth,workflowName:workflow.name,parentRunId,budgetScopes:[...new Set(['organization',`workflow:${id}`,...(workflow.folder ? [`campaign:${workflow.folder}`] : []),...inheritedScopes])] }, runId = randomUUID();
  if(migration?.wakeAt)state.wakeAt=migration.wakeAt;
  const [run] = await sql`INSERT INTO automation_runs(id,workflow_id,version,definition,state,status,mode,actor_id,event_key,wake_at)
    SELECT ${runId},${id},${mode === 'live'||version!==undefined ? chosen : 0},${JSON.stringify(definition)}::jsonb,${JSON.stringify(encodeRunState(state))}::jsonb,'queued',${mode},${String(actor.id)},${eventKey},${migration?.wakeAt || null}::timestamptz
    WHERE ${expectedRevision}::integer IS NULL OR EXISTS (
      SELECT 1 FROM automation_workflows WHERE id=${id} AND NOT archived AND revision=${expectedRevision}::integer AND published_version=${chosen} FOR SHARE
    ) ON CONFLICT(workflow_id,event_key) DO NOTHING RETURNING id`;
  if (run) return { id: run.id };
  const [existing] = await sql`SELECT id FROM automation_runs WHERE workflow_id=${id} AND event_key=${eventKey}`;
  if (!existing) throw problem('The workflow changed before the run was queued. Review it again.', 409);
  return { id: existing.id, duplicate: true };
}
export async function getRun(id) {
  await ensureAutomationsSchema(); const [row] = await getWorkFlowSql()`SELECT *,updated_at::text AS checkpoint_timestamp FROM automation_runs WHERE id=${id}`;
  if (!row) throw problem('Run not found.', 404);
  return { ...row, state: decodeRunState(row.state) };
}
export async function changeRun(id, action, resolution, actor, { pausedSimulationOnly = false } = {}) {
  const run = await getRun(id), sql = getWorkFlowSql();
  if (!actor || String(run.actor_id) !== String(actor.id) && !actor.isOwner) throw problem('Only the run owner can change this run.',403);
  if(run.data_expired_at)throw problem('This run’s saved data has expired. Start a new run.',409);
  if (pausedSimulationOnly && (action !== 'resume' || run.mode !== 'simulation' || run.status !== 'paused' || run.cancel_requested)) {
    throw problem('Only a paused simulation can be resumed here.', 409);
  }
  if(action==='stop_review') {
    const task=run.state.queue?.find(t=>t.checkpoint?.automaticReview);
    if(!task)
      throw problem('The automatic review has already ended.',409);
    if(run.status==='paused' || run.pause_requested) return {id};
    const progress=run.state.progress;
    if(progress?.nodeId===task.nodeId && progress.operation==='review' && task.checkpoint.index>=progress.total)
      throw problem('The review has finished its last batch.',409);
    // Let the worker acknowledge the request using its latest durable checkpoint.
    const rows = await sql`UPDATE automation_runs SET pause_requested=true,updated_at=now()
      WHERE id=${id} AND NOT cancel_requested AND status IN ('queued','running','waiting','retrying')
        AND updated_at=${run.checkpoint_timestamp}::timestamptz RETURNING id`;
    if(!rows.length) throw problem('The review advanced. Refresh its progress and try again.',409);
    return {id};
  }
  if(['pause','cancel'].includes(action)) {
    if(['succeeded','cancelled'].includes(run.status))throw problem('This run has already finished.');
    const status=action==='pause'?'paused':'cancelled',state={...run.state,status};
    await sql`UPDATE automation_runs SET pause_requested=${action==='pause'},cancel_requested=${action==='cancel'},
      status=CASE WHEN lease_until>now() THEN status ELSE ${status} END,
      state=CASE WHEN lease_until>now() THEN state ELSE ${JSON.stringify(encodeRunState(state))}::jsonb END,updated_at=now() WHERE id=${id}`;
    return {id};
  }
  if (run.lease_until && Date.parse(run.lease_until) > Date.now()) throw problem('This run is finishing a step. Try again shortly.', 409);
  if (action === 'approve' && run.state.failedOperation) {
    if (!['retry','completed'].includes(resolution?.action)) throw problem('Confirm whether the provider finished the request or it is safe to try again.');
    if (resolution.action === 'completed') await sql`UPDATE automation_operations SET status='succeeded',output_encrypted=${encryptSecret(JSON.stringify(resolution.output ?? {}))},updated_at=now() WHERE run_id=${id} AND operation_id=${run.state.journalOperationId || run.state.failedOperation}`;
    else {
      const operation=run.state.journalOperationId || run.state.failedOperation;
      if(run.definition.nodes.find(n=>n.id===run.state.failedOperation.split(':').at(-1))?.config?.action==='social_deliver'){
        const {retryConfirmedUpload}=await import('./social/browser-delivery');
        await retryConfirmedUpload(id,operation);
      }
      await sql`UPDATE automation_operations SET status='failed',updated_at=now() WHERE run_id=${id} AND operation_id=${operation}`;
    }
  }
  const automatic=action==='auto_review';
  if(automatic && (run.status!=='awaiting_review'||run.mode!=='live'||run.state.review?.kind!=='takeoff'||(run.state.review.automaticReview && !run.state.review.automaticReview.incompleteLookups)))
    throw problem('Automatic review requires an open, unreviewed takeoff draft.',409);
  let state = action === 'cancel' ? { ...run.state, status: 'cancelled' } : resumeExecution(run.state, { approved: automatic || action === 'approve' });
  if(automatic){
    const task=state.queue.find(t=>t.scope+':'+t.nodeId===run.state.review.operationId);
    if(!task)throw problem('Saved review step unavailable.',409);
    task.checkpoint={automaticReview:true,index:0,retryIncomplete:Boolean(run.state.review.automaticReview)};
  }
  if(action==='approve'&&run.state.review?.kind==='social'){
    const review=run.state.review;
    if(resolution?.operationId!==review.operationId || typeof resolution.caption!=='string' || !resolution.caption.trim() || resolution.caption.length>2200 ||
       typeof resolution.publish!=='boolean' || (resolution.publish && (!review.account || resolution.account!==review.account)))
      throw problem('Review the current media, caption and destination before approving.');
    state.decisions={...state.decisions,[review.operationId]:{caption:resolution.caption,publish:resolution.publish,account:review.account,files:review.files}};
  }
  if(action==='approve'&&run.state.review?.kind==='lead_match'){const choice=resolution?.recordId;if(!resolution?.createNew&&!run.state.review.options.some(option=>option.id===choice))throw problem('Choose a matching lead or create a new one.');state={...state,decisions:{...state.decisions,[run.state.review.operationId]:{recordId:choice,createNew:resolution?.createNew===true}}};}
  if(action==='approve'&&run.state.review?.kind==='async_job') {
    if(!['poll','completed'].includes(resolution?.action))throw problem('Choose whether to check the job again or confirm its result.');
    const review=run.state.review,task=state.queue.find(task=>`${task.scope}:${task.nodeId}`===review.operationId);
    if(!task)throw problem('The saved job step is unavailable.');
    const jobId=String(resolution.jobId || review.jobId || '').trim();
    if(resolution.action==='poll') {
      if(!jobId||jobId.length>200)throw problem('Enter the provider job ID to continue checking.');
      task.checkpoint={...task.checkpoint,job:{...task.checkpoint?.job,id:jobId,pollIndex:task.checkpoint?.job?.pollIndex || 0,windowPolls:0,windowStartedAt:null}};
    } else state.decisions={...state.decisions,[review.operationId]:{kind:'async_job',action:'completed',jobId,output:resolution.output ?? null}};
  }
  const rows = await sql`UPDATE automation_runs SET state=${JSON.stringify(encodeRunState(state))}::jsonb,status=${state.status},pause_requested=false,cancel_requested=false,updated_at=now()
    WHERE id=${id} AND (lease_until IS NULL OR lease_until<now())
    AND (NOT ${automatic || action==='approve'} OR status=${run.status})
    AND (NOT ${pausedSimulationOnly} OR (mode='simulation' AND status='paused' AND NOT cancel_requested)) RETURNING id`;
  if (!rows.length) throw problem('This run is finishing a step. Try again shortly.', 409);
  return { id };
}
export async function runDetail(id,actor,{includeData=false}={}) { const row = await getRun(id); if (!actor || String(row.actor_id) !== String(actor.id) && !actor.isOwner) throw problem('Only the run owner can view this run.',403); if(includeData){if(row.data_expired_at)throw problem('This run’s saved data has expired.',404);const {authorizeNativeActions}=await import('./native-permissions');await authorizeNativeActions(row.definition,actor);if(row.definition.trigger?.type==='website_inquiry'){const {authorizeWebsiteInquiryTrigger}=await import('./website-inquiries');await authorizeWebsiteInquiryTrigger(actor);}}return redact({ ...(includeData?{values:runDataPreview(row.state)}:{}),id: row.id, workflowId: row.workflow_id, version: row.version, mode: row.mode, status: ['succeeded','cancelled'].includes(row.status) ? row.status : row.cancel_requested ? 'cancelling' : row.pause_requested && row.status !== 'paused' ? 'pausing' : row.status, createdAt: row.created_at, updatedAt: row.updated_at, dataExpiredAt:row.data_expired_at,definition:row.definition,state: publicRunState(row.state) }); }

export function encodeRunState(state) { return { encrypted: encryptSecret(serializeRunState(state)) }; }
export function decodeRunState(state) { return state.encrypted ? deserializeRunState(decryptSecret(state.encrypted)) : state; }

export async function versionHistory(id) {
  await getWorkflow(id);
  return getWorkFlowSql()`SELECT version,created_at,engine_version FROM automation_versions WHERE workflow_id=${id} ORDER BY version DESC`;
}
export async function restoreVersion(id, version, revision) {
  await getWorkflow(id); const sql = getWorkFlowSql();
  const [prior] = await sql`SELECT definition FROM automation_versions WHERE workflow_id=${id} AND version=${Number(version)}`;
  if (!prior) throw problem('Version not found.',404);
  const [updated] = await sql`UPDATE automation_workflows SET draft=${JSON.stringify(prior.definition)}::jsonb,revision=revision+1,updated_at=now() WHERE id=${id} AND revision=${Number(revision)} RETURNING *`;
  if (!updated) throw problem('Reopen the workflow before restoring a version.',409);
  return updated;
}

export async function rotateWebhook(id) {
  await getWorkflow(id); const secret = randomBytes(32).toString('hex');
  await getWorkFlowSql()`UPDATE automation_workflows SET webhook_hash=${createHash('sha256').update(secret).digest('hex')} WHERE id=${id}`;
  return { path:`/api/automations/webhook/${id}`,signalPath:`/api/automations/signal/${id}`,secret };
}
export async function acceptWebhook(id, secret, eventId, input) {
  const workflow = await getWorkflow(id);
  if (!workflow.enabled || !workflow.webhook_hash || createHash('sha256').update(String(secret)).digest('hex') !== workflow.webhook_hash) throw problem('Webhook not found.',404);
  const [published] = await getWorkFlowSql()`SELECT definition FROM automation_versions WHERE workflow_id=${id} AND version=${workflow.published_version}`;
  if (published?.definition.trigger?.type !== 'webhook') throw problem('Webhook not found.',404);
  if (!eventId || eventId.length > 200) throw problem('A stable X-Event-ID is required.');
  return queueRun(id,{ id:workflow.owner_id },{mode:'live',version:workflow.published_version,input,eventKey:`webhook:${eventId}`});
}
export async function replayMigrationEvents(id,actor,events,confirmed) {
  const workflow=await getWorkflow(id);
  if(String(workflow.owner_id)!==String(actor.id)&&!actor.isOwner)throw problem('Only the workflow owner can replay source events.',403);
  if(confirmed!==true)throw problem('Confirm that replaying events can change records or use credits.');
  if(!workflow.enabled||!workflow.published_version)throw problem('Publish and enable this workflow before replaying events.');
  const version=workflow.published_version,{definition}=await publishedVersion(id,version);
  if(!definition.migration||!['webhook','poll','event'].includes(definition.trigger?.type))throw problem('Choose an imported workflow with an event trigger.');
  if(!Array.isArray(events)||!events.length||events.length>500)throw problem('Choose a JSON list containing between 1 and 500 events.');
  // Validate the whole batch before queuing any work. Retrying a partially
  // accepted batch uses the same identities as normal delivery.
  for(const input of events){if(!input||typeof input!=='object'||Array.isArray(input))throw problem('Each event must contain named fields.');migrationEvent(definition,input,'replay');}
  const result={queued:0,duplicate:0,sourceHandled:0};
  for(const input of events) {
    const queued=await queueRun(id,actor,{mode:'live',version,input,eventKey:'replay'});
    if(queued.skipped)result.sourceHandled++;else if(queued.duplicate)result.duplicate++;else result.queued++;
  }
  return result;
}
export async function queueSchedules(now = new Date()) {
  await ensureAutomationsSchema();
  const candidates = await getWorkFlowSql()`SELECT w.id,w.name,w.owner_id,w.folder,w.published_version,w.created_at,v.definition FROM automation_workflows w JOIN automation_versions v ON v.workflow_id=w.id AND v.version=w.published_version WHERE w.enabled AND NOT w.archived AND v.definition->'trigger'->>'type' IN ('schedule','poll')`;
  let queued = 0;
  for (const workflow of candidates) {
    if(workflow.definition.trigger.type==='poll') {
      // Older, never-started ticks contain no fetched data. Retain the newest
      // queued tick and every started snapshot, including its saved progress.
      const superseded=encodeRunState({engineVersion:ENGINE_VERSION,status:'cancelled',input:{},queue:[],steps:{},completed:{},history:[],notice:'A newer polling check superseded this unstarted tick.'});
      await getWorkFlowSql()`UPDATE automation_runs old SET status='cancelled',state=${JSON.stringify(superseded)}::jsonb,updated_at=now()
        WHERE old.workflow_id=${workflow.id} AND old.mode='poll' AND old.status='queued' AND (old.lease_until IS NULL OR old.lease_until<now())
        AND EXISTS(SELECT 1 FROM automation_runs newer WHERE newer.workflow_id=old.workflow_id AND newer.mode='poll'
          AND newer.status IN ('queued','running','waiting','retrying','paused','awaiting_review') AND (newer.created_at,newer.id)>(old.created_at,old.id))`;
      // An unfinished snapshot already contains all pages and resumes its cursor.
      // Do not build an ever-growing backlog of identical polling snapshots.
      const [pending]=await getWorkFlowSql()`SELECT id FROM automation_runs WHERE workflow_id=${workflow.id} AND mode='poll' AND status IN ('queued','running','waiting','retrying','paused','awaiting_review') LIMIT 1`;
      if(pending)continue;
      if(workflow.definition.migration&&Date.parse(workflow.definition.migration.cutoff)>now.getTime())continue;
      const interval=Math.max(1,Math.min(1440,Number(workflow.definition.trigger.intervalMinutes) || 5)),slot=String(Math.floor(now.getTime()/(interval*60000)));
      const definition=pollingDefinition(workflow.definition.trigger),state={...startExecution(definition,{}),workflowName:workflow.name,budgetScopes:['organization',`workflow:${workflow.id}`,...(workflow.folder?[`campaign:${workflow.folder}`]:[])]};
      const rows=await getWorkFlowSql()`INSERT INTO automation_runs(id,workflow_id,version,definition,state,status,mode,actor_id,event_key) VALUES(${randomUUID()},${workflow.id},${workflow.published_version},${JSON.stringify(definition)}::jsonb,${JSON.stringify(encodeRunState(state))}::jsonb,'queued','poll',${workflow.owner_id},${`poll-tick:${slot}`}) ON CONFLICT(workflow_id,event_key) DO NOTHING RETURNING id`;
      queued+=rows.length;continue;
    }
    const slot = scheduleSlot(workflow.definition.trigger,now);
    if (!slot) continue;
    const result = await queueRun(workflow.id,{id:workflow.owner_id},{mode:'live',input:{scheduledDay:slot},eventKey:`schedule:${slot}`});
    if (!result.duplicate) queued++;
  }
  return queued;
}

export async function saveConnectorAction(actor, input) {
  await ensureAutomationsSchema(); const sql = getWorkFlowSql();
  const definition = validateAction(input.definition || {}), id = input.id || randomUUID();
  const [prior] = await sql`SELECT * FROM automation_connector_actions WHERE id=${id} ORDER BY version DESC LIMIT 1`;
  if (prior && prior.owner_id !== String(actor.id) && !actor.isOwner) throw problem('Only this action’s owner can change it.',403);
  const version = (prior?.version || 0)+1;
  const [row] = await sql`INSERT INTO automation_connector_actions(id,version,name,owner_id,definition) VALUES(${id},${version},${definition.name.slice(0,150)},${String(actor.id)},${JSON.stringify(redact(definition))}::jsonb) RETURNING *`;
  return row;
}
export async function getConnectorAction(id, version) {
  const [row] = await getWorkFlowSql()`SELECT * FROM automation_connector_actions WHERE id=${id} AND version=${Number(version)}`;
  if (!row) throw problem('This saved action version is unavailable.'); return row.definition;
}

export async function saveBudget(actor,{scope,limitCents}) {
  await ensureAutomationsSchema(); const sql=getWorkFlowSql();
  if (!Number.isSafeInteger(limitCents)||limitCents<0) throw problem('Enter a non-negative spending limit.');
  if (scope==='organization'||scope?.startsWith('campaign:')) { if (!actor.isOwner) throw problem('Only an owner can change this spending limit.',403); }
  else if(scope?.startsWith('workflow:')) await getWorkflow(scope.slice(9));
  else if(scope?.startsWith('connection:')) {const connection=await getConnection(scope.slice(11),actor);if(String(connection.owner_id)!==String(actor.id)&&!actor.isOwner)throw problem('Only the connection owner can change its limit.',403);}
  else throw problem('Choose a workflow, connection, campaign, or organization.');
  const period=new Date().toISOString().slice(0,7);
  const [budget]=await sql`INSERT INTO automation_budgets(scope,period,limit_cents,reserved_cents) SELECT ${scope},${period},${limitCents},COALESCE(SUM(COALESCE(CEIL(known_cost*100)::bigint,upper_bound_cents,0)),0) FROM automation_spend_reservations WHERE period=${period} AND ${scope}=ANY(scopes) HAVING COALESCE(SUM(COALESCE(CEIL(known_cost*100)::bigint,upper_bound_cents,0)),0)<=${limitCents} ON CONFLICT(scope,period) DO UPDATE SET limit_cents=EXCLUDED.limit_cents WHERE automation_budgets.reserved_cents<=EXCLUDED.limit_cents RETURNING *`;
  if(!budget)throw problem('The limit cannot be lower than the amount already reserved.');
  return budget;
}
export async function reserveSpend(run,operationId,connectionId,cost) {
  if (cost!==undefined&&cost!==null&&(!Number.isSafeInteger(cost)||cost<0)) throw problem('Enter a valid maximum request cost in cents.');
  const scopes=[...new Set([...(run.state.budgetScopes || ['organization',`workflow:${run.workflow_id}`]),`run:${run.id}`,`connection:${connectionId}`])];
  const [result]=await getWorkFlowSql()`SELECT automation_reserve_spend(${run.id},${operationId},${scopes}::text[],${new Date().toISOString().slice(0,7)},${cost ?? null}::bigint) AS status`;
  if(result.status==='unknown_cost')throw problem('This request has no maximum cost. Set one before using a spending limit.');
  if(result.status==='limit')throw problem('A spending limit was reached. Review the limit before resuming.');
  return result.status;
}

export async function applySavedValue(run,operationId,config) {
  const kind=config.action || 'get';
  if(!['get','set','increment','append','deduplicate','drain','delete'].includes(kind))throw problem('Choose a saved value action.');
  if(!config.key||String(config.key).length>200)throw problem('Enter a saved value name.');
  if(['set','append'].includes(kind)&&config.value===undefined)throw problem('Choose a value to save.');
  if(kind==='increment'&&config.value!==undefined&&(typeof config.value!=='number'||!Number.isFinite(config.value)))throw problem('Enter a number to add.');
  const scope=config.scope==='run'?`run:${run.id}`:config.scope==='organization'?'organization':config.scope==='campaign'?run.state.budgetScopes?.find(value=>value.startsWith('campaign:')):`workflow:${run.workflow_id}`;
  if(!scope)throw problem('Choose a campaign for this workflow first.');
  const [row]=await getWorkFlowSql()`SELECT automation_apply_state(${run.id},${operationId},${scope},${String(config.key)},${kind},${JSON.stringify(config.value ?? (kind==='increment'?1:null))}::jsonb) AS value`;
  return {value:row.value};
}

export async function queueSubworkflowRun(parent,actor,{workflowId,version,input,eventKey}) {
  return queueRun(workflowId,actor,{mode:'live',version,input,eventKey,depth:Number(parent.state.depth || 0)+1,[INHERITED_BUDGET_SCOPES]:[...(parent.state.budgetScopes || ['organization',`workflow:${parent.workflow_id}`]),`run:${parent.id}`],[PARENT_RUN_ID]:parent.id});
}

export async function publishedVersion(id,version) {
  await getWorkflow(id);if(!Number.isInteger(Number(version))||Number(version)<1)throw problem('Choose a published version.');
  const [row]=await getWorkFlowSql()`SELECT version,definition,engine_version,created_at FROM automation_versions WHERE workflow_id=${id} AND version=${Number(version)}`;
  if(!row)throw problem('Version not found.',404);return row;
}
export async function queueRunAgain(id,actor) {
  const original=await getRun(id);
  if(String(original.actor_id)!==String(actor.id)&&!actor.isOwner)throw problem('Only the run owner can start this run again.',403);
  await getWorkflow(original.workflow_id);
  if(original.data_expired_at)throw problem('This run’s saved data has expired. Choose a workflow version and starting data.',409);
  if(original.state.engineVersion!==ENGINE_VERSION)throw problem('This run needs its original interpreter.');
  const definition={...original.definition,nodes:original.definition.nodes.map(node=>node.type==='code'?{...node,config:{...node.config,runtimeVersion:original.state.runtimeVersions?.[node.id] || node.config.runtimeVersion}}:node)};
  const state={...startExecution(definition,original.state.input),workflowName:original.state.workflowName,depth:0,budgetScopes:(original.state.budgetScopes || ['organization',`workflow:${original.workflow_id}`]).filter(scope=>!scope.startsWith('run:'))};
  const [row]=await getWorkFlowSql()`INSERT INTO automation_runs(id,workflow_id,version,definition,state,status,mode,actor_id)
    VALUES(${randomUUID()},${original.workflow_id},${original.version},${JSON.stringify(definition)}::jsonb,${JSON.stringify(encodeRunState(state))}::jsonb,'queued',${original.mode},${String(actor.id)}) RETURNING id`;
  return {id:row.id};
}
