import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";

const SCHEMA_VERSION = 23;
let readyPromise = null;

export async function ensureWorkFlowPlatformSchema() {
  if (readyPromise) return readyPromise;
  readyPromise = ensureSchema();
  try {
    return await readyPromise;
  } catch (error) {
    readyPromise = null;
    throw error;
  }
}

async function ensureSchema() {
  const sql = getWorkFlowSql();
  const state = await sql`SELECT to_regclass('work_flow.schema_versions') IS NOT NULL AS version_table_exists`;
  if (state[0]?.version_table_exists) {
    const versions = await sql`SELECT version FROM work_flow.schema_versions WHERE version = ${SCHEMA_VERSION}`;
    if (versions[0]) return { version: SCHEMA_VERSION };
  }
  return migrate();
}

async function migrate() {
  const sql = getWorkFlowSql();
  await sql`CREATE SCHEMA IF NOT EXISTS work_flow`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.schema_versions (
      version INTEGER PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  const versions = await sql`SELECT version FROM work_flow.schema_versions WHERE version = ${SCHEMA_VERSION}`;
  if (versions[0]) return { version: SCHEMA_VERSION };

  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.organizations (
      id UUID PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      default_locale TEXT NOT NULL DEFAULT 'en-US',
      default_timezone TEXT NOT NULL DEFAULT 'America/New_York',
      default_currency TEXT NOT NULL DEFAULT 'USD',
      security_policy_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      retention_policy_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.principals (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      principal_type TEXT NOT NULL CHECK (principal_type IN ('user','team','service','automation','integration','migration_actor')),
      source_system TEXT NOT NULL,
      source_id TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
      UNIQUE (organization_id, source_system, source_id, principal_type)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.workspaces (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'organization' CHECK (visibility IN ('private','members','organization')),
      owner_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      rank TEXT NOT NULL,
      archived_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.teams (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      principal_id UUID NOT NULL UNIQUE REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      parent_team_id UUID REFERENCES work_flow.teams(id) ON DELETE SET NULL,
      source_kind TEXT NOT NULL DEFAULT 'native',
      source_ref TEXT,
      rank TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.team_members (
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      team_id UUID NOT NULL REFERENCES work_flow.teams(id) ON DELETE CASCADE,
      member_principal_id UUID NOT NULL REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','manager')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (team_id, member_principal_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.folders (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      workspace_id UUID NOT NULL REFERENCES work_flow.workspaces(id) ON DELETE CASCADE,
      parent_folder_id UUID REFERENCES work_flow.folders(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      rank TEXT NOT NULL,
      archived_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.boards (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      workspace_id UUID NOT NULL REFERENCES work_flow.workspaces(id) ON DELETE CASCADE,
      folder_id UUID REFERENCES work_flow.folders(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      board_kind TEXT NOT NULL DEFAULT 'native' CHECK (board_kind IN ('native','domain_backed','mixed')),
      primary_domain_type TEXT,
      owner_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      visibility TEXT NOT NULL DEFAULT 'workspace' CHECK (visibility IN ('private','workspace','organization')),
      hierarchy_max_depth INTEGER NOT NULL DEFAULT 20 CHECK (hierarchy_max_depth BETWEEN 1 AND 100),
      active_schema_version_id UUID,
      rank TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived','trashed')),
      archived_at TIMESTAMPTZ,
      trashed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.board_schema_versions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL CHECK (version_number > 0),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','retired')),
      change_summary TEXT NOT NULL DEFAULT '',
      definition_hash TEXT NOT NULL DEFAULT '',
      published_at TIMESTAMPTZ,
      published_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (board_id, version_number)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.board_favorites (
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      principal_id UUID NOT NULL REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (principal_id, board_id)
    )
  `;
  await sql`
    DO $work_flow$
    BEGIN
      ALTER TABLE work_flow.boards
      ADD CONSTRAINT work_flow_boards_active_schema_fk
      FOREIGN KEY (active_schema_version_id) REFERENCES work_flow.board_schema_versions(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $work_flow$
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.columns (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      stable_key TEXT NOT NULL,
      created_in_schema_version UUID NOT NULL REFERENCES work_flow.board_schema_versions(id),
      retired_in_schema_version UUID REFERENCES work_flow.board_schema_versions(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (board_id, stable_key)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.column_versions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      column_id UUID NOT NULL REFERENCES work_flow.columns(id) ON DELETE CASCADE,
      schema_version_id UUID NOT NULL REFERENCES work_flow.board_schema_versions(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      field_type_key TEXT NOT NULL,
      field_type_version INTEGER NOT NULL DEFAULT 1,
      rank TEXT NOT NULL,
      width INTEGER,
      required BOOLEAN NOT NULL DEFAULT FALSE,
      read_only BOOLEAN NOT NULL DEFAULT FALSE,
      settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      validation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      default_value_json JSONB,
      binding_id UUID,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (column_id, schema_version_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.groups (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '',
      rank TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived','trashed')),
      archived_at TIMESTAMPTZ,
      trashed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.items (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      group_id UUID NOT NULL REFERENCES work_flow.groups(id) ON DELETE RESTRICT,
      parent_item_id UUID REFERENCES work_flow.items(id) ON DELETE RESTRICT,
      schema_version_id UUID NOT NULL REFERENCES work_flow.board_schema_versions(id),
      name TEXT NOT NULL,
      rank TEXT NOT NULL,
      depth INTEGER NOT NULL DEFAULT 0 CHECK (depth >= 0),
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived','trashed')),
      primary_domain_ref_id UUID,
      archived_at TIMESTAMPTZ,
      trashed_at TIMESTAMPTZ,
      created_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      updated_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.item_closure (
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      ancestor_item_id UUID NOT NULL REFERENCES work_flow.items(id) ON DELETE CASCADE,
      descendant_item_id UUID NOT NULL REFERENCES work_flow.items(id) ON DELETE CASCADE,
      depth INTEGER NOT NULL CHECK (depth >= 0),
      PRIMARY KEY (ancestor_item_id, descendant_item_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.cell_values (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      item_id UUID NOT NULL REFERENCES work_flow.items(id) ON DELETE CASCADE,
      column_id UUID NOT NULL REFERENCES work_flow.columns(id) ON DELETE CASCADE,
      schema_version_id UUID NOT NULL REFERENCES work_flow.board_schema_versions(id),
      value_kind TEXT NOT NULL,
      text_value TEXT,
      decimal_value NUMERIC,
      boolean_value BOOLEAN,
      date_value DATE,
      timestamp_value TIMESTAMPTZ,
      time_value TIME,
      structured_value_json JSONB,
      source_kind TEXT NOT NULL DEFAULT 'native' CHECK (source_kind IN ('native','domain_projection','formula','rollup','automation','integration')),
      source_revision TEXT,
      source_updated_at TIMESTAMPTZ,
      computed_at TIMESTAMPTZ,
      health TEXT NOT NULL DEFAULT 'healthy',
      error_code TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
      UNIQUE (item_id, column_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.item_domain_refs (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      item_id UUID NOT NULL REFERENCES work_flow.items(id) ON DELETE CASCADE,
      domain_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'primary',
      source_revision TEXT,
      source_updated_at TIMESTAMPTZ,
      last_projected_at TIMESTAMPTZ,
      health TEXT NOT NULL DEFAULT 'healthy' CHECK (health IN ('healthy','stale','error','unavailable','redacted')),
      error_code TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (item_id, domain_type, entity_id, role)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.field_bindings (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      column_id UUID NOT NULL REFERENCES work_flow.columns(id) ON DELETE CASCADE,
      binding_kind TEXT NOT NULL CHECK (binding_kind IN ('domain_field','mirror','rollup','formula','integration','system')),
      domain_type TEXT,
      field_id TEXT NOT NULL,
      relation_path_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      write_mode TEXT NOT NULL DEFAULT 'read_only' CHECK (write_mode IN ('read_only','command','native')),
      write_command TEXT,
      freshness_sla_seconds INTEGER,
      config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1,
      UNIQUE (column_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.domain_projection_checkpoints (
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      domain_type TEXT NOT NULL,
      partition_key TEXT NOT NULL DEFAULT 'default',
      cursor_value TEXT,
      last_source_updated_at TIMESTAMPTZ,
      last_success_at TIMESTAMPTZ,
      last_error_at TIMESTAMPTZ,
      error_json JSONB,
      revision BIGINT NOT NULL DEFAULT 1,
      PRIMARY KEY (organization_id, domain_type, partition_key)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.domain_command_executions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      domain_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      command TEXT NOT NULL,
      actor_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      source_item_id UUID REFERENCES work_flow.items(id) ON DELETE SET NULL,
      observed_source_revision TEXT,
      idempotency_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','conflict','cancelled')),
      input_json JSONB NOT NULL,
      output_json JSONB,
      error_json JSONB,
      correlation_id UUID NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ,
      UNIQUE (organization_id, domain_type, command, idempotency_key)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.audit_events (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      actor_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      execution_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      outcome TEXT NOT NULL DEFAULT 'succeeded',
      policy_decision_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      correlation_id UUID NOT NULL,
      causation_id UUID,
      idempotency_key TEXT,
      before_json JSONB,
      after_json JSONB,
      metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      retention_class TEXT NOT NULL DEFAULT 'operational',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.outbox_events (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      aggregate_type TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      aggregate_revision BIGINT NOT NULL,
      topic TEXT NOT NULL,
      payload_json JSONB NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'INTERNAL',
      correlation_id UUID NOT NULL,
      causation_id UUID,
      attempts INTEGER NOT NULL DEFAULT 0,
      available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      leased_at TIMESTAMPTZ,
      published_at TIMESTAMPTZ,
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.idempotency_records (
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      principal_id UUID NOT NULL REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      operation TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','completed','failed')),
      response_json JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (organization_id, principal_id, operation, idempotency_key)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.cell_value_history (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      item_id UUID NOT NULL REFERENCES work_flow.items(id) ON DELETE CASCADE,
      column_id UUID NOT NULL REFERENCES work_flow.columns(id) ON DELETE CASCADE,
      item_revision BIGINT NOT NULL,
      value_kind TEXT NOT NULL,
      value_json JSONB,
      source_kind TEXT NOT NULL DEFAULT 'native',
      actor_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      correlation_id UUID NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.views (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      view_type TEXT NOT NULL CHECK (view_type IN ('table','kanban','calendar','timeline','gantt','chart','workload','files','map','form','cards')),
      scope TEXT NOT NULL CHECK (scope IN ('shared','personal')),
      owner_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      active_version_id UUID,
      rank TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived','trashed')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.view_versions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      view_id UUID NOT NULL REFERENCES work_flow.views(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL CHECK (version_number > 0),
      status TEXT NOT NULL CHECK (status IN ('draft','published','retired')),
      query_json JSONB NOT NULL DEFAULT '{"version":1,"where":null,"sort":[]}'::jsonb,
      presentation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      definition_hash TEXT NOT NULL,
      created_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      published_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (view_id, version_number)
    )
  `;
  await sql`
    DO $work_flow$
    BEGIN
      ALTER TABLE work_flow.views ADD CONSTRAINT work_flow_views_active_version_fk FOREIGN KEY (active_version_id) REFERENCES work_flow.view_versions(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $work_flow$
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.bulk_plans (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      actor_principal_id UUID NOT NULL REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      board_revision BIGINT NOT NULL,
      selection_json JSONB NOT NULL,
      action_json JSONB NOT NULL,
      query_hash TEXT NOT NULL,
      affected_item_ids UUID[] NOT NULL,
      impact_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      expires_at TIMESTAMPTZ NOT NULL,
      executed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.roles (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      stable_key TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      system_role BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1,
      UNIQUE (organization_id, stable_key)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.role_permissions (
      role_id UUID NOT NULL REFERENCES work_flow.roles(id) ON DELETE CASCADE,
      permission TEXT NOT NULL,
      effect TEXT NOT NULL DEFAULT 'allow' CHECK (effect IN ('allow','deny')),
      PRIMARY KEY (role_id, permission)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.grants (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      principal_id UUID NOT NULL REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      role_id UUID NOT NULL REFERENCES work_flow.roles(id) ON DELETE CASCADE,
      resource_type TEXT NOT NULL CHECK (resource_type IN ('organization','workspace','folder','board','view','dashboard','document','form','automation')),
      resource_id UUID NOT NULL,
      inherited BOOLEAN NOT NULL DEFAULT FALSE,
      granted_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (principal_id, role_id, resource_type, resource_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.field_policies (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      column_id UUID NOT NULL REFERENCES work_flow.columns(id) ON DELETE CASCADE,
      principal_id UUID REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      role_id UUID REFERENCES work_flow.roles(id) ON DELETE CASCADE,
      read_effect TEXT NOT NULL DEFAULT 'allow' CHECK (read_effect IN ('allow','deny','redact')),
      write_effect TEXT NOT NULL DEFAULT 'deny' CHECK (write_effect IN ('allow','deny')),
      mask_kind TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK ((principal_id IS NOT NULL)::integer + (role_id IS NOT NULL)::integer = 1)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.threads (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      target_kind TEXT NOT NULL CHECK (target_kind IN ('board','item','cell','document','form_submission','automation_run','domain_ref')),
      target_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','resolved','archived')),
      created_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      resolved_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      resolved_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.updates (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      thread_id UUID NOT NULL REFERENCES work_flow.threads(id) ON DELETE CASCADE,
      parent_update_id UUID REFERENCES work_flow.updates(id) ON DELETE CASCADE,
      author_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      body_json JSONB NOT NULL,
      body_text TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'published' CHECK (state IN ('published','edited','deleted')),
      edited_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`ALTER TABLE work_flow.threads ADD COLUMN IF NOT EXISTS idempotency_key TEXT`;
  await sql`ALTER TABLE work_flow.updates ADD COLUMN IF NOT EXISTS idempotency_key TEXT`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_threads_idempotency_idx ON work_flow.threads (organization_id, idempotency_key) WHERE idempotency_key IS NOT NULL`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_updates_idempotency_idx ON work_flow.updates (organization_id, idempotency_key) WHERE idempotency_key IS NOT NULL`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.update_mentions (
      update_id UUID NOT NULL REFERENCES work_flow.updates(id) ON DELETE CASCADE,
      mentioned_principal_id UUID NOT NULL REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (update_id, mentioned_principal_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.update_reactions (
      update_id UUID NOT NULL REFERENCES work_flow.updates(id) ON DELETE CASCADE,
      principal_id UUID NOT NULL REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      reaction TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (update_id, principal_id, reaction)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.activity_events (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      target_kind TEXT NOT NULL,
      target_id TEXT NOT NULL,
      actor_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      visibility TEXT NOT NULL DEFAULT 'participants',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.subscriptions (
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      principal_id UUID NOT NULL REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      target_kind TEXT NOT NULL,
      target_id TEXT NOT NULL,
      level TEXT NOT NULL CHECK (level IN ('none','mentions','participating','all')),
      channels_json JSONB NOT NULL DEFAULT '{"inApp":true}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (principal_id, target_kind, target_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.notifications (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      principal_id UUID NOT NULL REFERENCES work_flow.principals(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      preview TEXT NOT NULL DEFAULT '',
      target_kind TEXT NOT NULL,
      target_id TEXT NOT NULL,
      deep_link TEXT NOT NULL,
      source_event_id UUID,
      read_at TIMESTAMPTZ,
      dismissed_at TIMESTAMPTZ,
      snoozed_until TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.documents (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      workspace_id UUID NOT NULL REFERENCES work_flow.workspaces(id) ON DELETE CASCADE,
      folder_id UUID REFERENCES work_flow.folders(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      owner_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      active_version_id UUID,
      visibility TEXT NOT NULL DEFAULT 'workspace' CHECK (visibility IN ('private','workspace','organization')),
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived','trashed')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.document_versions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      document_id UUID NOT NULL REFERENCES work_flow.documents(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      editor_state_json JSONB NOT NULL,
      plain_text TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      author_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (document_id, version_number)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.item_relations (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      source_item_id UUID NOT NULL REFERENCES work_flow.items(id) ON DELETE CASCADE,
      source_column_id UUID REFERENCES work_flow.columns(id) ON DELETE SET NULL,
      target_item_id UUID REFERENCES work_flow.items(id) ON DELETE CASCADE,
      target_domain_type TEXT,
      target_entity_id TEXT,
      relation_type TEXT NOT NULL DEFAULT 'related',
      reverse_relation_id UUID REFERENCES work_flow.item_relations(id) ON DELETE SET NULL,
      rank TEXT NOT NULL,
      metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived')),
      created_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1,
      CHECK ((target_item_id IS NOT NULL)::integer + (target_domain_type IS NOT NULL AND target_entity_id IS NOT NULL)::integer = 1)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.relationship_suggestions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      item_id UUID NOT NULL REFERENCES work_flow.items(id) ON DELETE CASCADE,
      column_id UUID NOT NULL REFERENCES work_flow.columns(id) ON DELETE CASCADE,
      source_value_hash TEXT NOT NULL,
      source_value_json JSONB,
      candidate_kind TEXT NOT NULL CHECK (candidate_kind IN ('domain_object','work_flow_item')),
      candidate_domain_type TEXT NOT NULL DEFAULT '',
      candidate_entity_id TEXT NOT NULL,
      candidate_label TEXT NOT NULL,
      confidence NUMERIC(5,4) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
      evidence_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected','stale')),
      resulting_relation_id UUID REFERENCES work_flow.item_relations(id) ON DELETE SET NULL,
      reviewed_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_relationship_suggestion_identity_idx ON work_flow.relationship_suggestions (organization_id, item_id, column_id, candidate_kind, candidate_domain_type, candidate_entity_id, source_value_hash)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_relationship_suggestion_column_idx ON work_flow.relationship_suggestions (organization_id, board_id, column_id, status, confidence DESC)`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.assets (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      logical_name TEXT NOT NULL,
      owner_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      active_version_id UUID,
      classification TEXT NOT NULL DEFAULT 'internal',
      retention_class TEXT NOT NULL DEFAULT 'operational',
      legal_hold BOOLEAN NOT NULL DEFAULT FALSE,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived','trashed')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`ALTER TABLE work_flow.assets ADD COLUMN IF NOT EXISTS idempotency_key TEXT`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_assets_idempotency_idx ON work_flow.assets (organization_id, idempotency_key) WHERE idempotency_key IS NOT NULL`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.asset_versions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      asset_id UUID NOT NULL REFERENCES work_flow.assets(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      storage_provider TEXT NOT NULL,
      storage_key TEXT NOT NULL,
      source_url_encrypted TEXT,
      original_filename TEXT NOT NULL,
      content_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
      checksum_sha256 TEXT,
      scan_status TEXT NOT NULL DEFAULT 'pending' CHECK (scan_status IN ('pending','clean','quarantined','failed')),
      scan_details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      uploaded_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (asset_id, version_number),
      UNIQUE (organization_id, storage_provider, storage_key)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.asset_links (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      asset_id UUID NOT NULL REFERENCES work_flow.assets(id) ON DELETE CASCADE,
      asset_version_id UUID REFERENCES work_flow.asset_versions(id) ON DELETE SET NULL,
      target_kind TEXT NOT NULL CHECK (target_kind IN ('item','cell','update','document','form_submission','automation_run','domain_ref')),
      target_id TEXT NOT NULL,
      column_id UUID REFERENCES work_flow.columns(id) ON DELETE SET NULL,
      label TEXT NOT NULL DEFAULT '',
      rank TEXT NOT NULL,
      linked_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE work_flow.asset_links ADD COLUMN IF NOT EXISTS column_id UUID REFERENCES work_flow.columns(id) ON DELETE SET NULL`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.asset_annotations (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      asset_version_id UUID NOT NULL REFERENCES work_flow.asset_versions(id) ON DELETE CASCADE,
      author_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      annotation_type TEXT NOT NULL,
      geometry_json JSONB NOT NULL,
      body_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      state TEXT NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`
    DO $work_flow$
    BEGIN
      ALTER TABLE work_flow.assets ADD CONSTRAINT work_flow_assets_active_version_fk FOREIGN KEY (active_version_id) REFERENCES work_flow.asset_versions(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $work_flow$
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.dependencies (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      predecessor_item_id UUID NOT NULL REFERENCES work_flow.items(id) ON DELETE CASCADE,
      successor_item_id UUID NOT NULL REFERENCES work_flow.items(id) ON DELETE CASCADE,
      dependency_type TEXT NOT NULL DEFAULT 'finish_start' CHECK (dependency_type IN ('finish_start','start_start','finish_finish','start_finish')),
      lag_amount NUMERIC NOT NULL DEFAULT 0,
      lag_unit TEXT NOT NULL DEFAULT 'day' CHECK (lag_unit IN ('minute','hour','day','business_day','week')),
      calendar_policy_id UUID,
      locked BOOLEAN NOT NULL DEFAULT FALSE,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived')),
      created_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1,
      CHECK (predecessor_item_id <> successor_item_id),
      UNIQUE (predecessor_item_id, successor_item_id, dependency_type)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.formula_definitions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      column_id UUID NOT NULL REFERENCES work_flow.columns(id) ON DELETE CASCADE,
      schema_version_id UUID NOT NULL REFERENCES work_flow.board_schema_versions(id) ON DELETE CASCADE,
      expression TEXT NOT NULL,
      ast_json JSONB NOT NULL,
      result_type TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      locale TEXT NOT NULL DEFAULT 'en-US',
      precision INTEGER,
      definition_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('draft','valid','invalid','retired')),
      validation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (column_id, schema_version_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.computation_dependencies (
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      formula_id UUID NOT NULL REFERENCES work_flow.formula_definitions(id) ON DELETE CASCADE,
      source_kind TEXT NOT NULL CHECK (source_kind IN ('column','relation','rollup','formula')),
      source_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (formula_id, source_kind, source_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.computation_jobs (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      item_id UUID REFERENCES work_flow.items(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
      input_revision BIGINT,
      attempts INTEGER NOT NULL DEFAULT 0,
      available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ,
      error_json JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.calendar_policies (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      timezone TEXT NOT NULL,
      working_days SMALLINT[] NOT NULL DEFAULT ARRAY[1,2,3,4,5],
      work_start TIME NOT NULL DEFAULT '09:00',
      work_end TIME NOT NULL DEFAULT '17:00',
      holidays_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.forms (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID NOT NULL REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      owner_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      active_version_id UUID,
      state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','published','closed','archived')),
      opens_at TIMESTAMPTZ,
      closes_at TIMESTAMPTZ,
      response_limit INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1,
      UNIQUE (organization_id, slug)
    )
  `;
  await sql`ALTER TABLE work_flow.groups ADD COLUMN IF NOT EXISTS idempotency_key TEXT`;
  await sql`ALTER TABLE work_flow.forms ADD COLUMN IF NOT EXISTS idempotency_key TEXT`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_groups_idempotency_idx ON work_flow.groups (organization_id, board_id, idempotency_key) WHERE idempotency_key IS NOT NULL`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_forms_idempotency_idx ON work_flow.forms (organization_id, board_id, idempotency_key) WHERE idempotency_key IS NOT NULL`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.form_versions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      form_id UUID NOT NULL REFERENCES work_flow.forms(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('draft','published','retired')),
      schema_json JSONB NOT NULL,
      destination_json JSONB NOT NULL,
      presentation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      definition_hash TEXT NOT NULL,
      created_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      published_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (form_id, version_number)
    )
  `;
  await sql`
    DO $work_flow$
    BEGIN
      ALTER TABLE work_flow.forms ADD CONSTRAINT work_flow_forms_active_version_fk FOREIGN KEY (active_version_id) REFERENCES work_flow.form_versions(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $work_flow$
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.form_sessions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      form_id UUID NOT NULL REFERENCES work_flow.forms(id) ON DELETE CASCADE,
      form_version_id UUID NOT NULL REFERENCES work_flow.form_versions(id),
      resume_token_hash TEXT,
      answers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      completed_at TIMESTAMPTZ
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.form_submissions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      form_id UUID NOT NULL REFERENCES work_flow.forms(id) ON DELETE CASCADE,
      form_version_id UUID NOT NULL REFERENCES work_flow.form_versions(id),
      session_id UUID REFERENCES work_flow.form_sessions(id) ON DELETE SET NULL,
      item_id UUID REFERENCES work_flow.items(id) ON DELETE SET NULL,
      answers_json JSONB NOT NULL,
      submitter_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      submitter_fingerprint_hash TEXT,
      idempotency_key TEXT,
      status TEXT NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted','rejected','quarantined')),
      validation_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE work_flow.form_submissions ADD COLUMN IF NOT EXISTS idempotency_key TEXT`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_form_submission_idempotency_idx ON work_flow.form_submissions (organization_id, form_id, submitter_principal_id, idempotency_key) WHERE idempotency_key IS NOT NULL`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_anonymous_form_submission_idempotency_idx ON work_flow.form_submissions (organization_id, form_id, idempotency_key) WHERE submitter_principal_id IS NULL AND idempotency_key IS NOT NULL`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.form_analytics_events (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      form_id UUID NOT NULL REFERENCES work_flow.forms(id) ON DELETE CASCADE,
      form_version_id UUID REFERENCES work_flow.form_versions(id) ON DELETE SET NULL,
      session_id UUID REFERENCES work_flow.form_sessions(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      field_key TEXT,
      metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.automations (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID REFERENCES work_flow.boards(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      owner_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      active_version_id UUID,
      enabled BOOLEAN NOT NULL DEFAULT FALSE,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.automation_versions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      automation_id UUID NOT NULL REFERENCES work_flow.automations(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('draft','published','retired')),
      trigger_json JSONB NOT NULL,
      condition_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      steps_json JSONB NOT NULL,
      limits_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      definition_hash TEXT NOT NULL,
      created_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      published_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (automation_id, version_number)
    )
  `;
  await sql`
    DO $work_flow$
    BEGIN
      ALTER TABLE work_flow.automations ADD CONSTRAINT work_flow_automations_active_version_fk FOREIGN KEY (active_version_id) REFERENCES work_flow.automation_versions(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $work_flow$
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.executions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      automation_id UUID REFERENCES work_flow.automations(id) ON DELETE SET NULL,
      automation_version_id UUID REFERENCES work_flow.automation_versions(id) ON DELETE SET NULL,
      trigger_event_id UUID,
      actor_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      execution_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','waiting_approval','waiting_delay','succeeded','failed','cancelled','suppressed')),
      idempotency_key TEXT,
      input_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      output_json JSONB,
      error_json JSONB,
      correlation_id UUID NOT NULL,
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.step_executions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      execution_id UUID NOT NULL REFERENCES work_flow.executions(id) ON DELETE CASCADE,
      step_key TEXT NOT NULL,
      step_type TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      status TEXT NOT NULL,
      input_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      output_json JSONB,
      error_json JSONB,
      attempts INTEGER NOT NULL DEFAULT 0,
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ,
      UNIQUE (execution_id, step_key)
    )
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_execution_idempotency_idx ON work_flow.executions (organization_id, automation_id, idempotency_key) WHERE automation_id IS NOT NULL AND idempotency_key IS NOT NULL`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.approval_requests (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      execution_id UUID NOT NULL REFERENCES work_flow.executions(id) ON DELETE CASCADE,
      step_execution_id UUID REFERENCES work_flow.step_executions(id) ON DELETE CASCADE,
      approver_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      approver_team_id UUID REFERENCES work_flow.teams(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','cancelled')),
      prompt TEXT NOT NULL,
      decision_note TEXT,
      expires_at TIMESTAMPTZ,
      decided_at TIMESTAMPTZ,
      decided_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.integration_connections (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      name TEXT NOT NULL,
      owner_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      credential_ref TEXT NOT NULL,
      scopes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','degraded','revoked')),
      last_health_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.dashboards (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      workspace_id UUID NOT NULL REFERENCES work_flow.workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      owner_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      active_version_id UUID,
      visibility TEXT NOT NULL DEFAULT 'workspace',
      state TEXT NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.dashboard_versions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      dashboard_id UUID NOT NULL REFERENCES work_flow.dashboards(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      status TEXT NOT NULL,
      layout_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      filters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      definition_hash TEXT NOT NULL,
      created_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      published_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (dashboard_id, version_number)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.widgets (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      dashboard_id UUID NOT NULL REFERENCES work_flow.dashboards(id) ON DELETE CASCADE,
      stable_key TEXT NOT NULL,
      active_version_id UUID,
      rank TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (dashboard_id, stable_key)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.widget_versions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      widget_id UUID NOT NULL REFERENCES work_flow.widgets(id) ON DELETE CASCADE,
      dashboard_version_id UUID NOT NULL REFERENCES work_flow.dashboard_versions(id) ON DELETE CASCADE,
      widget_type TEXT NOT NULL,
      title TEXT NOT NULL,
      query_json JSONB NOT NULL,
      visualization_json JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (widget_id, dashboard_version_id)
    )
  `;
  await sql`
    DO $work_flow$
    BEGIN
      ALTER TABLE work_flow.dashboards ADD CONSTRAINT work_flow_dashboards_active_version_fk FOREIGN KEY (active_version_id) REFERENCES work_flow.dashboard_versions(id) ON DELETE SET NULL;
      ALTER TABLE work_flow.widgets ADD CONSTRAINT work_flow_widgets_active_version_fk FOREIGN KEY (active_version_id) REFERENCES work_flow.widget_versions(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $work_flow$
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.templates (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      template_kind TEXT NOT NULL,
      owner_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      active_version_id UUID,
      state TEXT NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revision BIGINT NOT NULL DEFAULT 1
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.template_versions (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      template_id UUID NOT NULL REFERENCES work_flow.templates(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      status TEXT NOT NULL,
      package_json JSONB NOT NULL,
      compatibility_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      definition_hash TEXT NOT NULL,
      created_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      published_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (template_id, version_number)
    )
  `;
  await sql`
    DO $work_flow$
    BEGIN
      ALTER TABLE work_flow.templates ADD CONSTRAINT work_flow_templates_active_version_fk FOREIGN KEY (active_version_id) REFERENCES work_flow.template_versions(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $work_flow$
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.import_jobs (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      board_id UUID REFERENCES work_flow.boards(id) ON DELETE SET NULL,
      source_kind TEXT NOT NULL,
      source_asset_id UUID,
      requested_by_principal_id UUID REFERENCES work_flow.principals(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      mapping_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      options_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      result_json JSONB,
      error_json JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ
    )
  `;
  await sql`ALTER TABLE work_flow.import_jobs ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0`;
  await sql`ALTER TABLE work_flow.import_jobs ADD COLUMN IF NOT EXISTS available_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`;
  await sql`ALTER TABLE work_flow.import_jobs ADD COLUMN IF NOT EXISTS leased_at TIMESTAMPTZ`;
  await sql`ALTER TABLE work_flow.import_jobs ADD COLUMN IF NOT EXISTS lease_owner TEXT`;
  await sql`ALTER TABLE work_flow.import_jobs ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ`;
  await sql`ALTER TABLE work_flow.import_jobs ADD COLUMN IF NOT EXISTS cancel_requested_at TIMESTAMPTZ`;
  await sql`ALTER TABLE work_flow.import_jobs ADD COLUMN IF NOT EXISTS rolled_back_at TIMESTAMPTZ`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.import_records (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      import_job_id UUID NOT NULL REFERENCES work_flow.import_jobs(id) ON DELETE CASCADE,
      source_record_key TEXT NOT NULL,
      source_payload_json JSONB NOT NULL,
      destination_item_id UUID REFERENCES work_flow.items(id) ON DELETE SET NULL,
      status TEXT NOT NULL,
      warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      error_json JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (import_job_id, source_record_key)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.migration_identity_map (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      source_system TEXT NOT NULL,
      source_scope TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      source_id TEXT NOT NULL,
      destination_kind TEXT NOT NULL,
      destination_id TEXT NOT NULL,
      first_import_job_id UUID REFERENCES work_flow.import_jobs(id) ON DELETE SET NULL,
      last_import_job_id UUID REFERENCES work_flow.import_jobs(id) ON DELETE SET NULL,
      source_revision TEXT,
      content_hash TEXT,
      state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','missing','deleted','conflict')),
      metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (organization_id, source_system, source_scope, source_kind, source_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.import_checkpoints (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      import_job_id UUID NOT NULL REFERENCES work_flow.import_jobs(id) ON DELETE CASCADE,
      phase TEXT NOT NULL,
      cursor_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      counters_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','completed','failed')),
      error_json JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (import_job_id, phase)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS work_flow.import_reconciliation (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES work_flow.organizations(id) ON DELETE CASCADE,
      import_job_id UUID NOT NULL REFERENCES work_flow.import_jobs(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      source_key TEXT NOT NULL,
      destination_kind TEXT,
      destination_id TEXT,
      outcome TEXT NOT NULL CHECK (outcome IN ('exact','transformed','preserved','skipped','unresolved','failed')),
      severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','error')),
      details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (import_job_id, category, source_key)
    )
  `;
  await sql`
    DO $work_flow$
    BEGIN
      ALTER TABLE work_flow.documents ADD CONSTRAINT work_flow_documents_active_version_fk FOREIGN KEY (active_version_id) REFERENCES work_flow.document_versions(id) ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $work_flow$
  `;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_boards_workspace_rank_idx ON work_flow.boards (workspace_id, state, rank)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_groups_board_rank_idx ON work_flow.groups (board_id, state, rank)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_items_board_group_rank_idx ON work_flow.items (board_id, group_id, state, rank)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_items_board_state_created_idx ON work_flow.items (board_id, state, created_at DESC, id DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_items_parent_rank_idx ON work_flow.items (parent_item_id, rank)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_domain_refs_entity_idx ON work_flow.item_domain_refs (organization_id, domain_type, entity_id)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_bindings_board_idx ON work_flow.field_bindings (board_id, domain_type)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_cell_history_item_idx ON work_flow.cell_value_history (item_id, created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_views_board_rank_idx ON work_flow.views (board_id, state, rank)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_grants_resource_idx ON work_flow.grants (organization_id, resource_type, resource_id, principal_id)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_threads_target_idx ON work_flow.threads (organization_id, target_kind, target_id, updated_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_updates_thread_idx ON work_flow.updates (thread_id, created_at)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_notifications_principal_idx ON work_flow.notifications (principal_id, dismissed_at, read_at, created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_relations_source_idx ON work_flow.item_relations (source_item_id, state, rank)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_asset_links_target_idx ON work_flow.asset_links (organization_id, target_kind, target_id, state)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_relations_target_idx ON work_flow.item_relations (target_item_id) WHERE target_item_id IS NOT NULL`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_dependencies_board_idx ON work_flow.dependencies (board_id, state, predecessor_item_id, successor_item_id)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_computation_jobs_queue_idx ON work_flow.computation_jobs (status, available_at) WHERE status = 'queued'`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_execution_idempotency_idx ON work_flow.executions (organization_id, automation_id, idempotency_key) WHERE idempotency_key IS NOT NULL`;
  await sql`
    CREATE OR REPLACE FUNCTION work_flow.query_item_value(target_item work_flow.items, field_id TEXT)
    RETURNS JSONB LANGUAGE plpgsql STABLE AS $work_flow$
    DECLARE result JSONB;
    BEGIN
      CASE field_id
        WHEN 'item.id' THEN RETURN to_jsonb(target_item.id::text);
        WHEN 'item.name' THEN RETURN to_jsonb(target_item.name);
        WHEN 'item.groupId' THEN RETURN to_jsonb(target_item.group_id::text);
        WHEN 'item.parentItemId' THEN RETURN to_jsonb(target_item.parent_item_id::text);
        WHEN 'item.state' THEN RETURN to_jsonb(target_item.state);
        WHEN 'item.createdAt' THEN RETURN to_jsonb(target_item.created_at);
        WHEN 'item.updatedAt' THEN RETURN to_jsonb(target_item.updated_at);
        ELSE
          SELECT cell.structured_value_json INTO result FROM work_flow.cell_values cell
          WHERE cell.item_id = target_item.id AND cell.column_id::text = field_id LIMIT 1;
          RETURN result;
      END CASE;
    END $work_flow$
  `;
  await sql`
    CREATE OR REPLACE FUNCTION work_flow.query_item_matches(target_item work_flow.items, node JSONB)
    RETURNS BOOLEAN LANGUAGE plpgsql STABLE AS $work_flow$
    DECLARE
      operation TEXT;
      field_id TEXT;
      null_mode TEXT;
      actual JSONB;
      expected JSONB;
      child JSONB;
      matched BOOLEAN;
      actual_text TEXT;
      expected_text TEXT;
    BEGIN
      IF node IS NULL OR node = 'null'::jsonb THEN RETURN TRUE; END IF;
      operation := node->>'op';
      IF operation = 'and' THEN
        FOR child IN SELECT value FROM jsonb_array_elements(node->'children') LOOP
          IF NOT work_flow.query_item_matches(target_item, child) THEN RETURN FALSE; END IF;
        END LOOP;
        RETURN TRUE;
      ELSIF operation = 'or' THEN
        FOR child IN SELECT value FROM jsonb_array_elements(node->'children') LOOP
          IF work_flow.query_item_matches(target_item, child) THEN RETURN TRUE; END IF;
        END LOOP;
        RETURN FALSE;
      ELSIF operation = 'not' THEN
        RETURN NOT work_flow.query_item_matches(target_item, node->'children'->0);
      END IF;
      field_id := node->>'fieldId';
      null_mode := COALESCE(node->>'nulls', 'exclude');
      actual := work_flow.query_item_value(target_item, field_id);
      expected := node->'value';
      IF actual IS NULL OR actual = 'null'::jsonb OR actual = '""'::jsonb OR actual = '[]'::jsonb THEN
        IF operation = 'isEmpty' THEN RETURN TRUE; END IF;
        IF operation = 'isNotEmpty' THEN RETURN FALSE; END IF;
        RETURN null_mode = 'match';
      END IF;
      IF operation = 'isEmpty' THEN RETURN FALSE; END IF;
      IF operation = 'isNotEmpty' THEN RETURN TRUE; END IF;
      IF operation = 'eq' THEN RETURN actual = expected; END IF;
      IF operation = 'neq' THEN RETURN actual <> expected; END IF;
      IF operation = 'in' THEN RETURN EXISTS (SELECT 1 FROM jsonb_array_elements(expected) entry WHERE entry = actual); END IF;
      IF operation = 'notIn' THEN RETURN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(expected) entry WHERE entry = actual); END IF;
      actual_text := trim(both '"' from actual::text);
      expected_text := trim(both '"' from expected::text);
      IF operation = 'contains' THEN RETURN position(lower(expected_text) in lower(actual_text)) > 0; END IF;
      IF operation = 'startsWith' THEN RETURN lower(actual_text) LIKE lower(expected_text) || '%'; END IF;
      IF operation = 'endsWith' THEN RETURN lower(actual_text) LIKE '%' || lower(expected_text); END IF;
      IF operation IN ('gt','after') THEN RETURN actual_text > expected_text; END IF;
      IF operation = 'gte' THEN RETURN actual_text >= expected_text; END IF;
      IF operation IN ('lt','before') THEN RETURN actual_text < expected_text; END IF;
      IF operation = 'lte' THEN RETURN actual_text <= expected_text; END IF;
      IF operation = 'between' THEN RETURN actual_text >= trim(both '"' from (expected->0)::text) AND actual_text <= trim(both '"' from (expected->1)::text); END IF;
      IF operation = 'overdue' THEN RETURN actual_text < CURRENT_DATE::text; END IF;
      RETURN FALSE;
    EXCEPTION WHEN OTHERS THEN
      RETURN FALSE;
    END $work_flow$
  `;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_outbox_pending_idx ON work_flow.outbox_events (published_at, available_at) WHERE published_at IS NULL`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS work_flow_import_jobs_idempotency_idx ON work_flow.import_jobs (organization_id, requested_by_principal_id, (options_json->>'idempotencyKey')) WHERE NULLIF(options_json->>'idempotencyKey', '') IS NOT NULL`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_migration_identity_destination_idx ON work_flow.migration_identity_map (organization_id, destination_kind, destination_id)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_import_reconciliation_outcome_idx ON work_flow.import_reconciliation (import_job_id, outcome, severity)`;
  await sql`ALTER TABLE work_flow.boards ADD COLUMN IF NOT EXISTS hierarchy_max_depth INTEGER NOT NULL DEFAULT 20`;
  await sql`
    DO $work_flow$
    BEGIN
      ALTER TABLE work_flow.boards ADD CONSTRAINT work_flow_boards_hierarchy_max_depth_check CHECK (hierarchy_max_depth BETWEEN 1 AND 100);
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $work_flow$
  `;
  await sql`
    DO $work_flow$
    DECLARE
      board_record RECORD;
      schema_id UUID;
      column_id UUID;
    BEGIN
      FOR board_record IN
        SELECT * FROM work_flow.boards WHERE active_schema_version_id IS NULL
      LOOP
        SELECT id INTO schema_id
        FROM work_flow.board_schema_versions
        WHERE board_id = board_record.id AND status = 'published'
        ORDER BY version_number DESC
        LIMIT 1;

        IF schema_id IS NULL THEN
          schema_id := gen_random_uuid();
          INSERT INTO work_flow.board_schema_versions (
            id, organization_id, board_id, version_number, status,
            change_summary, definition_hash, published_at, published_by_principal_id
          ) VALUES (
            schema_id, board_record.organization_id, board_record.id, 1, 'published',
            'Recovered initial board schema', '', NOW(), board_record.owner_principal_id
          );
        END IF;

        IF NOT EXISTS (SELECT 1 FROM work_flow.groups WHERE board_id = board_record.id) THEN
          INSERT INTO work_flow.groups (
            id, organization_id, board_id, title, color, rank
          ) VALUES (
            gen_random_uuid(), board_record.organization_id, board_record.id,
            'Items', '#64748B', '000000000000'
          );
        END IF;

        IF NOT EXISTS (SELECT 1 FROM work_flow.columns WHERE board_id = board_record.id) THEN
          column_id := gen_random_uuid();
          INSERT INTO work_flow.columns (
            id, organization_id, board_id, stable_key, created_in_schema_version
          ) VALUES (
            column_id, board_record.organization_id, board_record.id, 'name', schema_id
          );
          INSERT INTO work_flow.column_versions (
            id, organization_id, column_id, schema_version_id, label,
            field_type_key, rank, required, read_only
          ) VALUES (
            gen_random_uuid(), board_record.organization_id, column_id, schema_id,
            'Task', 'name', '000000000000', TRUE, TRUE
          );
        END IF;

        UPDATE work_flow.boards
        SET active_schema_version_id = schema_id, updated_at = NOW()
        WHERE id = board_record.id;
      END LOOP;
    END $work_flow$
  `;
  // Keep live freshness checks and recurring imports off growing history scans.
  await sql`CREATE INDEX IF NOT EXISTS work_flow_import_jobs_board_freshness_idx ON work_flow.import_jobs (organization_id, board_id, created_at DESC) WHERE source_kind IN ('monday','monday_check')`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_import_jobs_monday_baseline_idx ON work_flow.import_jobs (organization_id, (options_json->>'sourceBoardId'), finished_at DESC) WHERE source_kind = 'monday' AND status = 'completed'`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_import_jobs_pending_idx ON work_flow.import_jobs (available_at, created_at, id) WHERE source_kind = 'monday' AND status IN ('queued','retrying','running') AND cancel_requested_at IS NULL`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_audit_resource_time_idx ON work_flow.audit_events (organization_id, resource_type, resource_id, created_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_threads_board_live_idx ON work_flow.threads (organization_id, board_id, id)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_updates_thread_live_idx ON work_flow.updates (thread_id, updated_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_import_jobs_sync_queue_idx ON work_flow.import_jobs (available_at, created_at, id) WHERE source_kind IN ('monday','monday_history') AND status IN ('queued','retrying','running') AND cancel_requested_at IS NULL`;
  await sql`CREATE INDEX IF NOT EXISTS work_flow_import_jobs_history_freshness_idx ON work_flow.import_jobs (organization_id, board_id, created_at DESC) WHERE source_kind = 'monday_history'`;
  await sql`INSERT INTO work_flow.schema_versions (version) VALUES (${SCHEMA_VERSION}) ON CONFLICT (version) DO NOTHING`;
  return { version: SCHEMA_VERSION };
}

export const WORK_FLOW_PLATFORM_SCHEMA_VERSION = SCHEMA_VERSION;
