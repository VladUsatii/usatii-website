import "server-only";

import { randomBytes } from "node:crypto";
import { neon } from "@/lib/database";
import { buildInventoryBarcodeValue, buildInventoryProjectCode, parseInventoryUnitBarcode } from "@/lib/inventory-barcodes";
import { fetchMondayInventoryProject, fetchMondayInventoryProjectsFromBoard } from "@/lib/monday-inventory";
import { timedSqlClient } from "@/lib/mobile/timing";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";
import {
  buildInventoryCountSummary,
  formatInventoryProjectName,
  INVENTORY_EVENT_LABELS,
  INVENTORY_EVENT_STATUS_AFTER,
  normalizeInventoryEventType,
  normalizeInventoryStatus,
} from "@/lib/inventory-shared";
import { ensureStaffSchema, findStaffUserById } from "@/lib/staff-users";

let inventorySchemaReady = false;
let inventorySchemaReadyPromise = null;
let sqlClient = null;
let mondayInventorySyncPromise = null;

const INVENTORY_SCHEMA_LOCK_KEY = 7324102;
// Bump whenever this function's DDL changes.
const INVENTORY_SCHEMA_VERSION = 2;

function getSqlClient() {
  if (sqlClient) return sqlClient;

  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
  }

  sqlClient = timedSqlClient(neon(databaseUrl));
  return sqlClient;
}

function isBigIntId(value) {
  return /^\d+$/.test(String(value || "").trim());
}

function toNullableTrimmed(value, { max = 2000 } = {}) {
  const normalized = String(value || "").trim();
  if (!normalized) return null;
  return normalized.slice(0, max);
}

function toPositiveInteger(value, fallback = 1) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const rounded = Math.trunc(parsed);
  return rounded > 0 ? rounded : fallback;
}

function toSafeArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function toSafeObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    if (typeof value === "string") {
      try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    }
    return {};
  }

  return value;
}

function createInventoryError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function sanitizeAttachment(entry) {
  const url = String(entry?.url || "").trim();
  if (!url) return null;

  return {
    url,
    pathname: String(entry?.pathname || "").trim() || null,
    contentType: String(entry?.contentType || "").trim() || "application/octet-stream",
    name: String(entry?.name || "").trim() || "attachment",
    size: Number(entry?.size || 0) || 0,
    uploadedAt: String(entry?.uploadedAt || "").trim() || new Date().toISOString(),
  };
}

function sanitizeAttachments(items) {
  return toSafeArray(items).map(sanitizeAttachment).filter(Boolean);
}

function mapProject(row) {
  if (!row) return null;

  const counts = buildInventoryCountSummary({
    totalItems: row.total_items,
    pendingCount: row.pending_count,
    checkedInCount: row.checked_in_count,
    checkedOutCount: row.checked_out_count,
    overstockCount: row.overstock_count,
    returnPendingCount: row.return_pending_count,
    damagedCount: row.damaged_count,
    wrongItemCount: row.wrong_item_count,
  });

  return {
    id: String(row.id),
    projectCode: row.project_code,
    poNumber: row.po_number,
    homeownerLastName: row.homeowner_last_name,
    projectType: row.project_type || null,
    notes: row.notes || null,
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    updatedByUserId: row.updated_by_user_id ? String(row.updated_by_user_id) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastActivityAt: row.last_activity_at || row.updated_at || row.created_at,
    active: row.source_active !== false,
    source: row.source_system
      ? {
          system: row.source_system,
          sourceId: row.source_id || null,
          parentSourceId: row.source_parent_id || null,
          boardId: row.source_board_id || null,
          lastSyncedAt: row.source_last_synced_at || null,
          data: toSafeObject(row.source_data_json),
        }
      : null,
    displayName: formatInventoryProjectName({
      poNumber: row.po_number,
      homeownerLastName: row.homeowner_last_name,
      projectCode: row.project_code,
    }),
    counts,
  };
}

function mapItem(row) {
  if (!row) return null;

  return {
    id: String(row.id),
    projectId: String(row.project_id),
    projectName: row.project_name || null,
    sku: row.sku || null,
    itemName: row.item_name,
    quantity: toPositiveInteger(row.quantity, 1),
    unitNumber: row.unit_number ? Number(row.unit_number) : null,
    unitCount: row.unit_number ? toPositiveInteger(row.unit_count || row.quantity, 1) : null,
    category: row.category || null,
    supplierName: row.supplier_name || null,
    manufacturerName: row.manufacturer_name || null,
    notes: row.notes || null,
    currentStatus: normalizeInventoryStatus(row.current_status),
    barcodeValue: row.scanned_barcode_value || row.barcode_value,
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    updatedByUserId: row.updated_by_user_id ? String(row.updated_by_user_id) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    source: row.source_system
      ? {
          system: row.source_system,
          sourceId: row.source_id || null,
          parentSourceId: row.source_parent_id || null,
          boardId: row.source_board_id || null,
          lastSyncedAt: row.source_last_synced_at || null,
          data: toSafeObject(row.source_data_json),
        }
      : null,
  };
}

export async function listInventoryItems({ status = null, projectId = null, itemId = null, query = "", distinctItems = false, limit = 10_000 } = {}) {
  await ensureInventorySchema();
  const normalizedStatus = status ? normalizeInventoryStatus(status) : null;
  const normalizedProjectId = projectId && isBigIntId(projectId) ? String(projectId) : null;
  const normalizedItemId = itemId && isBigIntId(itemId) ? String(itemId) : null;
  const searchPattern = String(query || "").trim().slice(0, 180);
  const normalizedSearchPattern = searchPattern ? `%${searchPattern}%` : null;
  const normalizedLimit = Math.max(1, Math.min(10_000, Number(limit) || 10_000));
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      i.id, i.project_id, i.sku, i.item_name, 1 AS quantity, i.quantity AS unit_count, unit.unit_number, i.category,
      i.supplier_name, i.manufacturer_name, i.notes,
      COALESCE(latest_unit_event.status_after, unit_baseline.status_before, i.current_status) AS current_status,
      CASE WHEN i.quantity > 1 THEN CONCAT(i.barcode_value, '-U', LPAD(unit.unit_number::text, 3, '0')) ELSE i.barcode_value END AS barcode_value,
      i.source_system, i.source_id, i.source_parent_id,
      i.source_board_id, i.source_data_json, i.source_last_synced_at,
      i.created_by_user_id, i.updated_by_user_id, i.created_at, i.updated_at,
      COALESCE(NULLIF(CONCAT_WS(' / ',
        CASE WHEN p.po_number IS NOT NULL THEN CONCAT('PO ', p.po_number) END,
        p.homeowner_last_name
      ), ''), p.project_code, 'Inventory project') AS project_name
    FROM inventory_items i
    JOIN inventory_projects p ON p.id = i.project_id AND p.source_active = TRUE
    CROSS JOIN LATERAL generate_series(1, GREATEST(1, i.quantity)) AS unit(unit_number)
    LEFT JOIN LATERAL (
      SELECT e.status_after
      FROM inventory_item_events e
      WHERE e.item_id = i.id
        AND (
          e.metadata_json->>'unitNumber' = unit.unit_number::text
          OR (i.quantity = 1 AND e.metadata_json->>'unitNumber' IS NULL)
        )
        AND e.status_after IS NOT NULL
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT 1
    ) latest_unit_event ON TRUE
    LEFT JOIN LATERAL (
      SELECT e.status_before
      FROM inventory_item_events e
      WHERE e.item_id = i.id AND e.metadata_json->>'unitNumber' IS NOT NULL
      ORDER BY e.created_at ASC, e.id ASC
      LIMIT 1
    ) unit_baseline ON TRUE
    WHERE (${normalizedStatus}::text IS NULL OR COALESCE(latest_unit_event.status_after, unit_baseline.status_before, i.current_status) = ${normalizedStatus})
      AND (${normalizedProjectId}::bigint IS NULL OR i.project_id = ${normalizedProjectId}::bigint)
      AND (${normalizedItemId}::bigint IS NULL OR i.id = ${normalizedItemId}::bigint)
      AND (${normalizedSearchPattern}::text IS NULL OR CONCAT_WS(' ', i.item_name, i.sku, i.barcode_value, i.category, i.supplier_name, p.po_number, p.homeowner_last_name, p.project_code) ILIKE ${normalizedSearchPattern})
      AND (${Boolean(distinctItems)} = FALSE OR unit.unit_number = 1)
    ORDER BY i.updated_at DESC, i.created_at DESC, i.id DESC
    LIMIT ${normalizedLimit}
  `;
  return rows.map(mapItem).filter(Boolean);
}

function mapEvent(row) {
  if (!row) return null;

  return {
    id: String(row.id),
    projectId: String(row.project_id),
    itemId: row.item_id ? String(row.item_id) : null,
    eventType: row.event_type,
    activityLabel: row.activity_label || INVENTORY_EVENT_LABELS[row.event_type] || row.event_type,
    statusBefore: row.status_before ? normalizeInventoryStatus(row.status_before) : null,
    statusAfter: row.status_after ? normalizeInventoryStatus(row.status_after) : null,
    notes: row.notes || null,
    attachments: sanitizeAttachments(row.attachments_json),
    metadata: toSafeObject(row.metadata_json),
    actorUserId: row.actor_user_id ? String(row.actor_user_id) : null,
    actorName: row.actor_name || null,
    projectCode: row.project_code || null,
    projectName: formatInventoryProjectName({
      poNumber: row.po_number,
      homeownerLastName: row.homeowner_last_name,
      projectCode: row.project_code,
    }),
    itemName: row.item_name || null,
    barcodeValue: row.barcode_value || null,
    createdAt: row.created_at,
  };
}

async function resolveExistingActorUserId(actorUserId) {
  const normalizedActorUserId = String(actorUserId || "").trim();
  if (!normalizedActorUserId || !isBigIntId(normalizedActorUserId)) return null;

  const actor = await findStaffUserById(normalizedActorUserId);
  return actor?.id ? String(actor.id) : null;
}

async function generateUniqueProjectCode({ poNumber, homeownerLastName }) {
  const sql = getSqlClient();
  const baseCode = buildInventoryProjectCode({ poNumber, homeownerLastName });

  for (let suffix = 0; suffix < 100; suffix += 1) {
    const candidate = suffix === 0 ? baseCode : `${baseCode}-${suffix + 1}`;
    const rows = await sql`
      SELECT id
      FROM inventory_projects
      WHERE project_code = ${candidate}
      LIMIT 1
    `;
    if (!rows[0]?.id) {
      return candidate;
    }
  }

  return `${baseCode}-${Date.now().toString(36).toUpperCase()}`;
}

async function generateUniqueBarcode({ projectCode, sku, itemName }) {
  const sql = getSqlClient();

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const suffix = `${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString("hex").toUpperCase()}`;
    const candidate = buildInventoryBarcodeValue({
      projectCode,
      sku,
      itemName,
      uniqueSuffix: suffix,
    });

    const rows = await sql`
      SELECT id
      FROM inventory_items
      WHERE barcode_value = ${candidate}
      LIMIT 1
    `;
    if (!rows[0]?.id) {
      return candidate;
    }
  }

  return buildInventoryBarcodeValue({
    projectCode,
    sku,
    itemName,
    uniqueSuffix: randomBytes(6).toString("hex").toUpperCase(),
  });
}

async function insertInventoryEvent({
  projectId,
  itemId = null,
  actorUserId = null,
  eventType,
  activityLabel = null,
  statusBefore = null,
  statusAfter = null,
  notes = null,
  attachments = [],
  metadata = {},
} = {}) {
  const normalizedEventType = String(eventType || "").trim().toLowerCase();
  const normalizedNotes = toNullableTrimmed(notes, { max: 5000 });
  const sanitizedAttachments = sanitizeAttachments(attachments);
  const safeMetadata = toSafeObject(metadata);
  const sql = getSqlClient();

  const rows = await sql`
    INSERT INTO inventory_item_events (
      project_id,
      item_id,
      event_type,
      activity_label,
      status_before,
      status_after,
      notes,
      attachments_json,
      metadata_json,
      actor_user_id
    )
    VALUES (
      ${projectId},
      ${itemId},
      ${normalizedEventType},
      ${activityLabel || INVENTORY_EVENT_LABELS[normalizedEventType] || normalizedEventType},
      ${statusBefore},
      ${statusAfter},
      ${normalizedNotes},
      ${JSON.stringify(sanitizedAttachments)}::jsonb,
      ${JSON.stringify(safeMetadata)}::jsonb,
      ${actorUserId}
    )
    RETURNING id
  `;

  return rows[0]?.id ? String(rows[0].id) : null;
}

async function getProjectSummaryRow(projectId) {
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      p.id,
      p.project_code,
      p.po_number,
      p.homeowner_last_name,
      p.project_type,
      p.notes,
      p.source_system,
      p.source_id,
      p.source_parent_id,
      p.source_board_id,
      p.source_data_json,
      p.source_last_synced_at,
      p.source_active,
      p.created_by_user_id,
      p.updated_by_user_id,
      p.created_at,
      p.updated_at,
      COALESCE(stats.total_items, 0)::int AS total_items,
      COALESCE(stats.pending_count, 0)::int AS pending_count,
      COALESCE(stats.checked_in_count, 0)::int AS checked_in_count,
      COALESCE(stats.checked_out_count, 0)::int AS checked_out_count,
      COALESCE(stats.overstock_count, 0)::int AS overstock_count,
      COALESCE(stats.return_pending_count, 0)::int AS return_pending_count,
      COALESCE(stats.damaged_count, 0)::int AS damaged_count,
      COALESCE(stats.wrong_item_count, 0)::int AS wrong_item_count,
      COALESCE(activity.last_activity_at, p.updated_at, p.created_at) AS last_activity_at
    FROM inventory_projects p
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*)::int AS total_items,
        COUNT(*) FILTER (WHERE current_status = 'pending')::int AS pending_count,
        COUNT(*) FILTER (WHERE current_status = 'checked_in')::int AS checked_in_count,
        COUNT(*) FILTER (WHERE current_status = 'checked_out')::int AS checked_out_count,
        COUNT(*) FILTER (WHERE current_status = 'overstock')::int AS overstock_count,
        COUNT(*) FILTER (WHERE current_status = 'return_pending')::int AS return_pending_count,
        COUNT(*) FILTER (WHERE current_status = 'damaged')::int AS damaged_count,
        COUNT(*) FILTER (WHERE current_status = 'wrong_item')::int AS wrong_item_count
      FROM inventory_items i
      WHERE i.project_id = p.id
    ) stats ON TRUE
    LEFT JOIN LATERAL (
      SELECT MAX(created_at) AS last_activity_at
      FROM inventory_item_events e
      WHERE e.project_id = p.id
    ) activity ON TRUE
    WHERE p.id = ${projectId}
    LIMIT 1
  `;

  return rows[0] || null;
}

async function getInventoryItemRowById(itemId) {
  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      id,
      project_id,
      sku,
      item_name,
      quantity,
      category,
      supplier_name,
      manufacturer_name,
      notes,
      current_status,
      barcode_value,
      source_system,
      source_id,
      source_parent_id,
      source_board_id,
      source_data_json,
      source_last_synced_at,
      created_by_user_id,
      updated_by_user_id,
      created_at,
      updated_at,
      updated_at::text AS item_revision
    FROM inventory_items
    WHERE id = ${itemId}
    LIMIT 1
  `;

  return rows[0] || null;
}

async function getInventoryItemRowByBarcode(barcodeValue) {
  const sql = getSqlClient();
  const parsedBarcode = parseInventoryUnitBarcode(barcodeValue);
  const baseBarcode = parsedBarcode.barcodeValue;
  const unitNumber = parsedBarcode.unitNumber;
  const rows = await sql`
    SELECT
      id,
      project_id,
      sku,
      item_name,
      quantity,
      category,
      supplier_name,
      manufacturer_name,
      notes,
      current_status,
      barcode_value,
      source_system,
      source_id,
      source_parent_id,
      source_board_id,
      source_data_json,
      source_last_synced_at,
      created_by_user_id,
      updated_by_user_id,
      created_at,
      updated_at,
      ${unitNumber}::integer AS unit_number,
      ${unitNumber ? String(barcodeValue).toUpperCase() : null}::text AS scanned_barcode_value
    FROM inventory_items
    WHERE barcode_value = ${baseBarcode}
      AND (${unitNumber}::integer IS NULL OR ${unitNumber}::integer BETWEEN 1 AND quantity)
    LIMIT 1
  `;

  return rows[0] || null;
}

export async function getInventoryItemByBarcode({ barcodeValue } = {}) {
  const normalizedBarcodeValue = String(barcodeValue || "").trim().toUpperCase();
  if (!normalizedBarcodeValue) {
    throw createInventoryError("INVENTORY_INVALID_PAYLOAD", "QR code value is required.");
  }

  await ensureInventorySchema();

  const itemRow = await getInventoryItemRowByBarcode(normalizedBarcodeValue);
  if (!itemRow) {
    throw createInventoryError("INVENTORY_ITEM_NOT_FOUND", "Item was not found.");
  }

  return mapItem(itemRow);
}

async function getInventoryProjectRowBySource({ sourceSystem, sourceId } = {}) {
  const normalizedSourceSystem = String(sourceSystem || "").trim().toLowerCase();
  const normalizedSourceId = String(sourceId || "").trim();
  if (!normalizedSourceSystem || !normalizedSourceId) return null;

  const sql = getSqlClient();
  const rows = await sql`
    SELECT
      p.id,
      p.project_code,
      p.po_number,
      p.homeowner_last_name,
      p.project_type,
      p.notes,
      p.source_system,
      p.source_id,
      p.source_parent_id,
      p.source_board_id,
      p.source_data_json,
      p.source_last_synced_at,
      p.source_active,
      p.created_by_user_id,
      p.updated_by_user_id,
      p.created_at,
      p.updated_at,
      COALESCE(stats.total_items, 0)::int AS total_items,
      COALESCE(stats.pending_count, 0)::int AS pending_count,
      COALESCE(stats.checked_in_count, 0)::int AS checked_in_count,
      COALESCE(stats.checked_out_count, 0)::int AS checked_out_count,
      COALESCE(stats.overstock_count, 0)::int AS overstock_count,
      COALESCE(stats.return_pending_count, 0)::int AS return_pending_count,
      COALESCE(stats.damaged_count, 0)::int AS damaged_count,
      COALESCE(stats.wrong_item_count, 0)::int AS wrong_item_count,
      COALESCE(activity.last_activity_at, p.updated_at, p.created_at) AS last_activity_at
    FROM inventory_projects p
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*)::int AS total_items,
        COUNT(*) FILTER (WHERE current_status = 'pending')::int AS pending_count,
        COUNT(*) FILTER (WHERE current_status = 'checked_in')::int AS checked_in_count,
        COUNT(*) FILTER (WHERE current_status = 'checked_out')::int AS checked_out_count,
        COUNT(*) FILTER (WHERE current_status = 'overstock')::int AS overstock_count,
        COUNT(*) FILTER (WHERE current_status = 'return_pending')::int AS return_pending_count,
        COUNT(*) FILTER (WHERE current_status = 'damaged')::int AS damaged_count,
        COUNT(*) FILTER (WHERE current_status = 'wrong_item')::int AS wrong_item_count
      FROM inventory_items i
      WHERE i.project_id = p.id
    ) stats ON TRUE
    LEFT JOIN LATERAL (
      SELECT MAX(created_at) AS last_activity_at
      FROM inventory_item_events e
      WHERE e.project_id = p.id
    ) activity ON TRUE
    WHERE p.source_system = ${normalizedSourceSystem}
      AND p.source_id = ${normalizedSourceId}
    LIMIT 1
  `;

  return rows[0] || null;
}

async function getInventoryItemRowBySource({ sourceSystem, sourceId, sourceParentId = null } = {}) {
  const normalizedSourceSystem = String(sourceSystem || "").trim().toLowerCase();
  const normalizedSourceId = String(sourceId || "").trim();
  const normalizedSourceParentId = String(sourceParentId || "").trim();
  if (!normalizedSourceSystem || !normalizedSourceId) return null;

  const sql = getSqlClient();
  const rows = normalizedSourceParentId
    ? await sql`
        SELECT
          id,
          project_id,
          sku,
          item_name,
          quantity,
          category,
          supplier_name,
          manufacturer_name,
          notes,
          current_status,
          barcode_value,
          source_system,
          source_id,
          source_parent_id,
          source_board_id,
          source_data_json,
          source_last_synced_at,
          created_by_user_id,
          updated_by_user_id,
          created_at,
          updated_at
        FROM inventory_items
        WHERE source_system = ${normalizedSourceSystem}
          AND source_id = ${normalizedSourceId}
          AND source_parent_id = ${normalizedSourceParentId}
        LIMIT 1
      `
    : await sql`
        SELECT
          id,
          project_id,
          sku,
          item_name,
          quantity,
          category,
          supplier_name,
          manufacturer_name,
          notes,
          current_status,
          barcode_value,
          source_system,
          source_id,
          source_parent_id,
          source_board_id,
          source_data_json,
          source_last_synced_at,
          created_by_user_id,
          updated_by_user_id,
          created_at,
          updated_at
        FROM inventory_items
        WHERE source_system = ${normalizedSourceSystem}
          AND source_id = ${normalizedSourceId}
          AND source_parent_id IS NULL
        LIMIT 1
      `;

  return rows[0] || null;
}

export async function ensureInventorySchema() {
  if (inventorySchemaReady) return;
  if (inventorySchemaReadyPromise) {
    await inventorySchemaReadyPromise;
    return;
  }

  inventorySchemaReadyPromise = (async () => {
    const sql = getSqlClient();
    if (await isRuntimeSchemaCurrent(sql, "inventory", INVENTORY_SCHEMA_VERSION)) {
      inventorySchemaReady = true;
      return;
    }

    await ensureStaffSchema();

    await sql.transaction((txn) => [
      txn`SELECT pg_advisory_xact_lock(${INVENTORY_SCHEMA_LOCK_KEY})`,
      txn`
        CREATE TABLE IF NOT EXISTS inventory_projects (
          id BIGSERIAL PRIMARY KEY,
          project_code TEXT NOT NULL UNIQUE,
          po_number TEXT NOT NULL,
          homeowner_last_name TEXT NOT NULL,
          project_type TEXT NULL,
          notes TEXT NULL,
          source_system TEXT NULL,
          source_id TEXT NULL,
          source_parent_id TEXT NULL,
          source_board_id TEXT NULL,
          source_data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          source_last_synced_at TIMESTAMPTZ NULL,
          source_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
          updated_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`ALTER TABLE inventory_projects ADD COLUMN IF NOT EXISTS source_system TEXT`,
      txn`ALTER TABLE inventory_projects ADD COLUMN IF NOT EXISTS source_id TEXT`,
      txn`ALTER TABLE inventory_projects ADD COLUMN IF NOT EXISTS source_parent_id TEXT`,
      txn`ALTER TABLE inventory_projects ADD COLUMN IF NOT EXISTS source_board_id TEXT`,
      txn`ALTER TABLE inventory_projects ADD COLUMN IF NOT EXISTS source_data_json JSONB`,
      txn`ALTER TABLE inventory_projects ADD COLUMN IF NOT EXISTS source_last_synced_at TIMESTAMPTZ`,
      txn`ALTER TABLE inventory_projects ADD COLUMN IF NOT EXISTS source_active BOOLEAN NOT NULL DEFAULT TRUE`,
      txn`ALTER TABLE inventory_projects ALTER COLUMN source_data_json SET DEFAULT '{}'::jsonb`,
      txn`UPDATE inventory_projects SET source_data_json = '{}'::jsonb WHERE source_data_json IS NULL`,
      txn`
        CREATE TABLE IF NOT EXISTS inventory_items (
          id BIGSERIAL PRIMARY KEY,
          project_id BIGINT NOT NULL REFERENCES inventory_projects(id) ON DELETE CASCADE,
          sku TEXT NULL,
          item_name TEXT NOT NULL,
          quantity INTEGER NOT NULL DEFAULT 1,
          category TEXT NULL,
          supplier_name TEXT NULL,
          manufacturer_name TEXT NULL,
          notes TEXT NULL,
          current_status TEXT NOT NULL DEFAULT 'pending',
          barcode_value TEXT NOT NULL UNIQUE,
          source_system TEXT NULL,
          source_id TEXT NULL,
          source_parent_id TEXT NULL,
          source_board_id TEXT NULL,
          source_data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          source_last_synced_at TIMESTAMPTZ NULL,
          created_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
          updated_by_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS supplier_name TEXT`,
      txn`ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS manufacturer_name TEXT`,
      txn`ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS quantity INTEGER`,
      txn`ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS source_system TEXT`,
      txn`ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS source_id TEXT`,
      txn`ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS source_parent_id TEXT`,
      txn`ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS source_board_id TEXT`,
      txn`ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS source_data_json JSONB`,
      txn`ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS source_last_synced_at TIMESTAMPTZ`,
      txn`ALTER TABLE inventory_items ALTER COLUMN quantity SET DEFAULT 1`,
      txn`ALTER TABLE inventory_items ALTER COLUMN source_data_json SET DEFAULT '{}'::jsonb`,
      txn`UPDATE inventory_items SET quantity = 1 WHERE quantity IS NULL OR quantity < 1`,
      txn`UPDATE inventory_items SET source_data_json = '{}'::jsonb WHERE source_data_json IS NULL`,
      txn`
        CREATE TABLE IF NOT EXISTS inventory_item_events (
          id BIGSERIAL PRIMARY KEY,
          project_id BIGINT NOT NULL REFERENCES inventory_projects(id) ON DELETE CASCADE,
          item_id BIGINT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
          event_type TEXT NOT NULL,
          activity_label TEXT NULL,
          status_before TEXT NULL,
          status_after TEXT NULL,
          notes TEXT NULL,
          attachments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          actor_user_id BIGINT NULL REFERENCES portal_users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`ALTER TABLE inventory_item_events ADD COLUMN IF NOT EXISTS activity_label TEXT`,
      txn`ALTER TABLE inventory_item_events ADD COLUMN IF NOT EXISTS attachments_json JSONB`,
      txn`ALTER TABLE inventory_item_events ADD COLUMN IF NOT EXISTS metadata_json JSONB`,
      txn`UPDATE inventory_item_events SET attachments_json = '[]'::jsonb WHERE attachments_json IS NULL`,
      txn`UPDATE inventory_item_events SET metadata_json = '{}'::jsonb WHERE metadata_json IS NULL`,
      txn`
        CREATE INDEX IF NOT EXISTS inventory_projects_activity_idx
        ON inventory_projects (updated_at DESC, created_at DESC)
      `,
      txn`
        CREATE UNIQUE INDEX IF NOT EXISTS inventory_projects_source_unique_idx
        ON inventory_projects (source_system, source_id)
        WHERE source_system IS NOT NULL AND source_id IS NOT NULL
      `,
      txn`
        CREATE INDEX IF NOT EXISTS inventory_items_project_status_idx
        ON inventory_items (project_id, current_status, updated_at DESC)
      `,
      txn`
        CREATE INDEX IF NOT EXISTS inventory_items_barcode_idx
        ON inventory_items (barcode_value)
      `,
      txn`DROP INDEX IF EXISTS inventory_items_source_unique_idx`,
      txn`
        CREATE UNIQUE INDEX IF NOT EXISTS inventory_items_source_parent_unique_idx
        ON inventory_items (source_system, source_parent_id, source_id)
        WHERE source_system IS NOT NULL AND source_parent_id IS NOT NULL AND source_id IS NOT NULL
      `,
      txn`
        CREATE UNIQUE INDEX IF NOT EXISTS inventory_items_source_root_unique_idx
        ON inventory_items (source_system, source_id)
        WHERE source_system IS NOT NULL AND source_parent_id IS NULL AND source_id IS NOT NULL
      `,
      txn`
        CREATE INDEX IF NOT EXISTS inventory_items_source_parent_idx
        ON inventory_items (source_parent_id)
        WHERE source_parent_id IS NOT NULL
      `,
      txn`
        CREATE INDEX IF NOT EXISTS inventory_item_events_project_created_idx
        ON inventory_item_events (project_id, created_at DESC)
      `,
      txn`
        CREATE INDEX IF NOT EXISTS inventory_item_events_item_created_idx
        ON inventory_item_events (item_id, created_at DESC)
      `,
    ]);

    await markRuntimeSchemaCurrent(sql, "inventory", INVENTORY_SCHEMA_VERSION);
    inventorySchemaReady = true;
  })().catch((error) => {
    inventorySchemaReadyPromise = null;
    throw error;
  });

  await inventorySchemaReadyPromise;
}

export async function listInventoryProjects({ query = "", limit = 200 } = {}) {
  await ensureInventorySchema();

  const sql = getSqlClient();
  const normalizedLimit = Math.max(1, Math.min(10_000, Number(limit) || 200));
  const search = String(query || "").trim().slice(0, 180);
  const searchPattern = search ? `%${search}%` : null;
  const rows = await sql`
    SELECT
      p.id,
      p.project_code,
      p.po_number,
      p.homeowner_last_name,
      p.project_type,
      p.notes,
      p.source_system,
      p.source_id,
      p.source_parent_id,
      p.source_board_id,
      CASE
        WHEN p.source_system IS NULL THEN '{}'::jsonb
        ELSE jsonb_build_object(
          'group', p.source_data_json->'group',
          'board', p.source_data_json->'board',
          'url', p.source_data_json->'url',
          'fields', COALESCE((
            SELECT jsonb_agg(field)
            FROM jsonb_array_elements(COALESCE(p.source_data_json->'fields', '[]'::jsonb)) AS field
            WHERE regexp_replace(LOWER(COALESCE(field->>'key', field->>'title', '')), '[^a-z0-9]', '', 'g')
              IN ('jobstatus', 'status')
          ), '[]'::jsonb)
        )
      END AS source_data_json,
      p.source_last_synced_at,
      p.source_active,
      p.created_by_user_id,
      p.updated_by_user_id,
      p.created_at,
      p.updated_at,
      COALESCE(stats.total_items, 0)::int AS total_items,
      COALESCE(stats.pending_count, 0)::int AS pending_count,
      COALESCE(stats.checked_in_count, 0)::int AS checked_in_count,
      COALESCE(stats.checked_out_count, 0)::int AS checked_out_count,
      COALESCE(stats.overstock_count, 0)::int AS overstock_count,
      COALESCE(stats.return_pending_count, 0)::int AS return_pending_count,
      COALESCE(stats.damaged_count, 0)::int AS damaged_count,
      COALESCE(stats.wrong_item_count, 0)::int AS wrong_item_count,
      COALESCE(activity.last_activity_at, p.updated_at, p.created_at) AS last_activity_at
    FROM inventory_projects p
    LEFT JOIN LATERAL (
      SELECT
        COUNT(*)::int AS total_items,
        COUNT(*) FILTER (WHERE current_status = 'pending')::int AS pending_count,
        COUNT(*) FILTER (WHERE current_status = 'checked_in')::int AS checked_in_count,
        COUNT(*) FILTER (WHERE current_status = 'checked_out')::int AS checked_out_count,
        COUNT(*) FILTER (WHERE current_status = 'overstock')::int AS overstock_count,
        COUNT(*) FILTER (WHERE current_status = 'return_pending')::int AS return_pending_count,
        COUNT(*) FILTER (WHERE current_status = 'damaged')::int AS damaged_count,
        COUNT(*) FILTER (WHERE current_status = 'wrong_item')::int AS wrong_item_count
      FROM inventory_items i
      WHERE i.project_id = p.id
    ) stats ON TRUE
    LEFT JOIN LATERAL (
      SELECT MAX(created_at) AS last_activity_at
      FROM inventory_item_events e
      WHERE e.project_id = p.id
    ) activity ON TRUE
    WHERE p.source_active = TRUE
      AND (${searchPattern}::text IS NULL OR CONCAT_WS(' ', p.project_code, p.po_number, p.homeowner_last_name, p.project_type) ILIKE ${searchPattern})
    ORDER BY COALESCE(activity.last_activity_at, p.updated_at, p.created_at) DESC, p.created_at DESC
    LIMIT ${normalizedLimit}
  `;

  return rows.map(mapProject);
}

export async function listInventoryRecentActivity({ limit = 16, projectId = null, eventId = null } = {}) {
  await ensureInventorySchema();

  const sql = getSqlClient();
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 16));
  const normalizedProjectId = projectId && isBigIntId(projectId) ? projectId : null;
  const normalizedEventId = eventId && isBigIntId(eventId) ? eventId : null;
  const rows = await sql`
    SELECT
      e.id,
      e.project_id,
      e.item_id,
      e.event_type,
      e.activity_label,
      e.status_before,
      e.status_after,
      e.notes,
      e.attachments_json,
      e.metadata_json,
      e.actor_user_id,
      e.created_at,
      u.email AS actor_name,
      p.project_code,
      p.po_number,
      p.homeowner_last_name,
      i.item_name,
      i.barcode_value
    FROM inventory_item_events e
    LEFT JOIN portal_users u ON u.id = e.actor_user_id
    LEFT JOIN inventory_projects p ON p.id = e.project_id
    LEFT JOIN inventory_items i ON i.id = e.item_id
    WHERE (${normalizedProjectId}::bigint IS NULL OR e.project_id = ${normalizedProjectId}::bigint)
      AND (${normalizedEventId}::bigint IS NULL OR e.id = ${normalizedEventId}::bigint)
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT ${normalizedLimit}
  `;

  return rows.map(mapEvent);
}

export async function getInventoryDashboardSnapshot() {
  await ensureInventorySchema();

  const [summary, projects, recentActivity, backlogItems, overstockItems] = await Promise.all([
    getInventoryDashboardSummary(),
    listInventoryProjects({ limit: 10_000 }),
    listInventoryRecentActivity({ limit: 18 }),
    listInventoryItems({ status: "pending" }),
    listInventoryItems({ status: "overstock" }),
  ]);

  return {
    summary,
    projects,
    recentActivity,
    priorityItems: {
      backlog: backlogItems,
      overstock: overstockItems,
    },
  };
}

export async function getInventoryFlaggedCount() {
  const summary = await getInventoryDashboardSummary();
  return summary.flaggedCount;
}

export async function getInventoryDashboardSummary() {
  await ensureInventorySchema();
  const sql = getSqlClient();
  const rows = await sql`
    WITH unit_state AS (
      SELECT
        i.project_id,
        COALESCE(latest_unit_event.status_after, unit_baseline.status_before, i.current_status) AS current_status
      FROM inventory_items i
      JOIN inventory_projects active_project ON active_project.id = i.project_id AND active_project.source_active = TRUE
      CROSS JOIN LATERAL generate_series(1, GREATEST(1, i.quantity)) AS unit(unit_number)
      LEFT JOIN LATERAL (
        SELECT e.status_after
        FROM inventory_item_events e
        WHERE e.item_id = i.id
          AND (e.metadata_json->>'unitNumber' = unit.unit_number::text OR (i.quantity = 1 AND e.metadata_json->>'unitNumber' IS NULL))
          AND e.status_after IS NOT NULL
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT 1
      ) latest_unit_event ON TRUE
      LEFT JOIN LATERAL (
        SELECT e.status_before
        FROM inventory_item_events e
        WHERE e.item_id = i.id AND e.metadata_json->>'unitNumber' IS NOT NULL
        ORDER BY e.created_at ASC, e.id ASC
        LIMIT 1
      ) unit_baseline ON TRUE
    )
    SELECT
      (SELECT COUNT(*)::integer FROM inventory_projects WHERE source_active = TRUE) AS active_projects,
      COUNT(*)::integer AS total_items,
      COUNT(*) FILTER (WHERE current_status = 'pending')::integer AS pending_count,
      COUNT(*) FILTER (WHERE current_status = 'checked_in')::integer AS checked_in_count,
      COUNT(*) FILTER (WHERE current_status = 'checked_out')::integer AS checked_out_count,
      COUNT(*) FILTER (WHERE current_status = 'overstock')::integer AS overstock_count,
      COUNT(*) FILTER (WHERE current_status = 'return_pending')::integer AS return_pending_count,
      COUNT(*) FILTER (WHERE current_status = 'damaged')::integer AS damaged_count,
      COUNT(*) FILTER (WHERE current_status = 'wrong_item')::integer AS wrong_item_count,
      (
        SELECT COUNT(*)::integer
        FROM inventory_projects p
        WHERE p.source_active = TRUE
          AND (NOT EXISTS (SELECT 1 FROM inventory_items empty_check WHERE empty_check.project_id = p.id)
          OR EXISTS (
            SELECT 1
            FROM unit_state incomplete
            WHERE incomplete.project_id = p.id
              AND incomplete.current_status IN ('pending', 'return_pending', 'damaged', 'wrong_item')
          ))
      ) AS incomplete_project_count
    FROM unit_state
  `;
  const row = rows[0] || {};
  const summary = {
    activeProjects: Number(row.active_projects || 0),
    totalItems: Number(row.total_items || 0),
    pendingCount: Number(row.pending_count || 0),
    checkedInCount: Number(row.checked_in_count || 0),
    checkedOutCount: Number(row.checked_out_count || 0),
    overstockCount: Number(row.overstock_count || 0),
    returnPendingCount: Number(row.return_pending_count || 0),
    damagedCount: Number(row.damaged_count || 0),
    wrongItemCount: Number(row.wrong_item_count || 0),
    incompleteProjectCount: Number(row.incomplete_project_count || 0),
  };
  summary.flaggedCount = summary.returnPendingCount + summary.damagedCount + summary.wrongItemCount;
  return summary;
}

export async function getInventoryProjectDetail({ projectId, activityLimit = 120 } = {}) {
  const normalizedProjectId = String(projectId || "").trim();
  if (!isBigIntId(normalizedProjectId)) {
    throw createInventoryError("INVENTORY_PROJECT_NOT_FOUND", "Project was not found.");
  }

  await ensureInventorySchema();

  const [projectRow, itemRows, activity] = await Promise.all([
    getProjectSummaryRow(normalizedProjectId),
    listInventoryItems({ projectId: normalizedProjectId }),
    listInventoryRecentActivity({ projectId: normalizedProjectId, limit: activityLimit }),
  ]);

  if (!projectRow) {
    throw createInventoryError("INVENTORY_PROJECT_NOT_FOUND", "Project was not found.");
  }

  return {
    project: mapProject(projectRow),
    items: itemRows,
    activity,
  };
}

export async function readInventoryItemForEdit(itemId) {
  if (!isBigIntId(itemId)) throw createInventoryError("INVENTORY_ITEM_NOT_FOUND", "Item was not found.");
  await ensureInventorySchema();
  const row = await getInventoryItemRowById(itemId);
  if (!row) throw createInventoryError("INVENTORY_ITEM_NOT_FOUND", "Item was not found.");
  return { item: mapItem(row), revision: row.item_revision };
}

export async function listInventoryProjectItemsPage({ projectId, cursor = "", limit = 100 } = {}) {
  const normalizedProjectId = String(projectId || "").trim();
  if (!isBigIntId(normalizedProjectId)) {
    throw createInventoryError("INVENTORY_PROJECT_NOT_FOUND", "Project was not found.");
  }

  await ensureInventorySchema();
  const sql = getSqlClient();
  const normalizedLimit = Math.max(1, Math.min(250, Number(limit) || 100));
  const cursorCandidate = String(cursor || "").trim();
  const normalizedCursor = isBigIntId(cursorCandidate) ? cursorCandidate : null;
  const rows = await sql`
    WITH project AS (
      SELECT id
      FROM inventory_projects
      WHERE id = ${normalizedProjectId}
    ), cursor_row AS (
      SELECT updated_at, created_at, id
      FROM inventory_items
      WHERE project_id = ${normalizedProjectId}
        AND id = ${normalizedCursor}::bigint
      LIMIT 1
    ), page AS (
      SELECT
        id,
        project_id,
        sku,
        item_name,
        quantity,
        category,
        supplier_name,
        manufacturer_name,
        notes,
        current_status,
        barcode_value,
        source_system,
        source_id,
        created_at,
        updated_at
      FROM inventory_items
      WHERE project_id = ${normalizedProjectId}
        AND (
          NOT EXISTS (SELECT 1 FROM cursor_row)
          OR (updated_at, created_at, id) < (SELECT updated_at, created_at, id FROM cursor_row)
        )
      ORDER BY updated_at DESC, created_at DESC, id DESC
      LIMIT ${normalizedLimit + 1}
    )
    SELECT
      EXISTS(SELECT 1 FROM project) AS project_exists,
      (SELECT COUNT(*)::integer FROM inventory_items WHERE project_id = ${normalizedProjectId}) AS total_count,
      COALESCE(
        (SELECT JSONB_AGG(TO_JSONB(page) ORDER BY updated_at DESC, created_at DESC, id DESC) FROM page),
        '[]'::jsonb
      ) AS page_items
  `;
  const result = rows[0] || {};
  if (!result.project_exists) {
    throw createInventoryError("INVENTORY_PROJECT_NOT_FOUND", "Project was not found.");
  }

  const mapped = (Array.isArray(result.page_items) ? result.page_items : []).map(mapItem).filter(Boolean);
  const hasMore = mapped.length > normalizedLimit;
  const items = mapped.slice(0, normalizedLimit);
  return {
    items,
    nextCursor: hasMore ? items[items.length - 1]?.id || null : null,
    totalCount: Number(result.total_count || 0),
  };
}

export async function createInventoryProject({
  actorUserId,
  poNumber,
  homeownerLastName,
  projectType = null,
  notes = null,
} = {}) {
  const normalizedPoNumber = toNullableTrimmed(poNumber, { max: 120 });
  const normalizedHomeownerLastName = toNullableTrimmed(homeownerLastName, { max: 120 });
  const normalizedProjectType = toNullableTrimmed(projectType, { max: 120 });
  const normalizedNotes = toNullableTrimmed(notes, { max: 3000 });

  if (!normalizedPoNumber || !normalizedHomeownerLastName) {
    throw createInventoryError("INVENTORY_INVALID_PAYLOAD", "PO number and homeowner last name are required.");
  }

  await ensureInventorySchema();

  const normalizedActorUserId = await resolveExistingActorUserId(actorUserId);
  const projectCode = await generateUniqueProjectCode({
    poNumber: normalizedPoNumber,
    homeownerLastName: normalizedHomeownerLastName,
  });

  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO inventory_projects (
      project_code,
      po_number,
      homeowner_last_name,
      project_type,
      notes,
      created_by_user_id,
      updated_by_user_id
    )
    VALUES (
      ${projectCode},
      ${normalizedPoNumber},
      ${normalizedHomeownerLastName},
      ${normalizedProjectType},
      ${normalizedNotes},
      ${normalizedActorUserId},
      ${normalizedActorUserId}
    )
    RETURNING id
  `;

  const createdProjectId = rows[0]?.id ? String(rows[0].id) : null;
  if (!createdProjectId) {
    throw createInventoryError("INVENTORY_CREATE_FAILED", "Unable to create project.");
  }

  await insertInventoryEvent({
    projectId: createdProjectId,
    actorUserId: normalizedActorUserId,
    eventType: "project_created",
    activityLabel: "Project created",
    metadata: {
      projectCode,
      poNumber: normalizedPoNumber,
      homeownerLastName: normalizedHomeownerLastName,
    },
  });

  return getInventoryProjectDetail({ projectId: createdProjectId });
}

async function upsertInventoryProjectFromSource({
  actorUserId,
  sourceSystem,
  sourceId,
  sourceBoardId = null,
  sourceData = {},
  poNumber,
  homeownerLastName,
  projectType = null,
  notes = null,
} = {}) {
  const normalizedSourceSystem = toNullableTrimmed(sourceSystem, { max: 80 })?.toLowerCase();
  const normalizedSourceId = toNullableTrimmed(sourceId, { max: 120 });
  if (!normalizedSourceSystem || !normalizedSourceId) {
    throw createInventoryError("INVENTORY_INVALID_PAYLOAD", "Inventory source reference is missing.");
  }

  const normalizedPoNumber = toNullableTrimmed(poNumber, { max: 120 });
  const normalizedHomeownerLastName = toNullableTrimmed(homeownerLastName, { max: 120 });
  const normalizedProjectType = toNullableTrimmed(projectType, { max: 120 });
  const normalizedNotes = toNullableTrimmed(notes, { max: 3000 });
  if (!normalizedPoNumber || !normalizedHomeownerLastName) {
    throw createInventoryError("INVENTORY_INVALID_PAYLOAD", "Imported project is missing the required PO/job or homeowner details.");
  }

  const normalizedActorUserId = await resolveExistingActorUserId(actorUserId);
  const normalizedSourceBoardId = toNullableTrimmed(sourceBoardId, { max: 120 });
  const normalizedSourceData = toSafeObject(sourceData);
  const sourceLastSyncedAt = new Date().toISOString();

  const existingProjectRow = await getInventoryProjectRowBySource({
    sourceSystem: normalizedSourceSystem,
    sourceId: normalizedSourceId,
  });

  const sql = getSqlClient();
  if (existingProjectRow?.id) {
    const existingProject = mapProject(existingProjectRow);
    const changed =
      existingProject.poNumber !== normalizedPoNumber ||
      existingProject.homeownerLastName !== normalizedHomeownerLastName ||
      (existingProject.projectType || null) !== (normalizedProjectType || null) ||
      (existingProject.notes || null) !== (normalizedNotes || null) ||
      (existingProject.source?.boardId || null) !== (normalizedSourceBoardId || null) ||
      existingProject.active === false ||
      JSON.stringify(existingProject.source?.data || {}) !== JSON.stringify(normalizedSourceData);

    if (!changed) {
      await sql`
        UPDATE inventory_projects
        SET source_last_synced_at = ${sourceLastSyncedAt}, source_active = TRUE
        WHERE id = ${existingProjectRow.id}
      `;
      return {
        projectId: String(existingProjectRow.id),
        created: false,
        updated: false,
      };
    }

    await sql`
      UPDATE inventory_projects
      SET
        po_number = ${normalizedPoNumber},
        homeowner_last_name = ${normalizedHomeownerLastName},
        project_type = ${normalizedProjectType},
        notes = ${normalizedNotes},
        source_board_id = ${normalizedSourceBoardId},
        source_data_json = ${JSON.stringify(normalizedSourceData)}::jsonb,
        source_last_synced_at = ${sourceLastSyncedAt},
        source_active = TRUE,
        updated_by_user_id = ${normalizedActorUserId},
        updated_at = NOW()
      WHERE id = ${existingProjectRow.id}
    `;

    return {
      projectId: String(existingProjectRow.id),
      created: false,
      updated: true,
    };
  }

  const projectCode = await generateUniqueProjectCode({
    poNumber: normalizedPoNumber,
    homeownerLastName: normalizedHomeownerLastName,
  });

  const rows = await sql`
    INSERT INTO inventory_projects (
      project_code,
      po_number,
      homeowner_last_name,
      project_type,
      notes,
      source_system,
      source_id,
      source_board_id,
      source_data_json,
      source_last_synced_at,
      created_by_user_id,
      updated_by_user_id
    )
    VALUES (
      ${projectCode},
      ${normalizedPoNumber},
      ${normalizedHomeownerLastName},
      ${normalizedProjectType},
      ${normalizedNotes},
      ${normalizedSourceSystem},
      ${normalizedSourceId},
      ${normalizedSourceBoardId},
      ${JSON.stringify(normalizedSourceData)}::jsonb,
      ${sourceLastSyncedAt},
      ${normalizedActorUserId},
      ${normalizedActorUserId}
    )
    RETURNING id
  `;

  const createdProjectId = rows[0]?.id ? String(rows[0].id) : null;
  if (!createdProjectId) {
    throw createInventoryError("INVENTORY_CREATE_FAILED", "Unable to create imported project.");
  }

  return {
    projectId: createdProjectId,
    created: true,
    updated: true,
  };
}

async function syncInventoryItemFromSource({
  projectId,
  actorUserId,
  sourceItem,
} = {}) {
  const normalizedProjectId = String(projectId || "").trim();
  if (!isBigIntId(normalizedProjectId)) {
    throw createInventoryError("INVENTORY_PROJECT_NOT_FOUND", "Project was not found.");
  }

  const sourceSystem = toNullableTrimmed(sourceItem?.sourceSystem, { max: 80 })?.toLowerCase();
  const sourceId = toNullableTrimmed(sourceItem?.sourceId, { max: 120 });
  if (!sourceSystem || !sourceId) {
    throw createInventoryError("INVENTORY_INVALID_PAYLOAD", "Imported inventory item is missing its source reference.");
  }

  const sourceParentId = toNullableTrimmed(sourceItem?.sourceParentId, { max: 120 });
  const existingRow = await getInventoryItemRowBySource({ sourceSystem, sourceId, sourceParentId });
  if (!existingRow) {
    const createdItems = await createInventoryItems({
      projectId: normalizedProjectId,
      actorUserId,
      items: [sourceItem],
    });

    return {
      item: createdItems[0] || null,
      created: true,
      updated: Boolean(createdItems[0]),
    };
  }

  const existing = mapItem(existingRow);
  const itemName = toNullableTrimmed(sourceItem?.itemName, { max: 200 }) || existing.itemName;
  const quantity = Math.max(1, Math.min(999, toPositiveInteger(sourceItem?.quantity, existing.quantity)));
  const notes = toNullableTrimmed(sourceItem?.notes, { max: 3000 });
  const normalizedActorUserId = await resolveExistingActorUserId(actorUserId);
  const nextSourceData = toSafeObject(sourceItem?.sourceData);
  const sourceLastSyncedAt = new Date().toISOString();
  const normalizedSourceParentId = sourceParentId;
  const normalizedSourceBoardId = toNullableTrimmed(sourceItem?.sourceBoardId, { max: 120 });

  const changed =
    existing.projectId !== normalizedProjectId ||
    existing.itemName !== itemName ||
    existing.quantity !== quantity ||
    (existing.notes || null) !== (notes || null) ||
    (existing.source?.parentSourceId || null) !== (normalizedSourceParentId || null) ||
    (existing.source?.boardId || null) !== (normalizedSourceBoardId || null) ||
    JSON.stringify(existing.source?.data || {}) !== JSON.stringify(nextSourceData);

  if (!changed) {
    const sql = getSqlClient();
    await sql`
      UPDATE inventory_items
      SET source_last_synced_at = ${sourceLastSyncedAt}
      WHERE id = ${existing.id}
    `;
    return {
      item: {
        ...existing,
        source: existing.source ? { ...existing.source, lastSyncedAt: sourceLastSyncedAt } : null,
      },
      created: false,
      updated: false,
    };
  }

  const sql = getSqlClient();
  await sql`
    UPDATE inventory_items
    SET
      project_id = ${normalizedProjectId},
      item_name = ${itemName},
      quantity = ${quantity},
      notes = ${notes},
      source_parent_id = ${normalizedSourceParentId},
      source_board_id = ${normalizedSourceBoardId},
      source_data_json = ${JSON.stringify(nextSourceData)}::jsonb,
      source_last_synced_at = ${sourceLastSyncedAt},
      updated_by_user_id = ${normalizedActorUserId},
      updated_at = NOW()
    WHERE id = ${existing.id}
  `;

  const updatedRow = await getInventoryItemRowById(existing.id);
  return {
    item: mapItem(updatedRow),
    created: false,
    updated: true,
  };
}

async function syncInventoryProjectFromMondayData({
  actorUserId,
  mondayProject,
  logWhenChangedOnly = true,
  includeDetail = true,
} = {}) {
  await ensureInventorySchema();

  const projectSync = await upsertInventoryProjectFromSource({
    actorUserId,
    sourceSystem: mondayProject.sourceSystem,
    sourceId: mondayProject.sourceId,
    sourceBoardId: mondayProject.sourceBoardId,
    sourceData: mondayProject.sourceData,
    poNumber: mondayProject.poNumber,
    homeownerLastName: mondayProject.homeownerLastName,
    projectType: mondayProject.projectType,
    notes: mondayProject.notes,
  });

  let createdItemCount = 0;
  let updatedItemCount = 0;

  for (const sourceItem of mondayProject.items) {
    const syncResult = await syncInventoryItemFromSource({
      projectId: projectSync.projectId,
      actorUserId,
      sourceItem,
    });
    if (syncResult.created) createdItemCount += 1;
    if (syncResult.updated) updatedItemCount += 1;
  }

  const changed = Boolean(projectSync.updated || createdItemCount > 0 || updatedItemCount > 0);
  if (!logWhenChangedOnly || changed) {
    const normalizedActorUserId = await resolveExistingActorUserId(actorUserId);
    await insertInventoryEvent({
      projectId: projectSync.projectId,
      actorUserId: normalizedActorUserId,
      eventType: projectSync.created ? "source_import" : "source_sync",
      activityLabel: projectSync.created ? "Imported from Monday" : "Synced from Monday",
      metadata: {
        sourceSystem: "monday",
        sourceId: mondayProject.sourceId,
        sourceBoardId: mondayProject.sourceBoardId,
        importedItemCount: mondayProject.items.length,
        createdItemCount,
        updatedItemCount,
      },
    });
  }

  return {
    projectId: projectSync.projectId,
    detail: includeDetail ? await getInventoryProjectDetail({ projectId: projectSync.projectId }) : null,
    syncSummary: {
      createdProject: projectSync.created,
      updatedProject: Boolean(projectSync.updated),
      importedItemCount: mondayProject.items.length,
      createdItemCount,
      updatedItemCount,
      changed,
    },
  };
}

export async function importInventoryProjectFromMonday({
  actorUserId,
  itemIdOrUrl,
  includeDetail = true,
} = {}) {
  const mondayProject = await fetchMondayInventoryProject({ itemIdOrUrl });
  return syncInventoryProjectFromMondayData({
    actorUserId,
    mondayProject,
    logWhenChangedOnly: false,
    includeDetail,
  });
}

async function deactivateMissingMondayProjects({ boardId, activeSourceIds = [] } = {}) {
  const normalizedBoardId = String(boardId || "").trim();
  if (!normalizedBoardId) return 0;

  const sourceIdsJson = JSON.stringify(activeSourceIds.map((value) => String(value || "").trim()).filter(Boolean));
  const sql = getSqlClient();
  const rows = await sql`
    UPDATE inventory_projects
    SET source_active = FALSE, updated_at = NOW()
    WHERE source_system = 'monday'
      AND source_board_id = ${normalizedBoardId}
      AND source_active = TRUE
      AND source_id NOT IN (
        SELECT jsonb_array_elements_text(${sourceIdsJson}::jsonb)
      )
    RETURNING id
  `;
  return rows.length;
}

export async function syncInventoryProjectsFromMonday({
  actorUserId,
} = {}) {
  if (mondayInventorySyncPromise) {
    return mondayInventorySyncPromise;
  }

  mondayInventorySyncPromise = (async () => {
    await ensureInventorySchema();

    const boardSync = await fetchMondayInventoryProjectsFromBoard();
    const syncedProjectIds = [];
    let createdProjectCount = 0;
    let updatedProjectCount = 0;
    let createdItemCount = 0;
    let updatedItemCount = 0;
    let changedProjectCount = 0;

    const syncResults = [];
    const batchSize = 8;
    for (let index = 0; index < boardSync.projects.length; index += batchSize) {
      const batch = boardSync.projects.slice(index, index + batchSize);
      const batchResults = await Promise.all(batch.map((mondayProject) =>
        syncInventoryProjectFromMondayData({
          actorUserId,
          mondayProject,
          logWhenChangedOnly: true,
          includeDetail: false,
        })
      ));
      syncResults.push(...batchResults);
    }

    for (const result of syncResults) {
      if (result?.projectId) {
        syncedProjectIds.push(String(result.projectId));
      }
      if (result.syncSummary.createdProject) createdProjectCount += 1;
      if (result.syncSummary.updatedProject) updatedProjectCount += 1;
      if (result.syncSummary.createdItemCount) createdItemCount += result.syncSummary.createdItemCount;
      if (result.syncSummary.updatedItemCount) updatedItemCount += result.syncSummary.updatedItemCount;
      if (result.syncSummary.changed) changedProjectCount += 1;
    }

    return {
      board: boardSync.board,
      filters: boardSync.filters,
      polledProjectCount: boardSync.projects.length,
      syncedProjectIds,
      createdProjectCount,
      updatedProjectCount,
      createdItemCount,
      updatedItemCount,
      changedProjectCount,
      deactivatedProjectCount: await deactivateMissingMondayProjects({
        boardId: boardSync.board.id,
        activeSourceIds: boardSync.projects.map((project) => project.sourceId),
      }),
    };
  })();

  try {
    return await mondayInventorySyncPromise;
  } finally {
    mondayInventorySyncPromise = null;
  }
}

export async function createInventoryItems({
  projectId,
  actorUserId,
  items = [],
} = {}) {
  const normalizedProjectId = String(projectId || "").trim();
  if (!isBigIntId(normalizedProjectId)) {
    throw createInventoryError("INVENTORY_PROJECT_NOT_FOUND", "Project was not found.");
  }

  const requestedItems = Array.isArray(items) ? items : [];
  if (requestedItems.length === 0) {
    throw createInventoryError("INVENTORY_INVALID_PAYLOAD", "At least one inventory item is required.");
  }

  await ensureInventorySchema();
  const projectRow = await getProjectSummaryRow(normalizedProjectId);
  if (!projectRow) {
    throw createInventoryError("INVENTORY_PROJECT_NOT_FOUND", "Project was not found.");
  }

  const project = mapProject(projectRow);
  const normalizedActorUserId = await resolveExistingActorUserId(actorUserId);
  const sql = getSqlClient();
  const createdItems = [];

  for (const item of requestedItems) {
    const itemName = toNullableTrimmed(item?.itemName, { max: 200 });
    if (!itemName) {
      throw createInventoryError("INVENTORY_INVALID_PAYLOAD", "Item name is required.");
    }

    const quantity = Math.max(1, Math.min(999, toPositiveInteger(item?.quantity, 1)));
    const sku = toNullableTrimmed(item?.sku, { max: 120 });
    const category = toNullableTrimmed(item?.category, { max: 120 });
    const supplierName = toNullableTrimmed(item?.supplierName, { max: 160 });
    const manufacturerName = toNullableTrimmed(item?.manufacturerName, { max: 160 });
    const notes = toNullableTrimmed(item?.notes, { max: 3000 });
    const sourceSystem = toNullableTrimmed(item?.sourceSystem, { max: 80 })?.toLowerCase() || null;
    const sourceId = toNullableTrimmed(item?.sourceId, { max: 120 });
    const sourceParentId = toNullableTrimmed(item?.sourceParentId, { max: 120 });
    const sourceBoardId = toNullableTrimmed(item?.sourceBoardId, { max: 120 });
    const sourceData = toSafeObject(item?.sourceData);
    const sourceLastSyncedAt =
      sourceSystem && sourceId
        ? toNullableTrimmed(item?.sourceLastSyncedAt, { max: 80 }) || new Date().toISOString()
        : null;
    const barcodeValue = await generateUniqueBarcode({
      projectCode: project.projectCode,
      sku,
      itemName,
    });

    const rows = await sql`
      INSERT INTO inventory_items (
        project_id,
        sku,
        item_name,
        quantity,
        category,
        supplier_name,
        manufacturer_name,
        notes,
        current_status,
        barcode_value,
        source_system,
        source_id,
        source_parent_id,
        source_board_id,
        source_data_json,
        source_last_synced_at,
        created_by_user_id,
        updated_by_user_id
      )
      VALUES (
        ${normalizedProjectId},
        ${sku},
        ${itemName},
        ${quantity},
        ${category},
        ${supplierName},
        ${manufacturerName},
        ${notes},
        'pending',
        ${barcodeValue},
        ${sourceSystem},
        ${sourceId},
        ${sourceParentId},
        ${sourceBoardId},
        ${JSON.stringify(sourceData)}::jsonb,
        ${sourceLastSyncedAt},
        ${normalizedActorUserId},
        ${normalizedActorUserId}
      )
      RETURNING id
    `;

    const createdItemId = rows[0]?.id ? String(rows[0].id) : null;
    if (!createdItemId) continue;

    await insertInventoryEvent({
      projectId: normalizedProjectId,
      itemId: createdItemId,
      actorUserId: normalizedActorUserId,
      eventType: "item_added",
      activityLabel: "Item added",
      statusAfter: "pending",
      notes,
      metadata: {
        quantity,
        barcodeValue,
        sourceSystem,
        sourceId,
      },
    });

    await insertInventoryEvent({
      projectId: normalizedProjectId,
      itemId: createdItemId,
      actorUserId: normalizedActorUserId,
      eventType: "label_generated",
      activityLabel: "QR code generated",
      statusAfter: "pending",
      metadata: {
        barcodeValue,
        sourceSystem,
        sourceId,
      },
    });

    const createdRow = await getInventoryItemRowById(createdItemId);
    if (createdRow) {
      createdItems.push(mapItem(createdRow));
    }
  }

  return createdItems;
}

export async function updateInventoryItem({
  itemId,
  actorUserId,
  patch = {},
  expectedRevision = null,
} = {}) {
  const normalizedItemId = String(itemId || "").trim();
  if (!isBigIntId(normalizedItemId)) {
    throw createInventoryError("INVENTORY_ITEM_NOT_FOUND", "Item was not found.");
  }

  await ensureInventorySchema();
  const existingRow = await getInventoryItemRowById(normalizedItemId);
  if (!existingRow) {
    throw createInventoryError("INVENTORY_ITEM_NOT_FOUND", "Item was not found.");
  }
  if (expectedRevision !== null && existingRow.item_revision !== expectedRevision) {
    throw Object.assign(createInventoryError("INVENTORY_ITEM_CHANGED", "The item changed. Read it again before updating."), { status: 409 });
  }

  const existing = mapItem(existingRow);
  const nextItemName =
    patch.itemName !== undefined ? toNullableTrimmed(patch.itemName, { max: 200 }) : existing.itemName;
  const nextSku = patch.sku !== undefined ? toNullableTrimmed(patch.sku, { max: 120 }) : existing.sku;
  const nextQuantity =
    patch.quantity !== undefined
      ? Math.max(1, Math.min(999, toPositiveInteger(patch.quantity, existing.quantity)))
      : existing.quantity;
  const nextCategory = patch.category !== undefined ? toNullableTrimmed(patch.category, { max: 120 }) : existing.category;
  const nextSupplierName =
    patch.supplierName !== undefined ? toNullableTrimmed(patch.supplierName, { max: 160 }) : existing.supplierName;
  const nextManufacturerName =
    patch.manufacturerName !== undefined
      ? toNullableTrimmed(patch.manufacturerName, { max: 160 })
      : existing.manufacturerName;
  const nextNotes = patch.notes !== undefined ? toNullableTrimmed(patch.notes, { max: 3000 }) : existing.notes;

  if (!nextItemName) {
    throw createInventoryError("INVENTORY_INVALID_PAYLOAD", "Item name is required.");
  }

  const changedFields = {};
  if (existing.itemName !== nextItemName) changedFields.itemName = { from: existing.itemName, to: nextItemName };
  if ((existing.sku || null) !== (nextSku || null)) changedFields.sku = { from: existing.sku || null, to: nextSku || null };
  if (existing.quantity !== nextQuantity) changedFields.quantity = { from: existing.quantity, to: nextQuantity };
  if ((existing.category || null) !== (nextCategory || null)) changedFields.category = { from: existing.category || null, to: nextCategory || null };
  if ((existing.supplierName || null) !== (nextSupplierName || null)) {
    changedFields.supplierName = { from: existing.supplierName || null, to: nextSupplierName || null };
  }
  if ((existing.manufacturerName || null) !== (nextManufacturerName || null)) {
    changedFields.manufacturerName = {
      from: existing.manufacturerName || null,
      to: nextManufacturerName || null,
    };
  }
  if ((existing.notes || null) !== (nextNotes || null)) changedFields.notes = { from: existing.notes || null, to: nextNotes || null };

  if (Object.keys(changedFields).length === 0) {
    return existing;
  }

  const normalizedActorUserId = await resolveExistingActorUserId(actorUserId);
  const sql = getSqlClient();
  const updated = await sql`
    UPDATE inventory_items
    SET
      sku = ${nextSku},
      item_name = ${nextItemName},
      quantity = ${nextQuantity},
      category = ${nextCategory},
      supplier_name = ${nextSupplierName},
      manufacturer_name = ${nextManufacturerName},
      notes = ${nextNotes},
      updated_by_user_id = ${normalizedActorUserId},
      updated_at = NOW()
    WHERE id = ${normalizedItemId} AND (${expectedRevision}::text IS NULL OR updated_at::text = ${expectedRevision})
    RETURNING id
  `;
  if (expectedRevision !== null && !updated[0]) {
    throw Object.assign(createInventoryError("INVENTORY_ITEM_CHANGED", "The item changed. Read it again before updating."), { status: 409 });
  }

  await insertInventoryEvent({
    projectId: existing.projectId,
    itemId: normalizedItemId,
    actorUserId: normalizedActorUserId,
    eventType: "item_updated",
    activityLabel: "Item updated",
    statusBefore: existing.currentStatus,
    statusAfter: existing.currentStatus,
    metadata: {
      changedFields,
    },
  });

  const updatedRow = await getInventoryItemRowById(normalizedItemId);
  return mapItem(updatedRow);
}

export async function recordInventoryItemEvent({
  itemId = null,
  barcodeValue = null,
  actorUserId,
  eventType,
  activityLabel = null,
  notes = null,
  attachments = [],
  metadata = {},
} = {}) {
  const normalizedEventType = normalizeInventoryEventType(eventType);
  if (!normalizedEventType) {
    throw createInventoryError("INVENTORY_INVALID_PAYLOAD", "Inventory activity type is invalid.");
  }

  await ensureInventorySchema();

  let itemRow = null;
  if (itemId && isBigIntId(itemId)) {
    itemRow = await getInventoryItemRowById(String(itemId).trim());
  } else if (barcodeValue) {
    itemRow = await getInventoryItemRowByBarcode(String(barcodeValue || "").trim().toUpperCase());
  }

  if (!itemRow) {
    throw createInventoryError("INVENTORY_ITEM_NOT_FOUND", "Item was not found.");
  }

  const existing = mapItem(itemRow);
  if (!existing.unitNumber && existing.quantity > 1) {
    throw createInventoryError("INVENTORY_AMBIGUOUS_BARCODE", "This material has multiple units. Scan a unit-specific label so the physical item is identifiable.");
  }
  const nextStatus = INVENTORY_EVENT_STATUS_AFTER[normalizedEventType]
    ? normalizeInventoryStatus(INVENTORY_EVENT_STATUS_AFTER[normalizedEventType])
    : existing.currentStatus;
  const normalizedActorUserId = await resolveExistingActorUserId(actorUserId);

  const sql = getSqlClient();
  const normalizedMetadata = {
    ...toSafeObject(metadata),
    barcodeValue: existing.barcodeValue,
    sourceSystem: existing.source?.system || null,
    sourceId: existing.source?.sourceId || null,
    unitNumber: existing.unitNumber,
    unitCount: existing.unitCount,
  };
  const eventRows = await sql`
    WITH changed AS (
      UPDATE inventory_items
      SET current_status = ${nextStatus}, updated_by_user_id = ${normalizedActorUserId}, updated_at = NOW()
      WHERE id = ${existing.id} AND current_status = ${existing.currentStatus}
      RETURNING id
    )
    INSERT INTO inventory_item_events (project_id,item_id,event_type,activity_label,status_before,status_after,notes,attachments_json,metadata_json,actor_user_id)
    SELECT ${existing.projectId},${existing.id},${normalizedEventType},${activityLabel || INVENTORY_EVENT_LABELS[normalizedEventType] || normalizedEventType},${existing.currentStatus},${nextStatus},${toNullableTrimmed(notes,{max:5000})},${JSON.stringify(sanitizeAttachments(attachments))}::jsonb,${JSON.stringify(normalizedMetadata)}::jsonb,${normalizedActorUserId}
    FROM changed
    RETURNING id
  `;
  if (!eventRows[0]) throw createInventoryError("INVENTORY_CONFLICT", "This item changed while the activity was being saved. Refresh and try again.");
  const eventId = String(eventRows[0].id);

  const [updatedRow, activity] = await Promise.all([
    getInventoryItemRowById(existing.id),
    listInventoryRecentActivity({ projectId: existing.projectId, eventId, limit: 1 }),
  ]);

  return {
    item: mapItem(updatedRow && { ...updatedRow, unit_number: existing.unitNumber, scanned_barcode_value: existing.barcodeValue }),
    eventId,
    event: activity.find((entry) => entry.id === eventId) || null,
  };
}

export async function recordInventoryProjectEvent({
  projectId,
  actorUserId,
  eventType,
  activityLabel = null,
  notes = null,
  attachments = [],
  metadata = {},
} = {}) {
  const normalizedProjectId = String(projectId || "").trim();
  if (!isBigIntId(normalizedProjectId)) {
    throw createInventoryError("INVENTORY_PROJECT_NOT_FOUND", "Project was not found.");
  }
  await ensureInventorySchema();
  const project = await getProjectSummaryRow(normalizedProjectId);
  if (!project) {
    throw createInventoryError("INVENTORY_PROJECT_NOT_FOUND", "Project was not found.");
  }
  const normalizedActorUserId = await resolveExistingActorUserId(actorUserId);
  return insertInventoryEvent({
    projectId: normalizedProjectId,
    actorUserId: normalizedActorUserId,
    eventType,
    activityLabel,
    notes,
    attachments,
    metadata,
  });
}
