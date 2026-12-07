import {portalDatabaseUrl} from '@/lib/portal/database';
import "server-only";
import { createHash } from "node:crypto";
import { neon } from "@/lib/database";
import { timedSqlClient } from "@/lib/mobile/timing";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";
import { ensureCustomersSchema } from "@/lib/customers-store";
import { notifyActiveStaff } from "@/lib/staff-notifications";

import { leadTrades } from "@/lib/lead-trades";

const SCHEMA_KEY = "app_leads";
const SCHEMA_VERSION = 3;
const APP_LEAD_STATUSES = new Set(["new", "contacted", "solicitor", "out_of_scope", "spam_scam", "converted", "archived"]);
let client;
let schemaReadyPromise;

function sql() {
  if (client) return client;
  const url = portalDatabaseUrl();
  if (!url) throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
  client = timedSqlClient(neon(url));
  return client;
}

function deviceHash(deviceToken) {
  return createHash("sha256").update(`usatii-app-lead:v1:${String(deviceToken || "").trim()}`).digest("hex");
}

function mapLead(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    status: row.status,
    name: row.name,
    email: row.email || "",
    phone: row.phone || "",
    phoneType: row.phone_type || "Mobile",
    description: row.description || "",
    jobName: row.job_name,
    organization: row.organization || "USATII",
    assignee: row.assignee || "Software",
    source: row.source || "USATII App",
    jobType: row.job_type,
    jobTypes: leadTrades({ jobTypes: row.job_types, jobType: row.job_type }),
    labels: row.labels_json || [],
    address1: row.address_1 || "",
    address2: row.address_2 || "",
    city: row.city || "",
    state: row.state || "",
    postalCode: row.postal_code || "",
    country: row.country || "United States",
    customerSameAddress: Boolean(row.customer_same_address),
    customerAddress: row.customer_address || {},
    projectTypes: row.project_types || [],
    timeline: row.timeline || "",
    budget: row.budget || "",
    details: row.details || "",
    customerId: row.customer_id ? String(row.customer_id) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function ensureAppLeadsSchema() {
  if (schemaReadyPromise) return schemaReadyPromise;
  schemaReadyPromise = (async () => {
    await ensureCustomersSchema();
    const q = sql();
    if (await isRuntimeSchemaCurrent(q, SCHEMA_KEY, SCHEMA_VERSION)) return;
    await q`CREATE TABLE IF NOT EXISTS app_leads (
      id BIGSERIAL PRIMARY KEY,
      device_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'new',
      name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      phone_type TEXT NOT NULL DEFAULT 'Mobile',
      description TEXT NOT NULL DEFAULT '',
      job_name TEXT NOT NULL,
      organization TEXT NOT NULL DEFAULT 'USATII',
      assignee TEXT NOT NULL DEFAULT 'Software',
      source TEXT NOT NULL DEFAULT 'USATII App',
      job_type TEXT NOT NULL,
      labels_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      address_1 TEXT,
      address_2 TEXT,
      city TEXT,
      state TEXT,
      postal_code TEXT,
      country TEXT NOT NULL DEFAULT 'United States',
      customer_same_address BOOLEAN NOT NULL DEFAULT TRUE,
      customer_address JSONB NOT NULL DEFAULT '{}'::jsonb,
      project_types JSONB NOT NULL DEFAULT '[]'::jsonb,
      timeline TEXT NOT NULL DEFAULT '',
      budget TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
      first_contacted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await q`ALTER TABLE app_leads ADD COLUMN IF NOT EXISTS job_types JSONB NOT NULL DEFAULT '[]'::jsonb`;
    await q`UPDATE app_leads SET job_types=jsonb_build_array(job_type) WHERE job_types='[]'::jsonb`;
    await q`ALTER TABLE app_leads ADD COLUMN IF NOT EXISTS first_contacted_at TIMESTAMPTZ`;
    await q`UPDATE app_leads SET first_contacted_at=updated_at WHERE first_contacted_at IS NULL AND status IN ('contacted','converted')`;
    await q`CREATE INDEX IF NOT EXISTS app_leads_status_created_idx ON app_leads(status, created_at DESC)`;
    await markRuntimeSchemaCurrent(q, SCHEMA_KEY, SCHEMA_VERSION);
  })();
  try { await schemaReadyPromise; } catch (error) { schemaReadyPromise = null; throw error; }
}

export async function createAppLead(payload) {
  await ensureAppLeadsSchema();
  const hash = deviceHash(payload.deviceToken);
  const rows = await sql()`INSERT INTO app_leads(
    device_hash,status,name,email,phone,phone_type,description,job_name,organization,assignee,source,job_type,job_types,labels_json,
    address_1,address_2,city,state,postal_code,country,customer_same_address,customer_address,project_types,timeline,budget,details
  ) VALUES(
    ${hash},'new',${payload.name},${payload.email || null},${payload.phone || null},${payload.phoneType},${payload.description},${payload.jobName},
    ${payload.organization},${payload.assignee},${payload.source},${leadTrades(payload)[0]},${JSON.stringify(leadTrades(payload))}::jsonb,${JSON.stringify(payload.labels)}::jsonb,
    ${payload.address1 || null},${payload.address2 || null},${payload.city || null},${payload.state || null},${payload.postalCode || null},${payload.country},
    ${payload.customerSameAddress},${JSON.stringify(payload.customerAddress)}::jsonb,${JSON.stringify(payload.projectTypes)}::jsonb,
    ${payload.timeline},${payload.budget},${payload.details}
  ) ON CONFLICT(device_hash) DO NOTHING RETURNING *`;
  if (!rows[0]) {
    const error = new Error("This device has already submitted an app lead.");
    error.code = "DEVICE_LIMIT";
    throw error;
  }
  const lead = mapLead(rows[0]);
  await notifyActiveStaff({
    eventType: "lead_contact_request",
    summary: `${lead.name} requested contact about ${lead.jobName}.`,
    fieldDiff: { leadId: lead.id, source: lead.source },
    dedupeKey: `lead_contact_request:app-lead:${lead.id}`,
  });
  return lead;
}

export async function listAppLeads({ status = "", query = "", limit = 200 } = {}) {
  await ensureAppLeadsSchema();
  const normalizedStatus = APP_LEAD_STATUSES.has(status) ? status : null;
  const search = String(query || "").trim().slice(0, 180);
  const pattern = search ? `%${search}%` : null;
  const rows = await sql()`SELECT * FROM app_leads WHERE (${normalizedStatus}::text IS NULL OR status=${normalizedStatus}) AND (${pattern}::text IS NULL OR CONCAT_WS(' ', name, job_name, email, phone, source) ILIKE ${pattern}) ORDER BY created_at DESC LIMIT ${Math.min(251, Math.max(1, Number(limit) || 200))}`;
  return rows.map(mapLead);
}

export async function updateAppLeadStatus(id, status) {
  await ensureAppLeadsSchema();
  if (!APP_LEAD_STATUSES.has(status)) throw Object.assign(new Error("Invalid app lead status."), { code: "VALIDATION" });
  const rows = await sql()`UPDATE app_leads SET status=${status},first_contacted_at=CASE WHEN ${status} IN ('contacted','converted') THEN COALESCE(first_contacted_at,NOW()) ELSE first_contacted_at END,updated_at=NOW() WHERE id=${id} RETURNING *`;
  return mapLead(rows[0]);
}

export async function getAppLead(id) {
  await ensureAppLeadsSchema();
  const rows = await sql()`SELECT * FROM app_leads WHERE id=${id} LIMIT 1`;
  return mapLead(rows[0]);
}

export async function markAppLeadConverted(id, customerId) {
  await ensureAppLeadsSchema();
  const rows = await sql()`UPDATE app_leads SET status='converted',customer_id=${customerId},first_contacted_at=COALESCE(first_contacted_at,NOW()),updated_at=NOW() WHERE id=${id} AND customer_id IS NULL RETURNING *`;
  return mapLead(rows[0]);
}

export function appLeadToCustomerPayload(lead) {
  return {
    name: lead.name, email: lead.email, phone: lead.phone, phoneType: lead.phoneType,
    description: lead.description || lead.details, jobName: lead.jobName, status: "Lead",
    organization: lead.organization, assignee: lead.assignee, source: lead.source, jobType: leadTrades(lead).join(", "),
    labels: lead.labels, address1: lead.address1, address2: lead.address2, city: lead.city,
    state: lead.state, postalCode: lead.postalCode, country: lead.country,
    customerSameAddress: lead.customerSameAddress, customerAddress: lead.customerAddress,
  };
}
