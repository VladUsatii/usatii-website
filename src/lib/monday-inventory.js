import { playgroundContext } from "@/lib/playground/context";
import "server-only";
import { measureMobileTiming } from "@/lib/mobile/timing";

const MONDAY_API_URL = "https://api.monday.com/v2";
const DEFAULT_MONDAY_API_VERSION = "2026-04";
const DEFAULT_MONDAY_STATUS_COLUMN_TITLE = "Job Status";
const DEFAULT_MONDAY_STATUS_VALUE = "Order Materials";
const DEFAULT_MONDAY_SYNC_LIMIT = 200;
// Work Flow hydrates files, updates, replies, column values, and subitems in one
// query. Monday silently nulls otherwise valid boards when that query is run at
// the general inventory page size, so keep this heavy read deliberately small.
const DEFAULT_MONDAY_WORKFLOW_PAGE_LIMIT = 50;
const DEFAULT_MONDAY_TIMEOUT_MS = 30000;
const DEFAULT_EXCLUDED_GROUP_TITLES = new Set(["template", "templates"]);

function toNullableTrimmed(value, { max = 4000 } = {}) {
  const normalized = String(value || "").trim();
  if (!normalized) return null;
  return normalized.slice(0, max);
}

function toPositiveInteger(value, fallback = 1) {
  const text = String(value || "").replace(/[^0-9.-]/g, "").trim();
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return fallback;
  const rounded = Math.trunc(parsed);
  return rounded > 0 ? rounded : fallback;
}

function toBoundedInteger(value, { fallback = DEFAULT_MONDAY_SYNC_LIMIT, min = 1, max = 500 } = {}) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const rounded = Math.trunc(parsed);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

function normalizeColumnTitle(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function toSafeJson(value) {
  if (!value) return null;
  if (typeof value === "object") return value;
  if (typeof value !== "string") return null;

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function extractLastName(value) {
  const normalized = String(value || "")
    .trim()
    .replace(/\s+/g, " ");
  if (!normalized) return null;
  const parts = normalized.split(" ").filter(Boolean);
  return parts.at(-1) || normalized;
}

function mapMondayUpdate(update) {
  if (!update) return null;

  return {
    id: String(update.id || "").trim() || null,
    text: toNullableTrimmed(update.text_body || update.body, { max: 4000 }),
    createdAt: toNullableTrimmed(update.created_at, { max: 80 }),
    updatedAt: toNullableTrimmed(update.updated_at, { max: 80 }),
    creator: update?.creator?.id
      ? {
          id: String(update.creator.id),
          name: toNullableTrimmed(update.creator.name, { max: 200 }),
        }
      : null,
  };
}

function mapMondayColumnValue(columnValue) {
  const title = toNullableTrimmed(columnValue?.column?.title || columnValue?.title, { max: 200 }) || "Field";
  return {
    id: toNullableTrimmed(columnValue?.id, { max: 120 }) || normalizeColumnTitle(title),
    title,
    key: normalizeColumnTitle(title),
    type: toNullableTrimmed(columnValue?.type, { max: 80 }) || "unknown",
    text: toNullableTrimmed(columnValue?.text, { max: 4000 }),
    rawValue: toSafeJson(columnValue?.value),
  };
}

function buildFieldCollection(columnValues) {
  const fields = (Array.isArray(columnValues) ? columnValues : []).map(mapMondayColumnValue).filter(Boolean);
  const byKey = new Map();

  for (const field of fields) {
    const key = field.key || field.id;
    const bucket = byKey.get(key) || [];
    bucket.push(field);
    byKey.set(key, bucket);
  }

  return {
    fields,
    byKey,
  };
}

function pickField(collection, keys = []) {
  for (const key of keys) {
    const values = collection.byKey.get(normalizeColumnTitle(key));
    if (!Array.isArray(values)) continue;
    const match = values.find((entry) => entry?.text || entry?.rawValue);
    if (match) return match;
  }
  return null;
}

function pickText(collection, keys = []) {
  const field = pickField(collection, keys);
  return toNullableTrimmed(field?.text, { max: 4000 });
}

function buildProjectNotes(collection) {
  const parts = [
    pickText(collection, ["location"]),
    pickText(collection, ["installdate"]),
    pickText(collection, ["completiondate"]),
    pickText(collection, ["jobstatus"]),
    pickText(collection, ["email"]),
    pickText(collection, ["phone"]),
  ].filter(Boolean);

  if (parts.length === 0) return null;
  return parts.join(" | ").slice(0, 3000);
}

function buildMondaySourceData(item, { board = null, parent = null } = {}) {
  const collection = buildFieldCollection(item?.column_values);
  const group = item?.group || parent?.group || null;

  return {
    itemId: item?.id ? String(item.id) : null,
    parentItemId: parent?.id ? String(parent.id) : null,
    board: board?.id
      ? {
          id: String(board.id),
          name: toNullableTrimmed(board.name, { max: 200 }),
        }
      : null,
    group: group?.id
      ? {
          id: String(group.id),
          title: toNullableTrimmed(group.title, { max: 200 }),
        }
      : null,
    name: toNullableTrimmed(item?.name, { max: 240 }),
    url: toNullableTrimmed(item?.url, { max: 2000 }),
    createdAt: toNullableTrimmed(item?.created_at, { max: 80 }),
    updatedAt: toNullableTrimmed(item?.updated_at, { max: 80 }),
    fields: collection.fields,
    updates: (Array.isArray(item?.updates) ? item.updates : []).map(mapMondayUpdate).filter(Boolean),
  };
}

function mapMondaySubitem(subitem, context) {
  const collection = buildFieldCollection(subitem?.column_values);
  const description = pickText(collection, ["description"]);
  const quantity = toPositiveInteger(pickText(collection, ["qty", "quantity"]), 1);

  return {
    sourceSystem: "monday",
    sourceId: String(subitem.id),
    sourceParentId: String(context.parent.id),
    sourceBoardId: context.board?.id ? String(context.board.id) : null,
    sourceData: buildMondaySourceData(subitem, context),
    itemName: toNullableTrimmed(subitem?.name, { max: 200 }) || "Monday Item",
    quantity,
    sku: null,
    category: null,
    supplierName: null,
    manufacturerName: null,
    notes: description,
  };
}

function normalizeMondayProject(item) {
  if (!item?.id) {
    throw createMondayInventoryError("MONDAY_ITEM_NOT_FOUND", "The Monday project row was not found.");
  }

  const board = item?.board || null;
  const collection = buildFieldCollection(item?.column_values);
  const homeownerText = pickText(collection, ["homeowner"]) || toNullableTrimmed(item?.name, { max: 200 });
  const homeownerLastName = extractLastName(homeownerText) || "Project";
  const poNumber =
    pickText(collection, ["ponumber", "po", "jobnumber", "job"]) ||
    toNullableTrimmed(item?.id, { max: 120 }) ||
    "MONDAY";
  const projectType = pickText(collection, ["service", "projecttype", "services"]);
  const notes = buildProjectNotes(collection);
  const sourceData = buildMondaySourceData(item, { board });

  return {
    sourceSystem: "monday",
    sourceId: String(item.id),
    sourceBoardId: board?.id ? String(board.id) : null,
    sourceData,
    poNumber,
    homeownerLastName,
    projectType,
    notes,
    items: (Array.isArray(item?.subitems) ? item.subitems : [])
      .filter((subitem) => subitem?.id)
      .map((subitem) => mapMondaySubitem(subitem, { board, parent: item })),
  };
}

function createMondayInventoryError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function isMondayInventoryConfigured() {
  if (playgroundContext()?.mode === "playground") return true;
  return Boolean(toNullableTrimmed(process.env.USATII_MONDAY_API_TOKEN, { max: 4000 }));
}

export function getMondayInventorySyncConfig() {
  return {
    boardId: toNullableTrimmed(process.env.USATII_MONDAY_INVENTORY_BOARD_ID, { max: 120 }),
    statusColumnTitle:
      toNullableTrimmed(process.env.MONDAY_INVENTORY_STATUS_COLUMN_TITLE, { max: 200 }) ||
      DEFAULT_MONDAY_STATUS_COLUMN_TITLE,
    statusValue:
      toNullableTrimmed(process.env.MONDAY_INVENTORY_STATUS_VALUE, { max: 200 }) ||
      DEFAULT_MONDAY_STATUS_VALUE,
    limit: toBoundedInteger(process.env.MONDAY_INVENTORY_SYNC_LIMIT, {
      fallback: DEFAULT_MONDAY_SYNC_LIMIT,
      min: 1,
      max: 500,
    }),
  };
}

export function isMondayInventoryAutoSyncConfigured() {
  const config = getMondayInventorySyncConfig();
  return isMondayInventoryConfigured() && Boolean(config.boardId);
}

export function getMondayInventoryIntegrationStatus() {
  const config = getMondayInventorySyncConfig();
  return {
    configured: isMondayInventoryConfigured(),
    autoSyncConfigured: isMondayInventoryAutoSyncConfigured(),
    boardId: config.boardId,
    statusColumnTitle: config.statusColumnTitle,
    statusValue: config.statusValue,
    syncLimit: config.limit,
    itemImportMode: "automatic_board_poll",
  };
}

export function normalizeMondayItemReference(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const direct = text.match(/^\d+$/)?.[0];
  if (direct) return direct;
  const matches = text.match(/\d{6,}/g);
  return matches?.at(-1) || "";
}

export async function executeMondayQuery(query, variables = {}) {
  const apiToken = playgroundContext()?.mode === "playground" ? "playground" : toNullableTrimmed(process.env.USATII_MONDAY_API_TOKEN, { max: 4000 });
  if (!apiToken) {
    throw createMondayInventoryError(
      "MONDAY_NOT_CONFIGURED",
      "Monday import is not configured. Add MONDAY_API_TOKEN to enable live project imports.",
    );
  }

  const controller = new AbortController();
  const timeoutMs = toBoundedInteger(process.env.MONDAY_API_TIMEOUT_MS, {
    fallback: DEFAULT_MONDAY_TIMEOUT_MS,
    min: 1000,
    max: 120000,
  });
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await measureMobileTiming("provider", () => (
      fetch(MONDAY_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: apiToken,
          "API-Version": process.env.MONDAY_API_VERSION || DEFAULT_MONDAY_API_VERSION,
        },
        body: JSON.stringify({ query, variables }),
        cache: "no-store",
        signal: controller.signal,
      })
    ));
  } catch (error) {
    clearTimeout(timeout);
    if (error?.name === "AbortError") {
      throw createMondayInventoryError("MONDAY_REQUEST_TIMEOUT", `Monday request timed out after ${timeoutMs}ms.`);
    }
    throw error;
  }
  clearTimeout(timeout);

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok || (Array.isArray(payload?.errors) && payload.errors.length)) {
    const message =
      payload?.errors?.[0]?.message ||
      `Monday request failed with status ${response.status}.`;
    const error = createMondayInventoryError("MONDAY_REQUEST_FAILED", message);
    error.providerStatus = response.status;
    error.providerCode = payload?.errors?.[0]?.extensions?.code || payload?.error_code || null;
    const retryHeader = response.headers?.get?.("Retry-After");
    const retryAfter = Number(payload?.retry_in_seconds || payload?.errors?.[0]?.extensions?.retry_in_seconds || retryHeader);
    if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfterSeconds = retryAfter;
    error.retryable = ![401, 403].includes(response.status);
    throw error;
  }

  return payload?.data || {};
}

export async function fetchMondayAssetsByIds(assetIds = []) {
  const ids = [...new Set(assetIds.map((id) => String(id || "").trim()).filter(Boolean))];
  const assets = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const data = await executeMondayQuery(
      `query WorkFlowAssetRefresh($ids: [ID!]!) {
        assets(ids: $ids) {
          id name public_url url file_extension file_size created_at
          uploaded_by { id name }
        }
      }`,
      { ids: ids.slice(offset, offset + 100) },
    );
    assets.push(...(data.assets || []));
  }
  return assets;
}

export async function fetchMondayUsersByIds(userIds = []) {
  const ids = [...new Set(userIds.map((id) => String(id || "").trim()).filter((id) => /^\d+$/.test(id)))];
  const users = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const data = await executeMondayQuery(
      `query WorkFlowMondayUsers($ids: [ID!]) {
        users(ids: $ids) { id name email }
      }`,
      { ids: ids.slice(offset, offset + 100) },
    );
    users.push(...(data.users || []));
  }
  return users;
}

export async function fetchMondayInventoryProject({ itemIdOrUrl } = {}) {
  const itemId = normalizeMondayItemReference(itemIdOrUrl);
  if (!itemId) {
    throw createMondayInventoryError("MONDAY_INVALID_REFERENCE", "Enter a Monday row ID or paste a Monday row URL.");
  }

  const data = await executeMondayQuery(
    `
      query InventoryProjectImport($itemIds: [ID!]) {
        items(ids: $itemIds) {
          id
          name
          url
          created_at
          updated_at
          board {
            id
            name
          }
          group {
            id
            title
          }
          column_values {
            id
            text
            type
            value
            column {
              title
            }
          }
          updates(limit: 10, page: 1) {
            id
            body
            text_body
            created_at
            updated_at
            creator {
              id
              name
            }
          }
          subitems {
            id
            name
            url
            created_at
            updated_at
            group {
              id
              title
            }
            column_values {
              id
              text
              type
              value
              column {
                title
              }
            }
            updates(limit: 10, page: 1) {
              id
              body
              text_body
              created_at
              updated_at
              creator {
                id
                name
              }
            }
          }
        }
      }
    `,
    {
      itemIds: [itemId],
    },
  );

  const projectRow = Array.isArray(data?.items) ? data.items[0] : null;
  return normalizeMondayProject(projectRow);
}

// FileAssetValue.created_at is non-null in Monday's schema but null for
// legacy attachments. Selecting it can silently drop the entire parent item.
// Asset.created_at and the raw file value retain the timestamp instead.
function buildMondayBoardItemsQuery() {
  return `
    id
    name
    state
    url
    created_at
    updated_at
    board {
      id
      name
    }
    group {
      id
      title
    }
    assets {
      id name public_url file_extension file_size created_at
      uploaded_by { id name }
    }
    column_values {
      id
      text
      type
      value
      column {
        title
      }
      ... on BoardRelationValue { display_value linked_item_ids linked_items { id name } }
      ... on DependencyValue { display_value linked_item_ids linked_items { id name } }
      ... on MirrorValue { display_value }
      ... on FileValue {
        files {
          ... on FileAssetValue {
            asset_id name creator_id
            asset { id name public_url file_extension file_size created_at uploaded_by { id name } }
          }
          ... on FileLinkValue { file_id name url kind }
          ... on FileDocValue { file_id url }
        }
      }
    }
    updates(limit: 100, page: 1) {
      id
      body
      text_body
      created_at
      updated_at
      creator {
        id
        name
      }
      assets { id name public_url file_extension file_size created_at uploaded_by { id name } }
      replies {
        id body text_body created_at updated_at
        creator { id name }
        assets { id name public_url file_extension file_size created_at uploaded_by { id name } }
      }
    }
    subitems {
      id
      name
      state
      board { id name }
      url
      created_at
      updated_at
      group {
        id
        title
      }
      assets { id name public_url file_extension file_size created_at uploaded_by { id name } }
      column_values {
        id
        text
        type
        value
        column {
          title
        }
        ... on BoardRelationValue { display_value linked_item_ids linked_items { id name } }
        ... on DependencyValue { display_value linked_item_ids linked_items { id name } }
        ... on MirrorValue { display_value }
        ... on FileValue {
          files {
            ... on FileAssetValue {
              asset_id name creator_id
              asset { id name public_url file_extension file_size created_at uploaded_by { id name } }
            }
            ... on FileLinkValue { file_id name url kind }
            ... on FileDocValue { file_id url }
          }
        }
      }
      updates(limit: 100, page: 1) {
        id
        body
        text_body
        created_at
        updated_at
        creator {
          id
          name
        }
        assets { id name public_url file_extension file_size created_at uploaded_by { id name } }
        replies {
          id body text_body created_at updated_at
          creator { id name }
          assets { id name public_url file_extension file_size created_at uploaded_by { id name } }
        }
      }
    }
  `;
}

export function mergeMondayWorkFlowColumns(parentColumns = [], subitemBoards = []) {
  const byId = new Map();
  for (const column of parentColumns) byId.set(String(column.id), { ...column, sourceLevel: "item" });
  for (const board of subitemBoards) {
    for (const column of board.columns || []) {
      const id = String(column.id);
      if (!byId.has(id)) byId.set(id, { ...column, sourceLevel: "subitem", sourceBoardId: String(board.id) });
    }
  }
  return [...byId.values()];
}

function mapInventoryProjectsFromBoardItems(items) {
  return (Array.isArray(items) ? items : [])
    .filter((item) => item?.id)
    .map((item) => normalizeMondayProject(item));
}

function mapMondayBoardGroup(group) {
  if (!group?.id) return null;
  if (group.archived || group.deleted) return null;
  const title = toNullableTrimmed(group.title, { max: 200 }) || "Monday Table";
  if (DEFAULT_EXCLUDED_GROUP_TITLES.has(title.trim().toLowerCase())) return null;

  return {
    id: String(group.id),
    title,
  };
}

function mergeUniqueMondayItems(items, nextItems) {
  const byId = new Map();
  for (const item of items) {
    if (item?.id) byId.set(String(item.id), item);
  }
  for (const item of Array.isArray(nextItems) ? nextItems : []) {
    if (item?.id) byId.set(String(item.id), item);
  }
  return [...byId.values()];
}

function flattenMondayItemTree(items = []) {
  return items.flatMap((item) => [item, ...flattenMondayItemTree(item?.subitems || [])]);
}

async function hydrateMondayNestedSubitems(items = [], { strict = false } = {}) {
  const known = new Map(flattenMondayItemTree(items).filter((item) => item?.id).map((item) => [String(item.id), item]));
  let frontier = flattenMondayItemTree(items).flatMap((item) => item?.subitems || []);
  const inspected = new Set();
  while (frontier.length) {
    const candidates = frontier.filter((item) => item?.id && !inspected.has(String(item.id)));
    if (!candidates.length) break;
    candidates.forEach((item) => inspected.add(String(item.id)));
    const discovered = [];
    for (let offset = 0; offset < candidates.length; offset += DEFAULT_MONDAY_WORKFLOW_PAGE_LIMIT) {
      const chunk = candidates.slice(offset, offset + DEFAULT_MONDAY_WORKFLOW_PAGE_LIMIT);
      const data = await executeMondayQuery(
        `query WorkFlowMondayNestedSubitemIds($itemIds: [ID!]) {
          items(ids: $itemIds, exclude_nonactive: false, limit: 100) { id subitems { id } }
        }`,
        { itemIds: chunk.map((item) => String(item.id)) },
      );
      if (strict && chunk.some((item) => !(data?.items || []).some((parent) => String(parent.id) === String(item.id)))) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", "Monday did not return every subitem parent.");
      for (const parent of data?.items || []) {
        const destinationParent = known.get(String(parent.id));
        if (!destinationParent) continue;
        for (const child of parent.subitems || []) if (child?.id && !known.has(String(child.id))) discovered.push({ parent: destinationParent, id: String(child.id) });
      }
    }
    if (!discovered.length) break;
    const hydrated = await fetchMondayItemsByIds([...new Set(discovered.map((entry) => entry.id))], { strict });
    const hydratedById = new Map(hydrated.filter((item) => item?.id).map((item) => [String(item.id), item]));
    for (const { parent, id } of discovered) {
      const child = hydratedById.get(id);
      if (!child) {
        if (strict) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", "Monday did not return every nested subitem.");
        continue;
      }
      parent.subitems = mergeUniqueMondayItems(parent.subitems || [], [child]);
      for (const node of flattenMondayItemTree([child])) if (node?.id) known.set(String(node.id), node);
    }
    frontier = hydrated.flatMap((item) => flattenMondayItemTree([item]));
  }
  return items;
}

function countMondayItemGroups(items) {
  const groupIds = new Set(
    (Array.isArray(items) ? items : [])
      .map((item) => toNullableTrimmed(item?.group?.id, { max: 120 }))
      .filter(Boolean),
  );
  return groupIds.size;
}

async function fetchMondayBoardGroups({ boardId }) {
  const data = await executeMondayQuery(
    `
      query InventoryBoardGroups($boardIds: [ID!]) {
        boards(ids: $boardIds) {
          id
          name
          groups {
            id
            title
            archived
            deleted
          }
        }
      }
    `,
    {
      boardIds: [boardId],
    },
  );

  const board = Array.isArray(data?.boards) ? data.boards[0] : null;
  if (!board?.id) {
    throw createMondayInventoryError("MONDAY_BOARD_NOT_FOUND", "The configured Monday inventory board was not found.");
  }

  return {
    id: String(board.id),
    name: toNullableTrimmed(board.name, { max: 200 }) || "Monday Board",
    groups: (Array.isArray(board.groups) ? board.groups : []).map(mapMondayBoardGroup).filter(Boolean),
  };
}

// Inventory needs column values and short project notes, not the workflow's
// full asset, reply, and linked-record history on every row.
function buildMondayInventoryItemsQuery() {
  return `id name url created_at updated_at board { id name } group { id title }
    column_values { id text type value column { title } }
    updates(limit: 10, page: 1) { id body text_body created_at updated_at creator { id name } }
    subitems { id name url created_at updated_at group { id title }
      column_values { id text type value column { title } }
      updates(limit: 10, page: 1) { id body text_body created_at updated_at creator { id name } }
    }`;
}

async function fetchMondayBoardItemsPage({ boardId, limit }) {
  return executeMondayQuery(
    `
      query InventoryBoardSync($boardIds: [ID!], $limit: Int!) {
        boards(ids: $boardIds) {
          id
          name
          items_page(limit: $limit) {
            cursor
            items {
              ${buildMondayInventoryItemsQuery()}
            }
          }
        }
      }
    `,
    {
      boardIds: [boardId],
      limit,
    },
  );
}

async function fetchMondayGroupItemsPage({ boardId, groupId, limit }) {
  return executeMondayQuery(
    `
      query InventoryBoardGroupSync($boardIds: [ID!], $groupIds: [String!], $limit: Int!) {
        boards(ids: $boardIds) {
          id
          name
          groups(ids: $groupIds) {
            id
            title
            items_page(limit: $limit) {
              cursor
              items {
                ${buildMondayInventoryItemsQuery()}
              }
            }
          }
        }
      }
    `,
    {
      boardIds: [boardId],
      groupIds: [groupId],
      limit,
    },
  );
}

async function fetchMondayNextItemsPage({ cursor, limit, inventory = false }) {
  return executeMondayQuery(
    `
      query InventoryBoardSyncNext($cursor: String!, $limit: Int!) {
        next_items_page(cursor: $cursor, limit: $limit) {
          cursor
          items {
            ${inventory ? buildMondayInventoryItemsQuery() : buildMondayBoardItemsQuery()}
          }
        }
      }
    `,
    {
      cursor,
      limit,
    },
  );
}

async function collectMondayItemsPage({ initialItems = [], initialCursor = null, limit, inventory = false }) {
  let items = mergeUniqueMondayItems([], initialItems);
  let cursor = toNullableTrimmed(initialCursor, { max: 4000 });
  const seen = new Set();

  while (cursor) {
    if (seen.has(cursor)) throw createMondayInventoryError("MONDAY_ITEM_PAGINATION_LOOP", "Monday item pagination repeated a cursor.");
    seen.add(cursor);
    const nextData = await fetchMondayNextItemsPage({ cursor, limit, inventory });
    const page = nextData?.next_items_page || null;
    if (!Array.isArray(page?.items)) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", "Monday returned an invalid item page. Retry the sync.");
    items = mergeUniqueMondayItems(items, page?.items);
    cursor = toNullableTrimmed(page?.cursor, { max: 4000 });
  }

  return items;
}

function mergeUniqueMondayUpdates(existing = [], incoming = []) {
  const updates = new Map((existing || []).filter((entry) => entry?.id).map((entry) => [String(entry.id), entry]));
  for (const update of incoming || []) if (update?.id) updates.set(String(update.id), update);
  return [...updates.values()];
}

async function fetchMondayUpdatesPage({ itemIds, page }) {
  return executeMondayQuery(
    `query WorkFlowMondayUpdateOverflow($itemIds: [ID!], $page: Int!) {
      items(ids: $itemIds, exclude_nonactive: false, limit: 100) {
        id
        updates(limit: 100, page: $page) {
          id body text_body created_at updated_at
          creator { id name }
          assets { id name public_url file_extension file_size created_at uploaded_by { id name } }
          replies {
            id body text_body created_at updated_at
            creator { id name }
            assets { id name public_url file_extension file_size created_at uploaded_by { id name } }
          }
        }
      }
    }`,
    { itemIds, page },
  );
}

export async function hydrateMondayUpdateOverflow(items = [], { fetchPage = fetchMondayUpdatesPage } = {}) {
  const targets = flattenMondayItemTree(items).filter((item) => item?.id && (item.updates || []).length >= 100);
  let active = targets;
  let page = 2;
  while (active.length) {
    if (page > 10000) throw createMondayInventoryError("MONDAY_UPDATE_PAGINATION_LIMIT", "Monday update pagination exceeded the safety limit.");
    const nextActive = [];
    for (let offset = 0; offset < active.length; offset += 50) {
      const chunk = active.slice(offset, offset + 50);
      const data = await fetchPage({ itemIds: chunk.map((item) => String(item.id)), page });
      const byId = new Map((data?.items || []).filter((item) => item?.id).map((item) => [String(item.id), item.updates || []]));
      for (const item of chunk) {
        if (!byId.has(String(item.id))) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", "Monday did not return the requested update history.");
        const updatePage = byId.get(String(item.id)) || [];
        const previousCount = (item.updates || []).length;
        item.updates = mergeUniqueMondayUpdates(item.updates, updatePage);
        if (updatePage.length >= 100 && item.updates.length === previousCount) throw createMondayInventoryError("MONDAY_UPDATE_PAGINATION_LOOP", "Monday repeated an update page.");
        if (updatePage.length >= 100) nextActive.push(item);
      }
    }
    active = nextActive;
    page += 1;
  }
  return items;
}

async function fetchMondayInventoryBoardItems({ boardId, limit }) {
  const initialData = await fetchMondayBoardItemsPage({ boardId, limit });
  const board = Array.isArray(initialData?.boards) ? initialData.boards[0] : null;
  if (!board?.id) {
    throw createMondayInventoryError("MONDAY_BOARD_NOT_FOUND", "The configured Monday inventory board was not found.");
  }

  return {
    board: {
      id: String(board.id),
      name: toNullableTrimmed(board.name, { max: 200 }) || "Monday Board",
    },
    items: await collectMondayItemsPage({
      initialItems: board?.items_page?.items,
      initialCursor: board?.items_page?.cursor,
      limit,
      inventory: true,
    }),
  };
}

async function fetchMondayInventoryGroupItems({ board, limit }) {
  const groupItemPages = [];
  for (const group of board.groups) {
    const initialData = await fetchMondayGroupItemsPage({
      boardId: board.id,
      groupId: group.id,
      limit,
    });
    const groupBoard = Array.isArray(initialData?.boards) ? initialData.boards[0] : null;
    const matchedGroup = Array.isArray(groupBoard?.groups) ? groupBoard.groups.find((entry) => String(entry?.id) === group.id) : null;
    const groupItems = await collectMondayItemsPage({
      initialItems: matchedGroup?.items_page?.items,
      initialCursor: matchedGroup?.items_page?.cursor,
      limit,
      inventory: true,
    });
    groupItemPages.push(groupItems);
  }

  return groupItemPages.reduce((items, groupItems) => mergeUniqueMondayItems(items, groupItems), []);
}

export async function fetchMondayInventoryProjectsFromBoard() {
  const config = getMondayInventorySyncConfig();
  // Bound each inventory page independently of the configured total board size.
  config.limit = Math.min(config.limit, 20);
  if (!config.boardId) {
    throw createMondayInventoryError(
      "MONDAY_BOARD_NOT_CONFIGURED",
      "Automatic Monday sync is not configured. Add MONDAY_INVENTORY_BOARD_ID to enable board polling.",
    );
  }

  const board = await fetchMondayBoardGroups({ boardId: config.boardId });

  let items = [];
  if (board.groups.length > 0) {
    try {
      items = await fetchMondayInventoryGroupItems({ board, limit: config.limit });
    } catch (error) {
      if (error?.code !== "MONDAY_REQUEST_FAILED" || error.retryAfterSeconds || error.providerStatus === 429 || /complexity|budget/i.test(error.message)) {
        throw error;
      }
      const fallback = await fetchMondayInventoryBoardItems({ boardId: config.boardId, limit: config.limit });
      items = fallback.items;
      board.name = fallback.board.name;
      if (board.groups.length > 1 && countMondayItemGroups(items) <= 1) {
        throw createMondayInventoryError(
          "MONDAY_GROUP_SYNC_FAILED",
          "Unable to sync every Monday table group. Monday rejected grouped item pagination and the fallback did not include multiple groups.",
        );
      }
    }
  } else {
    const fallback = await fetchMondayInventoryBoardItems({ boardId: config.boardId, limit: config.limit });
    items = fallback.items;
    board.name = fallback.board.name;
  }

  return {
    board: {
      id: board.id,
      name: board.name,
    },
    filters: {
      statusColumnTitle: config.statusColumnTitle,
      stageColumnTitle: config.statusColumnTitle,
      mondayGroups: board.groups,
    },
    projects: mapInventoryProjectsFromBoardItems(items),
  };
}

async function fetchMondayItemsByIds(itemIds = [], { strict = false } = {}) {
  const fetchChunk = async (ids) => {
    try {
      const data = await executeMondayQuery(
        `query WorkFlowMondayArchivedItems($itemIds: [ID!]) {
          items(ids: $itemIds, exclude_nonactive: false, limit: 100) { ${buildMondayBoardItemsQuery()} }
        }`,
        { itemIds: ids },
      );
      const items = (data?.items || []).filter((item) => item?.id);
      const found = new Set(items.map((item) => String(item.id)));
      const missing = ids.filter((id) => !found.has(String(id)));
      // A successful response can still be sparse on payload-heavy boards.
      // Reduce only the missing portion, stopping at individual IDs; never
      // accept missing records or split provider rate-limit/server failures.
      if (missing.length && ids.length > 1) {
        const middle = Math.ceil(missing.length / 2);
        const recovered = [...await fetchChunk(missing.slice(0, middle))];
        if (middle < missing.length) recovered.push(...await fetchChunk(missing.slice(middle)));
        return mergeUniqueMondayItems(items, recovered);
      }
      return items;
    } catch (error) {
      if (error?.code !== "MONDAY_REQUEST_FAILED") throw error;
      if (error.retryAfterSeconds || error.retryable === false || [429, 500, 502, 503, 504].includes(error.providerStatus)) throw error;
      if (ids.length === 1) {
        if (strict) throw error;
        const fallback = await executeMondayQuery(
          `query WorkFlowMondayItemCoreFallback($itemIds: [ID!]) {
            items(ids: $itemIds, exclude_nonactive: false, limit: 100) {
              id name state url created_at updated_at
              board { id name }
              group { id title }
              column_values { id text type value column { title } }
              subitems {
                id name state url created_at updated_at
                board { id name }
                group { id title }
                column_values { id text type value column { title } }
              }
            }
          }`,
          { itemIds: ids },
        );
        return (fallback?.items || []).map((item) => ({ ...item, assets: [], updates: [], subitems: (item.subitems || []).map((subitem) => ({ ...subitem, assets: [], updates: [] })) }));
      }
      const middle = Math.ceil(ids.length / 2);
      return [...await fetchChunk(ids.slice(0, middle)), ...await fetchChunk(ids.slice(middle))];
    }
  };
  let items = [];
  for (let offset = 0; offset < itemIds.length; offset += DEFAULT_MONDAY_WORKFLOW_PAGE_LIMIT) {
    const ids = itemIds.slice(offset, offset + DEFAULT_MONDAY_WORKFLOW_PAGE_LIMIT);
    items = mergeUniqueMondayItems(items, await fetchChunk(ids));
  }
  return items;
}

async function fetchMondayActiveItemIds(boardId, limit = 500) {
  const pageSize = toBoundedInteger(limit, { fallback: 500, min: 1, max: 500 });
  const initial = await executeMondayQuery(
    `query WorkFlowMondayItemIds($boardIds: [ID!], $limit: Int!) {
      boards(ids: $boardIds) { id items_count items_page(limit: $limit) { cursor items { id name state created_at updated_at group { id title } } } }
    }`,
    { boardIds: [boardId], limit: pageSize },
  );
  const board = Array.isArray(initial?.boards) ? initial.boards[0] : null;
  if (!board?.id) throw createMondayInventoryError("MONDAY_BOARD_NOT_FOUND", "The requested Monday board was not found.");
  if (!Array.isArray(board.items_page?.items)) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", "Monday did not return the item census.");
  const ids = new Set((board.items_page?.items || []).map((item) => String(item.id)).filter(Boolean));
  let cursor = toNullableTrimmed(board.items_page?.cursor, { max: 4000 });
  const seenCursors = new Set();
  while (cursor) {
    if (seenCursors.has(cursor)) throw createMondayInventoryError("MONDAY_ITEM_PAGINATION_LOOP", "Monday item pagination repeated a cursor.");
    seenCursors.add(cursor);
    const next = await executeMondayQuery(
      `query WorkFlowMondayItemIdsNext($cursor: String!, $limit: Int!) {
        next_items_page(cursor: $cursor, limit: $limit) { cursor items { id name state created_at updated_at group { id title } } }
      }`,
      { cursor, limit: pageSize },
    );
    if (!Array.isArray(next?.next_items_page?.items)) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", "Monday returned an invalid census page.");
    for (const item of next.next_items_page.items) if (item?.id) ids.add(String(item.id));
    cursor = toNullableTrimmed(next?.next_items_page?.cursor, { max: 4000 });
  }
  if (Number(board.items_count) > ids.size) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", `Monday reported ${board.items_count} items but returned only ${ids.size}. Retry the sync.`);
  return [...ids];
}

// Read one inexpensive census page. Heavy item hydration uses smaller ID batches
// after the complete census has been durably saved by the import worker.
export async function fetchMondayWorkFlowCensusPage({ boardId, cursor = null } = {}) {
  const data = cursor
    ? await executeMondayQuery(`query WorkFlowMondayCensusNext($cursor: String!) { next_items_page(cursor: $cursor, limit: 500) { cursor items { id updated_at subitems { id updated_at } } } }`, { cursor })
    : await executeMondayQuery(`query WorkFlowMondayCensus($boardIds: [ID!]) { boards(ids: $boardIds) { id items_count items_page(limit: 500) { cursor items { id updated_at subitems { id updated_at } } } } }`, { boardIds: [String(boardId)] });
  const board = data?.boards?.[0];
  const page = cursor ? data?.next_items_page : board?.items_page;
  if (!Array.isArray(page?.items)) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", "Monday returned an invalid census page.");
  return { revisions: page.items.filter((item) => item?.id), ids: page.items.filter((item) => item?.id).map((item) => String(item.id)), cursor: page.cursor || null, expectedCount: cursor ? null : Number(board.items_count) || 0 };
}

export async function fetchMondayWorkFlowItemBatch({ boardId, itemIds = [] } = {}) {
  let items;
  try {
    items = await fetchMondayItemsByIds(itemIds, { strict: true });
  } catch (error) {
    // Monday can fail the root item resolver while the board resolver remains
    // available. Try that resolver once with the same complete projection.
    // Rate limits and authorization failures must never fan out into more calls.
    const internalFailure = [500, 502, 503, 504].includes(error.providerStatus) || (error.providerStatus === 200 && /^internal server error$/i.test(error.message));
    if (error?.code !== "MONDAY_REQUEST_FAILED" || error.retryAfterSeconds || error.retryable === false || !internalFailure) throw error;
    const data = await executeMondayQuery(
      `query WorkFlowMondayBoardItemFallback($boardIds: [ID!], $itemIds: [ID!]) {
        boards(ids: $boardIds) {
          items_page(limit: 100, query_params: { ids: $itemIds }) {
            items { ${buildMondayBoardItemsQuery()} }
          }
        }
      }`,
      { boardIds: [String(boardId)], itemIds: itemIds.map(String) },
    );
    items = (data?.boards?.[0]?.items_page?.items || []).filter(item => item?.id);
  }
  // Some boards return a successful but sparse root items lookup. Recover the
  // missing active census IDs through the board resolver before enforcing coverage.
  const returnedIds = new Set(items.filter((item) => String(item.board?.id) === String(boardId)).map((item) => String(item.id)));
  const recoveryIds = itemIds.filter((id) => !returnedIds.has(String(id)));
  for (let offset = 0; offset < recoveryIds.length; offset += 20) {
    const data = await executeMondayQuery(
      `query WorkFlowMondayBoardItemRecovery($boardIds: [ID!], $itemIds: [ID!]) {
        boards(ids: $boardIds) {
          items_page(limit: 100, query_params: { ids: $itemIds }) {
            items { ${buildMondayBoardItemsQuery()} }
          }
        }
      }`,
      { boardIds: [String(boardId)], itemIds: recoveryIds.slice(offset, offset + 20) },
    );
    items = mergeUniqueMondayItems(items, data?.boards?.[0]?.items_page?.items || []);
  }
  const found = new Set(items.filter((item) => String(item.board?.id) === String(boardId)).map((item) => String(item.id)));
  const missingIds = itemIds.filter((id) => !found.has(String(id)));
  if (missingIds.length) throw Object.assign(createMondayInventoryError("MONDAY_INCOMPLETE_READ", `Monday returned ${items.length} of ${itemIds.length} requested items; ${found.size} matched source board ${boardId}. Returned board IDs: ${[...new Set(items.map((item) => String(item.board?.id || "missing")))].join(", ") || "none"}. No missing items will be archived.`), { details: { missingIds } });
  await hydrateMondayNestedSubitems(items, { strict: true });
  await hydrateMondayUpdateOverflow(items);
  const boardIds = [...new Set(flattenMondayItemTree(items).map((item) => String(item.board?.id || "")).filter((id) => id && id !== String(boardId)))];
  const data = boardIds.length ? await executeMondayQuery(`query WorkFlowMondayBatchSchemas($boardIds: [ID!]) { boards(ids: $boardIds) { id name columns { id title type settings_str } } }`, { boardIds }) : {};
  const subitemBoards = (data.boards || []).filter((board) => board?.id).map((board) => ({ id: String(board.id), name: board.name, columns: (board.columns || []).filter((column) => column?.id).map((column) => ({ id: String(column.id), title: column.title || column.id, type: column.type || "text", settings: toSafeJson(column.settings_str) || {} })) }));
  if (subitemBoards.length !== boardIds.length) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", "Monday did not return every subitem schema.");
  return { items, subitemBoards };
}

function mondayCensusOrder(items, ids) {
  const byId = new Map(items.map(item => [String(item.id), item]));
  const ordered = [];
  for (const id of ids) {
    ordered.push(byId.get(String(id)));
    byId.delete(String(id));
  }
  return ordered.concat([...byId.values()]);
}

export async function fetchMondayBoardForWorkFlow({ boardId, limit = DEFAULT_MONDAY_WORKFLOW_PAGE_LIMIT, archivedItemIds = [] } = {}) {
  const normalizedBoardId = toNullableTrimmed(boardId, { max: 120 });
  if (!normalizedBoardId) throw createMondayInventoryError("MONDAY_BOARD_NOT_CONFIGURED", "A Monday board ID is required.");
  const pageSize = toBoundedInteger(limit, { fallback: DEFAULT_MONDAY_WORKFLOW_PAGE_LIMIT, min: 1, max: DEFAULT_MONDAY_WORKFLOW_PAGE_LIMIT });
  let data = null;
  try {
    data = await executeMondayQuery(
      `query WorkFlowMondayBoard($boardIds: [ID!], $limit: Int!) {
      me { time_zone_identifier } account { first_day_of_the_week }
      boards(ids: $boardIds) {
        id name description workspace_id board_kind state permissions updated_at
        owners { id name email }
        subscribers { id name email }
        team_owners { id name }
        team_subscribers { id name }
        views { id name type access_level filter sort settings settings_str view_specific_data_str tags }
        columns { id title type settings_str }
        groups { id title color archived deleted }
        items_page(limit: $limit) {
          cursor
          items { ${buildMondayBoardItemsQuery()} }
        }
      }
      }`,
      { boardIds: [normalizedBoardId], limit: pageSize },
    );
  } catch (error) {
    if (error?.code !== "MONDAY_REQUEST_FAILED") throw error;
  }
  const board = Array.isArray(data?.boards) ? data.boards[0] : null;
  if (!board?.id) {
    const schema = await fetchMondayBoardSchemaForWorkFlow({ boardId: normalizedBoardId });
    const activeItemIds = await fetchMondayActiveItemIds(normalizedBoardId);
    let items = await fetchMondayItemsByIds(activeItemIds);
    const requestedArchivedIds = [...new Set(archivedItemIds.map(String))];
    if (requestedArchivedIds.length) items = mergeUniqueMondayItems(items, (await fetchMondayItemsByIds(requestedArchivedIds)).filter((item) => String(item.board?.id) === normalizedBoardId));
    const recoveredIds = new Set(items.map((item) => String(item.id)));
    if (activeItemIds.some((id) => !recoveredIds.has(id))) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", "Monday did not return every active item.");
    await hydrateMondayNestedSubitems(items);
    await hydrateMondayUpdateOverflow(items);
    const subitemBoardIds = [...new Set(flattenMondayItemTree(items).map((item) => String(item?.board?.id || "")).filter((id) => id && id !== normalizedBoardId))];
    let subitemBoards = [];
    if (subitemBoardIds.length) {
      const subitemData = await executeMondayQuery(
        `query WorkFlowMondaySubitemSchemasFallback($boardIds: [ID!]) {
          boards(ids: $boardIds) { id name columns { id title type settings_str } }
        }`,
        { boardIds: subitemBoardIds },
      );
      subitemBoards = (subitemData?.boards || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: toNullableTrimmed(entry.name, { max: 300 }) || "Subitems", columns: (entry.columns || []).map((column) => ({ id: String(column.id), title: column.title || column.id, type: column.type || "text", settings: toSafeJson(column.settings_str) || {} })) }));
    }
    return { ...schema, columns: mergeMondayWorkFlowColumns(schema.parentColumns || schema.columns, subitemBoards), subitemBoards, items: mondayCensusOrder(items, activeItemIds), archiveDiscovery: { policyLimitation: "Monday items_page returns active items only; archived items require caller-supplied IDs.", requestedItemIds: requestedArchivedIds, recoveredItemIds: items.filter((item) => item.state === "archived").map((item) => String(item.id)) } };
  }
  let items;
  try {
    items = await collectMondayItemsPage({ initialItems: board.items_page?.items, initialCursor: board.items_page?.cursor, limit: pageSize });
  } catch (error) {
    if (error?.code !== "MONDAY_REQUEST_FAILED") throw error;
    items = mergeUniqueMondayItems([], board.items_page?.items || []);
    const activeItemIds = await fetchMondayActiveItemIds(String(board.id));
    const presentIds = new Set(items.map((item) => String(item.id)));
    items = mergeUniqueMondayItems(items, await fetchMondayItemsByIds(activeItemIds.filter((id) => !presentIds.has(id))));
  }
  // Complex item selections can return a partial page without a cursor when
  // Monday exhausts the query complexity budget. Always reconcile the heavy
  // response against a lightweight ID census; a short page is not proof that
  // the board is complete.
  const activeItemIds = await fetchMondayActiveItemIds(String(board.id));
  const presentIds = new Set(items.map((item) => String(item.id)));
  const missingIds = activeItemIds.filter((id) => !presentIds.has(id));
  if (missingIds.length) items = mergeUniqueMondayItems(items, await fetchMondayItemsByIds(missingIds));
  const recoveredIds = new Set(items.map((item) => String(item.id)));
  if (activeItemIds.some((id) => !recoveredIds.has(id))) throw createMondayInventoryError("MONDAY_INCOMPLETE_READ", "Monday did not return every active item.");
  const requestedArchivedIds = [...new Set((archivedItemIds || []).map((id) => toNullableTrimmed(id, { max: 120 })).filter(Boolean))];
  if (requestedArchivedIds.length) items = mergeUniqueMondayItems(items, (await fetchMondayItemsByIds(requestedArchivedIds)).filter((item) => String(item?.board?.id || "") === String(board.id)));
  await hydrateMondayNestedSubitems(items);
  await hydrateMondayUpdateOverflow(items);
  const subitemBoardIds = [...new Set(items.flatMap((item) => (item.subitems || []).map((subitem) => String(subitem?.board?.id || "")).filter((id) => id && id !== String(board.id))))];
  let subitemBoards = [];
  if (subitemBoardIds.length) {
    const subitemData = await executeMondayQuery(
      `query WorkFlowMondaySubitemSchemas($boardIds: [ID!]) {
        boards(ids: $boardIds) { id name columns { id title type settings_str } }
      }`,
      { boardIds: subitemBoardIds },
    );
    subitemBoards = (subitemData?.boards || []).filter((entry) => entry?.id).map((entry) => ({
      id: String(entry.id),
      name: toNullableTrimmed(entry.name, { max: 300 }) || "Subitems",
      columns: (entry.columns || []).map((column) => ({ id: String(column.id), title: column.title || column.id, type: column.type || "text", settings: toSafeJson(column.settings_str) || {} })),
    }));
  }
  const parentColumns = (board.columns || []).map((column) => ({ id: String(column.id), title: column.title || column.id, type: column.type || "text", settings: toSafeJson(column.settings_str) || {} }));
  return {
    id: String(board.id),
    name: toNullableTrimmed(board.name, { max: 300 }) || "Imported Monday board",
    description: toNullableTrimmed(board.description, { max: 5000 }) || "",
    workspaceId: board.workspace_id ? String(board.workspace_id) : "",
    boardKind: board.board_kind || "public",
    state: board.state || "active",
    permissions: board.permissions || "everyone",
    updatedAt: board.updated_at || null,
    owners: (board.owners || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: entry.name || String(entry.id), email: entry.email || null })),
    subscribers: (board.subscribers || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: entry.name || String(entry.id), email: entry.email || null })),
    teamOwners: (board.team_owners || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: entry.name || String(entry.id) })),
    teamSubscribers: (board.team_subscribers || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: entry.name || String(entry.id) })),
    timezone: data.me?.time_zone_identifier, firstDay: data.account?.first_day_of_the_week,
    views: (board.views || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: entry.name || "Monday view", type: entry.type || "table", accessLevel: entry.access_level || null, filter: entry.filter || null, sort: entry.sort || null, settings: entry.settings || toSafeJson(entry.settings_str) || {}, viewSpecificData: toSafeJson(entry.view_specific_data_str) || entry.view_specific_data_str || null, tags: entry.tags || [] })),
    columns: mergeMondayWorkFlowColumns(parentColumns, subitemBoards),
    parentColumns,
    subitemBoards,
    groups: (board.groups || []).filter((group) => group?.id && !group.deleted).map((group) => ({ id: String(group.id), title: group.title || "Items", color: group.color || "#579bfc", state: group.archived ? "archived" : "active" })),
    archiveDiscovery: { policyLimitation: "Monday items_page returns active items only; archived items require caller-supplied IDs.", requestedItemIds: requestedArchivedIds, recoveredItemIds: items.filter((item) => String(item.state).toLowerCase() === "archived").map((item) => String(item.id)) },
    items: mondayCensusOrder(items, activeItemIds),
  };
}

export async function fetchMondayBoardSchemaForWorkFlow({ boardId } = {}) {
  const normalizedBoardId = toNullableTrimmed(boardId, { max: 120 });
  if (!normalizedBoardId) throw createMondayInventoryError("MONDAY_BOARD_NOT_CONFIGURED", "A Monday board ID is required.");
  const data = await executeMondayQuery(
    `query WorkFlowMondayBoardSchema($boardIds: [ID!]) {
      me { time_zone_identifier } account { first_day_of_the_week }
      boards(ids: $boardIds) {
        id name description workspace_id board_kind state permissions updated_at
        owners { id name email }
        subscribers { id name email }
        team_owners { id name }
        team_subscribers { id name }
        views { id name type access_level filter sort settings settings_str view_specific_data_str tags }
        columns { id title type settings_str }
        groups { id title color archived deleted }
      }
    }`,
    { boardIds: [normalizedBoardId] },
  );
  const board = Array.isArray(data?.boards) ? data.boards[0] : null;
  if (!board?.id) throw createMondayInventoryError("MONDAY_BOARD_NOT_FOUND", "The requested Monday board was not found.");
  const parentColumns = (board.columns || []).map((column) => ({ id: String(column.id), title: column.title || column.id, type: column.type || "text", settings: toSafeJson(column.settings_str) || {} }));
  return {
    id: String(board.id),
    name: toNullableTrimmed(board.name, { max: 300 }) || "Imported Monday board",
    description: toNullableTrimmed(board.description, { max: 5000 }) || "",
    workspaceId: board.workspace_id ? String(board.workspace_id) : "",
    boardKind: board.board_kind || "public",
    state: board.state || "active",
    permissions: board.permissions || "everyone",
    updatedAt: board.updated_at || null,
    owners: (board.owners || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: entry.name || String(entry.id), email: entry.email || null })),
    subscribers: (board.subscribers || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: entry.name || String(entry.id), email: entry.email || null })),
    teamOwners: (board.team_owners || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: entry.name || String(entry.id) })),
    teamSubscribers: (board.team_subscribers || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: entry.name || String(entry.id) })),
    timezone: data.me?.time_zone_identifier, firstDay: data.account?.first_day_of_the_week,
    views: (board.views || []).filter((entry) => entry?.id).map((entry) => ({ id: String(entry.id), name: entry.name || "Monday view", type: entry.type || "table", accessLevel: entry.access_level || null, filter: entry.filter || null, sort: entry.sort || null, settings: entry.settings || toSafeJson(entry.settings_str) || {}, viewSpecificData: toSafeJson(entry.view_specific_data_str) || entry.view_specific_data_str || null, tags: entry.tags || [] })),
    columns: parentColumns.map((column) => ({ ...column, sourceLevel: "item" })),
    parentColumns,
    subitemBoards: [],
    groups: (board.groups || []).filter((group) => group?.id && !group.deleted).map((group) => ({ id: String(group.id), title: group.title || "Items", color: group.color || "#579bfc", state: group.archived ? "archived" : "active" })),
    archiveDiscovery: { policyLimitation: "Monday items_page returns active items only; archived items require caller-supplied IDs.", requestedItemIds: [], recoveredItemIds: [] },
    items: [],
  };
}
