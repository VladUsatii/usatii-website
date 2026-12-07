import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureWorkFlowTenant, assertWorkFlowBoardPermission } from "@/lib/workflow-platform/store";
import { getWorkFlowAssetDownload, createWorkFlowAssetForTarget } from "@/lib/workflow-platform/asset-store";
import { getLibraryFile, listLibrary, createLibraryFile, ensureLibrarySchema, filterPrivateLibraryEntries } from "@/lib/library-store";
import { ensureCustomersSchema, createEntry } from "@/lib/customers-store";
import { getCustomerForActor } from "@/lib/government-project-access";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { assertPageAccess } from "@/lib/dashboard-acl-guard";
import { getEffectiveWorkFlowFieldPolicies } from "@/lib/workflow-platform/field-policy";

import { readCustomerObject, validateCustomerFileType } from "@/lib/customer-r2";

const missing = () => Object.assign(new Error("File is unavailable or you do not have access."), { status: 404 });
async function allowed(actor, page, action = "view") {
  const acl = currentDashboardAcl();
  if (acl && String(acl.user.id) === String(actor.id)) return Boolean(acl.pages?.[page]?.[action]);
  try { await assertPageAccess(actor, page, action); return true; } catch (error) { if (error.status === 403) return false; throw error; }
}
async function requirePage(actor, page, action = "view") {
  if (!await allowed(actor, page, action)) throw Object.assign(new Error("You do not have access to this destination."), { status: 403 });
}
function validRef(ref) { return /^(library:\d+|customer:\d+:\d+|workflow:[a-f0-9-]{36})$/.test(String(ref)); }
export function publicFile(file) {
  const { storageKey: _key, checksum: _checksum, ...safe } = file;
  return { ...safe, previewUrl: `/api/dashboard/files/${encodeURIComponent(file.ref)}?action=content` };
}
export async function resolveFile(actor, ref, cache = { customers: new Map(), authors: new Map() }) {
  if (!validRef(ref)) throw missing();
  const [source, id, entryId] = ref.split(":");
  const sql = getWorkFlowSql();
  let file;
  if (source === "library") {
    await requirePage(actor, "library");
    const record = await getLibraryFile(id, { actor });
    if (!record) throw missing();
    file = { ref, source, name: record.name, mimeType: record.mimeType, sizeBytes: record.sizeBytes, storageKey: record.storageKey, private: record.private, createdAt: record.createdAt, authorId: record.createdByUserId, location: "Library" };
  } else if (source === "customer") {
    await requirePage(actor, "customers");
    if (!cache.customers.has(id)) cache.customers.set(id, getCustomerForActor(id, actor).then(customer=>filterPrivateLibraryEntries(customer, actor)));
    const customer = await cache.customers.get(id);
    const entry = customer?.entries?.find(entry => String(entry.id) === entryId && entry.type === "file" && entry.status !== "Archived" && !entry.metadata?.archived);
    if (!entry?.storageKey) throw missing();
    file = { ref, source, name: entry.name || entry.title, mimeType: entry.mimeType, sizeBytes: entry.sizeBytes, storageKey: entry.storageKey, private: entry.metadata?.libraryVisibility === "private", createdAt: entry.createdAt, authorId: entry.createdByUserId, location: customer.name, customerId: id };
  } else {
    await requirePage(actor, "workflow");
    const context = await ensureWorkFlowTenant({ user: actor });
    const record = await getWorkFlowAssetDownload({ context, assetId: id });
    if (record.storageProvider !== "r2_private") throw missing();
    const rows = await sql`SELECT principal.display_name AS author, item.name, item.board_id, link.column_id FROM work_flow.asset_links link JOIN work_flow.items item ON item.id::text=link.target_id AND item.organization_id=link.organization_id LEFT JOIN work_flow.principals principal ON principal.id=link.linked_by_principal_id WHERE link.asset_id=${id} AND link.organization_id=${context.organizationId} AND link.state='active' LIMIT 1`;
    file = { ref, source, name: record.asset.logicalName, mimeType: record.asset.version.contentType, sizeBytes: record.asset.version.sizeBytes, storageKey: record.storageKey, createdAt: record.asset.createdAt, author: rows[0]?.author || "", location: rows[0]?.name || "Work Flow", boardId: rows[0]?.board_id, columnId: rows[0]?.column_id, checksum: record.asset.version.checksumSha256 };
  }
  if (!file?.storageKey) throw missing();
  if (file.authorId) {
    if (!cache.authors.has(file.authorId)) cache.authors.set(file.authorId, sql`SELECT email AS name FROM portal_users WHERE id=${file.authorId} LIMIT 1`);
    const people = await cache.authors.get(file.authorId);
    file.author = people[0]?.name || "Staff";
  }
  return { ...file, author: file.author || "Staff" };
}

// Query candidates on the server, then authorize each source record before returning metadata.
export async function findFiles(actor, { query = "", source = "all", page = 0 } = {}) {
  const sql = getWorkFlowSql(), take = 24, offset = Math.max(0, Math.min(10000, Number(page) || 0)) * take;
  const pattern = `%${String(query).slice(0, 120).replace(/[\\%_]/g, "\\$&")}%`;
  const refs = [];
  let hasMore = false;
  if (["all", "library"].includes(source) && await allowed(actor, "library")) {
    const library = await listLibrary({ actor });
    const files = library.files.filter(file => file.name.toLowerCase().includes(String(query).toLowerCase()));
    refs.push(...files.slice(offset, offset + take).map(file => `library:${file.id}`));
    hasMore ||= files.length > offset + take;
  }
  if (["all", "customer"].includes(source) && await allowed(actor, "customers")) {
    await ensureCustomersSchema();
    const rows = await sql`SELECT id,customer_id FROM customer_entries WHERE type='file' AND storage_key<>'' AND status<>'Archived' AND COALESCE(metadata->>'archived','false')<>'true' AND (name ILIKE ${pattern} OR title ILIKE ${pattern}) ORDER BY created_at DESC,id DESC LIMIT ${take + 1} OFFSET ${offset}`;
    refs.push(...rows.slice(0, take).map(row => `customer:${row.customer_id}:${row.id}`)); hasMore ||= rows.length > take;
  }
  if (["all", "workflow"].includes(source) && await allowed(actor, "workflow")) {
    const context = await ensureWorkFlowTenant({ user: actor });
    const rows = await sql`SELECT id FROM work_flow.assets WHERE organization_id=${context.organizationId} AND state='active' AND logical_name ILIKE ${pattern} ORDER BY created_at DESC,id DESC LIMIT ${take + 1} OFFSET ${offset}`;
    refs.push(...rows.slice(0, take).map(row => `workflow:${row.id}`)); hasMore ||= rows.length > take;
  }
  const cache = { customers: new Map(), authors: new Map() };
  const resolved = await Promise.all(refs.map(async ref => { try { return await resolveFile(actor, ref, cache); } catch (error) { if ([403,404].includes(error.status) || ["NOT_FOUND","ACCESS_DENIED"].includes(error.code)) return null; throw error; } }));
  const seen = new Set();
  const files = resolved.filter(file => file && !seen.has(file.storageKey) && seen.add(file.storageKey)).map(publicFile);
  return { files, hasMore, page: Number(page) || 0 };
}

export async function fileUsage(actor, ref) {
  const file = await resolveFile(actor, ref), sql = getWorkFlowSql(), locations = [], aliases = new Set([ref]);
  if (await allowed(actor, "library")) {
    await ensureLibrarySchema();
    const rows = await sql`SELECT id FROM document_library_files WHERE storage_key=${file.storageKey}`;
    for (const row of rows) {
      try { const linked = await resolveFile(actor, `library:${row.id}`); aliases.add(linked.ref); locations.push({ id: `library:${row.id}`, label: linked.location, detail: linked.name, href: `/dashboard/?tab=library&fileRef=library%3A${row.id}` }); } catch (error) { if (![403,404].includes(error.status) && error.code !== "NOT_FOUND") throw error; }
    }
  }
  if (await allowed(actor, "customers")) {
    await ensureCustomersSchema();
    const rows = await sql`SELECT id,customer_id,kind FROM customer_entries WHERE storage_key=${file.storageKey} AND type='file' AND status<>'Archived' AND COALESCE(metadata->>'archived','false')<>'true' LIMIT 200`;
    for (const row of rows) {
      try { const linked = await resolveFile(actor, `customer:${row.customer_id}:${row.id}`); aliases.add(linked.ref); locations.push({ id: `customer:${row.id}`, label: linked.location, detail: row.kind.replaceAll("_", " "), href: `/dashboard/?tab=customers&customerId=${row.customer_id}&customerSection=${({job_document:"Documents",resource:"Documents",presentation:"Presentations",photo:"Photos",proposal:"Proposal",agreement:"Agreement",inspection:"Inspection",signatures:"Signatures",coc:"Certificates"})[row.kind] || "Documents"}` }); } catch (error) { if (![403,404].includes(error.status) && error.code !== "NOT_FOUND") throw error; }
    }
  }
  if (await allowed(actor, "workflow")) {
    const context = await ensureWorkFlowTenant({ user: actor });
    const rows = await sql`SELECT asset.id, item.id AS item_id,item.name,board.id AS board_id,board.name AS board_name,column_version.label AS column_label FROM work_flow.assets asset JOIN work_flow.asset_versions version ON version.id=asset.active_version_id JOIN work_flow.asset_links link ON link.asset_id=asset.id AND link.state='active' JOIN work_flow.items item ON item.id::text=link.target_id AND item.organization_id=link.organization_id AND item.state<>'deleted' JOIN work_flow.boards board ON board.id=item.board_id AND board.state='active' LEFT JOIN work_flow.column_versions column_version ON column_version.column_id=link.column_id AND column_version.schema_version_id=board.active_schema_version_id WHERE version.storage_key=${file.storageKey} AND asset.organization_id=${context.organizationId} AND asset.state='active' LIMIT 200`;
    for (const row of rows) {
      try { await resolveFile(actor,`workflow:${row.id}`); aliases.add(`workflow:${row.id}`); locations.push({ id: `workflow:${row.id}:${row.item_id}`, label: row.name, detail: `${row.board_name} · ${row.column_label || "Item files"}`, href: `/dashboard/?tab=workflow&board=${row.board_id}&target=item:${row.item_id}&taskId=${row.item_id}` }); } catch (error) { if (![403,404].includes(error.status) && !["ACCESS_DENIED","NOT_FOUND"].includes(error.code)) throw error; }
    }
    // References in discussion remain references: they do not silently grant file access.
    const messages = await sql`SELECT DISTINCT thread.id,thread.board_id,thread.target_id,thread.target_kind,board.name FROM work_flow.updates message JOIN work_flow.threads thread ON thread.id=message.thread_id JOIN work_flow.boards board ON board.id=thread.board_id WHERE message.organization_id=${context.organizationId} AND message.state<>'deleted' AND EXISTS(SELECT 1 FROM unnest(${[...aliases].map(alias=>`rebuildit-file:${alias})`)}::text[]) AS token(value) WHERE POSITION(token.value IN message.body_text)>0) LIMIT 200`;
    for (const row of messages) {
      try { await assertWorkFlowBoardPermission({ ...context, boardId: row.board_id, permission: "item.read" }); locations.push({ id: `discussion:${row.id}`, label: "Discussion", detail: row.name, href: `/dashboard/?tab=workflow&board=${row.board_id}&target=${row.target_kind === "board" ? "board" : "item"}:${row.target_id}${row.target_kind === "item" ? `&taskId=${row.target_id}` : ""}` }); } catch (error) { if (![403,404].includes(error.status) && !["ACCESS_DENIED","NOT_FOUND"].includes(error.code)) throw error; }
    }
  }
  return { file: publicFile(file), locations: [...new Map(locations.map(location => [location.id, location])).values()] };
}

export async function attachExistingFile(actor, input) {
  const file = await resolveFile(actor, input.ref), sql = getWorkFlowSql();
  if (file.private) throw Object.assign(new Error("Private Library files cannot be attached to a shared destination."), { status: 403 });
  if (input.target === "workflow") {
    await requirePage(actor, "workflow", "write");
    const context = await ensureWorkFlowTenant({ user: actor });
    // Asset creation authorizes the specific item and validates its column.
    const bytes = file.checksum ? null : await readCustomerObject(file.storageKey);
    const result = await createWorkFlowAssetForTarget({ context, targetKind: "item", targetId: input.itemId, columnId: input.columnId || null, upload: { pathname: file.storageKey, name: file.name, contentType: file.mimeType, size: file.sizeBytes }, checksumSha256: file.checksum || createHash("sha256").update(bytes).digest("hex"), idempotencyKey: `shared:${context.organizationId}:${input.itemId}:${input.columnId || ""}:${createHash("sha256").update(file.storageKey).digest("hex")}` });
    return { ref: `workflow:${result.assetId}`, ...result };
  }
  if (input.target === "customer") {
    await requirePage(actor, "customers", "write");
    if (!await getCustomerForActor(input.customerId, actor)) throw missing();
    const kind = input.kind || "job_document";
    validateCustomerFileType({ fileName: file.name, contentType: file.mimeType, kind });
    const existing = await sql`SELECT id FROM customer_entries WHERE customer_id=${input.customerId} AND storage_key=${file.storageKey} AND kind=${kind} AND status<>'Archived' LIMIT 1`;
    if (existing[0]) return { ref: `customer:${input.customerId}:${existing[0].id}` };
    const entry = await createEntry(input.customerId, { type: "file", kind, folderId:input.folderId || null, name: file.name, title: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes, storageKey: file.storageKey, metadata: { sourceFileRef: input.ref, storage: "cloudflare_r2", source: file.source } }, actor.id);
    return { ref: `customer:${input.customerId}:${entry.id}`, entry };
  }
  if (input.target === "library") {
    await requirePage(actor, "library", "write");
    await ensureLibrarySchema();
    const existing = await sql`SELECT id FROM document_library_files WHERE storage_key=${file.storageKey} AND folder_id IS NOT DISTINCT FROM ${input.folderId || null}::bigint LIMIT 1`;
    if (existing[0]) { await getLibraryFile(existing[0].id, { actor }); return { ref: `library:${existing[0].id}` }; }
    const saved = await createLibraryFile({ folderId: input.folderId || null, name: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes, storageKey: file.storageKey, actorUserId: actor.id, actor });
    return { ref: `library:${saved.id}`, file: saved };
  }
  throw Object.assign(new Error("Choose a valid attachment destination."), { status: 400 });
}

export async function fileDestinations(actor, { target, query = "", readOnly = false }) {
  const sql = getWorkFlowSql(), pattern = `%${String(query).slice(0,120).replace(/[\\%_]/g,"\\$&")}%`, destinations = [];
  if (target === "library") {
    await requirePage(actor, "library", "write");
    const snapshot = await listLibrary({ actor });
    return { destinations: [{ id: "", label: "All files" }, ...snapshot.folders.filter(folder => !folder.private).map(folder => ({ id: folder.id, label: folder.name }))] };
  }
  if (target === "customer") {
    await requirePage(actor, "customers", readOnly ? "view" : "write"); await ensureCustomersSchema();
    const rows = await sql`SELECT id,name FROM customers WHERE name ILIKE ${pattern} ORDER BY updated_at DESC LIMIT 40`;
    for (const row of rows) if (await getCustomerForActor(String(row.id), actor)) destinations.push({ id: String(row.id), label: row.name, ...(readOnly ? { href: `/dashboard?tab=customers&customerId=${encodeURIComponent(row.id)}` } : {}) });
  } else if (target === "workflow") {
    await requirePage(actor, "workflow", readOnly ? "view" : "write"); const context = await ensureWorkFlowTenant({ user: actor });
    const rows = await sql`SELECT item.id,item.name,item.board_id,board.owner_principal_id,board.name AS board_name FROM work_flow.items item JOIN work_flow.boards board ON board.id=item.board_id AND board.state='active' WHERE item.organization_id=${context.organizationId} AND item.state='active' AND item.name ILIKE ${pattern} ORDER BY item.updated_at DESC LIMIT 60`;
    const boards = new Map();
    for (const row of rows) {
      if (!boards.has(row.board_id)) {
        try {
          await assertWorkFlowBoardPermission({ ...context, boardId: row.board_id, permission: readOnly ? "item.read" : "item.update" });
          if (readOnly) {
            boards.set(row.board_id, []);
          } else {
            const columns = await sql`SELECT column_record.id,version.label FROM work_flow.columns column_record
              JOIN work_flow.boards board ON board.id=column_record.board_id
              JOIN work_flow.column_versions version ON version.column_id=column_record.id AND version.schema_version_id=board.active_schema_version_id
              WHERE board.id=${row.board_id} AND version.field_type_key='asset_refs' AND NOT version.read_only`;
            const policies = await getEffectiveWorkFlowFieldPolicies({ ...context, boardId: row.board_id, ownerPrincipalId: row.owner_principal_id });
            boards.set(row.board_id, columns.filter(column => policies.get(column.id)?.writeEffect !== "deny" &&
              !["deny", "redact"].includes(policies.get(column.id)?.readEffect)));
          }
        } catch (error) {
          if (![403, 404].includes(error.status) && !["ACCESS_DENIED", "NOT_FOUND"].includes(error.code)) throw error;
          boards.set(row.board_id, null);
        }
      }
      if (boards.get(row.board_id)) destinations.push({ id: row.id, label: row.name, detail: row.board_name, columns: boards.get(row.board_id), ...(readOnly ? { href: `/dashboard?tab=workflow&board=${encodeURIComponent(row.board_id)}&target=item:${encodeURIComponent(row.id)}` } : {}) });
    }
  }
  return { destinations };
}
