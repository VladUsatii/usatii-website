import { isPortalOwner } from '@/lib/portal/owner';
import { portalDatabaseUrl } from '@/lib/portal/database';
import "server-only";
import { createHash } from "node:crypto";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";
import { playgroundContext } from "@/lib/playground/context";
import { neon } from "@/lib/database";
import { timedSqlClient } from "@/lib/mobile/timing";
import { notifyActiveStaff } from "@/lib/staff-notifications";

export const BID_TEMPLATE_FOLDER_NAME = "Bid Templates";
export const PROFILE_PHOTOS_FOLDER = "Profile photos";
const DEFAULT_FOLDERS = ["Proposal", "Agreement", "Signatures"];
export const PRIVATE_LIBRARY_FOLDER_NAME = "Private";

let client;
const schemaReady = new Map();

function sql() {
  if (client) return client;
  const url = portalDatabaseUrl();
  if (!url) throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
  client = timedSqlClient(neon(url));
  return client;
}

function clean(value, limit = 300) {
  return String(value || "").trim().slice(0, limit);
}

export function canAccessPrivateLibrary(actor) {
  return isPortalOwner(actor);
}

export function isPrivateLibraryEntry(entry) {
  return entry?.metadata?.source === "library" && entry?.metadata?.libraryVisibility === "private";
}

export function filterPrivateLibraryEntries(customer, actor) {
  if (!customer || canAccessPrivateLibrary(actor)) return customer;
  const privateEntryIds = new Set((customer.entries || []).filter(isPrivateLibraryEntry).map((entry) => String(entry.id)));
  return {
    ...customer,
    entries: (customer.entries || []).filter((entry) => !privateEntryIds.has(String(entry.id))),
    history: (customer.history || []).filter((event) => !privateEntryIds.has(String(event?.details?.entryId || ""))),
  };
}

function mapFolder(row) {
  return row ? {
    id: String(row.id),
    name: row.name,
    parentId: row.parent_id ? String(row.parent_id) : null,
    system: Boolean(row.system),
    visibility: row.visibility || "shared",
    private: row.visibility === "private",
    createdAt: row.created_at,
  } : null;
}

function mapFile(row) {
  return row ? {
    id: String(row.id),
    ...(row.profile_owner && { profilePhoto: true }),
    folderId: row.folder_id ? String(row.folder_id) : null,
    name: row.name,
    mimeType: row.mime_type || "",
    sizeBytes: Number(row.size_bytes || 0),
    ...(row.is_signed !== undefined && { isSigned: row.is_signed, signedFor: row.signed_for || [] }),
    storageKey: row.storage_key,
    visibility: row.folder_visibility || "shared",
    private: row.folder_visibility === "private",
    author: row.author_name || "Staff",
    createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } : null;
}

function assertVisible(resource, actor) {
  if (!resource || (resource.private && !canAccessPrivateLibrary(actor))) {
    throw Object.assign(new Error("Library item not found."), { code: "NOT_FOUND" });
  }
  return resource;
}

export async function ensureLibrarySchema() {
  const mode = playgroundContext()?.mode || "company";
  if (schemaReady.has(mode)) return schemaReady.get(mode);
  const readyPromise = (async () => {
    const q = sql();
    // Bump this version whenever the schema below changes.
    if (await isRuntimeSchemaCurrent(q, "library", 6)) return;
    await q`CREATE TABLE IF NOT EXISTS document_library_folders (id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL UNIQUE,system BOOLEAN NOT NULL DEFAULT FALSE,visibility TEXT NOT NULL DEFAULT 'shared',created_by_user_id BIGINT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await q`ALTER TABLE document_library_folders ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'shared'`;
    await q`CREATE TABLE IF NOT EXISTS document_library_files (id BIGSERIAL PRIMARY KEY,folder_id BIGINT REFERENCES document_library_folders(id) ON DELETE SET NULL,name TEXT NOT NULL,mime_type TEXT NOT NULL DEFAULT '',size_bytes BIGINT NOT NULL DEFAULT 0,storage_key TEXT NOT NULL UNIQUE,created_by_user_id BIGINT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await q`CREATE INDEX IF NOT EXISTS document_library_files_folder_idx ON document_library_files(folder_id,updated_at DESC)`;
    await q`ALTER TABLE document_library_folders ADD COLUMN IF NOT EXISTS parent_id BIGINT REFERENCES document_library_folders(id)`;
    await q`CREATE UNIQUE INDEX IF NOT EXISTS document_library_folder_siblings ON document_library_folders(parent_id,name) NULLS NOT DISTINCT`;
    await q`ALTER TABLE document_library_folders DROP CONSTRAINT IF EXISTS document_library_folders_name_key`;
    await q`CREATE TABLE IF NOT EXISTS document_library_signatures (
      owner_key TEXT PRIMARY KEY, label TEXT NOT NULL, image TEXT NOT NULL, shareable BOOLEAN NOT NULL
    )`;
    await q.transaction((tx) => [
      tx`ALTER TABLE document_library_signatures ADD COLUMN IF NOT EXISTS signature_id TEXT`,
      tx`UPDATE document_library_signatures SET signature_id=owner_key WHERE signature_id IS NULL`,
      tx`ALTER TABLE document_library_signatures ALTER COLUMN signature_id SET NOT NULL`,
      tx`CREATE UNIQUE INDEX IF NOT EXISTS document_library_signature_id ON document_library_signatures(signature_id)`,
      tx`ALTER TABLE document_library_signatures DROP CONSTRAINT IF EXISTS document_library_signatures_pkey`,
    ]);
    await q`CREATE TABLE IF NOT EXISTS document_library_signing_events (
      id BIGSERIAL PRIMARY KEY, file_id BIGINT NOT NULL, actor_email TEXT NOT NULL,
      signature_owners TEXT[] NOT NULL, source_key TEXT NOT NULL, signed_key TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    await q`ALTER TABLE document_library_signing_events ADD COLUMN IF NOT EXISTS verification_id UUID`;
    await q`ALTER TABLE document_library_signing_events ADD COLUMN IF NOT EXISTS attestations JSONB`;
    await q`CREATE UNIQUE INDEX IF NOT EXISTS document_library_signing_verification ON document_library_signing_events(verification_id)`;
    await q`CREATE TABLE IF NOT EXISTS document_library_pdf_edits (
      edited_key TEXT PRIMARY KEY, source_key TEXT NOT NULL
    )`;
    for (const name of DEFAULT_FOLDERS) {
      await q`INSERT INTO document_library_folders(name,system,visibility) VALUES(${name},TRUE,'shared') ON CONFLICT(parent_id,name) DO UPDATE SET system=TRUE,visibility='shared'`;
    }
    await q`INSERT INTO document_library_folders(name,system,visibility) VALUES(${PRIVATE_LIBRARY_FOLDER_NAME},TRUE,'private') ON CONFLICT(parent_id,name) DO UPDATE SET system=TRUE,visibility='private'`;
    await q`INSERT INTO document_library_folders(name,system,visibility) VALUES(${PROFILE_PHOTOS_FOLDER},TRUE,'private') ON CONFLICT(parent_id,name) DO UPDATE SET system=TRUE,visibility='private'`;
    await q`ALTER TABLE document_library_files ADD COLUMN IF NOT EXISTS profile_owner TEXT`;
    await q`CREATE UNIQUE INDEX IF NOT EXISTS library_profile_owner ON document_library_files(profile_owner)`;
    await markRuntimeSchemaCurrent(q, "library", 6);
  })();
  schemaReady.set(mode, readyPromise);
  try {
    await readyPromise;
  } catch (error) {
    schemaReady.delete(mode);
    throw error;
  }
}

export async function canReadProfilePhoto(key, viewer) {
  await ensureLibrarySchema();
  const rows = await sql()`SELECT 1 FROM document_library_files WHERE storage_key=${key} AND profile_owner IS NOT NULL
    AND (${viewer.role !== "installer"} OR profile_owner=${"installer:" + viewer.id}) LIMIT 1`;
  return rows.length > 0;
}

// The account lock serializes simultaneous photo replacements for the same person.
export async function recordLibraryProfilePhoto({ user, installer, key, url, size }) {
  await ensureLibrarySchema();
  const owner = (installer ? "installer:" : "staff:") + user.id;
  const table = installer ? "installer_users" : "staff_users";
  const [, previous, saved] = await sql().transaction(tx => [
    tx.query(`SELECT id FROM ${table} WHERE id=$1 AND status='active' FOR UPDATE`, [user.id]),
    tx`SELECT storage_key FROM document_library_files WHERE profile_owner=${owner}`,
    tx.query(`WITH folder AS (
        SELECT id FROM document_library_folders WHERE name=$1 AND parent_id IS NULL AND system AND visibility='private'
      ), updated AS (
        UPDATE ${table} SET profile_photo_url=$2,updated_at=NOW() WHERE id=$3 AND status='active' AND EXISTS(SELECT 1 FROM folder)
        RETURNING id,name,email
      )
      INSERT INTO document_library_files(folder_id,name,mime_type,size_bytes,storage_key,created_by_user_id,profile_owner)
      SELECT folder.id,COALESCE(NULLIF(updated.name,''),updated.email)||'.jpg','image/jpeg',$4,$5,$6,$7 FROM folder CROSS JOIN updated
      ON CONFLICT(profile_owner) DO UPDATE SET folder_id=excluded.folder_id,name=excluded.name,size_bytes=excluded.size_bytes,
        storage_key=excluded.storage_key,updated_at=NOW() RETURNING id`,
      [PROFILE_PHOTOS_FOLDER,url,user.id,size,key,installer ? null : user.id,owner]),
  ]);
  if (!saved.length) throw new Error("Unable to save the profile photo.");
  return previous[0]?.storage_key;
}

async function readLibraryFolders(actor) {
  const rows = await sql()`SELECT * FROM document_library_folders ORDER BY system DESC,name`;
  const allowPrivate = canAccessPrivateLibrary(actor);
  return rows.map(mapFolder).filter(folder => allowPrivate || !folder.private);
}

export async function listLibraryFolders({ actor }) {
  await ensureLibrarySchema();
  return readLibraryFolders(actor);
}

export async function listLibrary({ actor } = {}) {
  await ensureLibrarySchema();
  const [folders, fileRows] = await Promise.all([
    readLibraryFolders(actor),
    sql()`WITH RECURSIVE version_links AS (
      SELECT signed_key AS output_key, source_key FROM document_library_signing_events
      UNION ALL
      SELECT edited_key, source_key FROM document_library_pdf_edits
    ), file_history AS (
      SELECT id AS library_id, storage_key AS version_key FROM document_library_files
      UNION ALL
      SELECT history.library_id, link.source_key FROM file_history history
      JOIN version_links link ON link.output_key = history.version_key
    ), signing_summary AS (
      SELECT history.library_id, array_agg(DISTINCT signer.name ORDER BY signer.name)
        FILTER (WHERE signer.name <> '') AS signed_for
      FROM file_history history
      JOIN document_library_signing_events event ON event.signed_key = history.version_key
      LEFT JOIN LATERAL (
        SELECT trim(stamp->>'signerName') AS name
        FROM jsonb_array_elements(event.attestations) AS stamp
        UNION
        SELECT trim(staff.email) AS name
        FROM unnest(event.signature_owners) AS owner(key)
        JOIN portal_users staff ON staff.id::text = owner.key
        WHERE event.attestations IS NULL
      ) signer ON TRUE
      GROUP BY history.library_id
    )
    SELECT file.*, actor.email AS author_name, COALESCE(folder.visibility,'shared') AS folder_visibility,
      summary.library_id IS NOT NULL AS is_signed, summary.signed_for
    FROM document_library_files file
    LEFT JOIN portal_users actor ON actor.id=file.created_by_user_id
    LEFT JOIN document_library_folders folder ON folder.id=file.folder_id
    LEFT JOIN signing_summary summary ON summary.library_id=file.id
    ORDER BY file.updated_at DESC`,
  ]);
  const allowPrivate = canAccessPrivateLibrary(actor);
  return {
    folders,
    files: fileRows.map(mapFile).filter((file) => allowPrivate || !file.private),
  };
}

export async function createLibraryFolder({ name, parentId = null, actorUserId, actor } = {}) {
  await ensureLibrarySchema();
  const value = clean(name, 120);
  if (!value) throw Object.assign(new Error("Folder name is required."), { code: "VALIDATION" });
  if (!parentId && [PRIVATE_LIBRARY_FOLDER_NAME, PROFILE_PHOTOS_FOLDER].some(name => name.toLowerCase() === value.toLowerCase())) {
    throw Object.assign(new Error("This name is reserved for a protected system folder."), { code: "CONFLICT" });
  }
  const parent = parentId ? await getLibraryFolder(parentId, { actor }) : null;
  const rows = await sql()`INSERT INTO document_library_folders(name,parent_id,created_by_user_id,visibility)
    VALUES(${value},${parentId},${actorUserId || null},${parent?.visibility || "shared"})
    ON CONFLICT(parent_id,name) DO UPDATE SET updated_at=NOW() RETURNING *`;
  return mapFolder(rows[0]);
}

export async function getLibraryFolder(id, { actor } = {}) {
  await ensureLibrarySchema();
  const rows = await sql()`SELECT * FROM document_library_folders WHERE id=${id} LIMIT 1`;
  return assertVisible(mapFolder(rows[0]), actor);
}

export async function createLibraryFile({ folderId = null, name, mimeType, sizeBytes, storageKey, actorUserId, actor, notifyStaff = true } = {}) {
  await ensureLibrarySchema();
  const fileName = clean(name);
  const key = clean(storageKey, 1000);
  if (!fileName || !key) throw Object.assign(new Error("Invalid library file."), { code: "VALIDATION" });
  if (folderId) await getLibraryFolder(folderId, { actor });
  const rows = await sql()`INSERT INTO document_library_files(folder_id,name,mime_type,size_bytes,storage_key,created_by_user_id) VALUES(${folderId || null},${fileName},${clean(mimeType, 180)},${Math.max(0, Number(sizeBytes) || 0)},${key},${actorUserId || null}) RETURNING *`;
  const file = await getLibraryFile(rows[0].id, { actor });
  if (notifyStaff && file && !file.private) {
    await notifyActiveStaff({ eventType: "library_file_added", summary: `${file.name} was added to the Library.`, fieldDiff: { fileId: file.id }, excludeUserId: actorUserId });
  }
  return file;
}

export async function getLibraryFilesByIds(ids = [], { actor } = {}) {
  await ensureLibrarySchema();
  const normalized = [...new Set(ids.map(String).filter((id) => /^\d+$/.test(id)))];
  if (!normalized.length) return [];
  const rows = await sql()`SELECT file.*,COALESCE(folder.visibility,'shared') AS folder_visibility FROM document_library_files file LEFT JOIN document_library_folders folder ON folder.id=file.folder_id WHERE file.id=ANY(${normalized}::bigint[]) ORDER BY file.updated_at DESC`;
  const allowPrivate = canAccessPrivateLibrary(actor);
  return rows.map(mapFile).filter((file) => allowPrivate || !file.private);
}

export async function listBidTemplateFiles() {
  await ensureLibrarySchema();
  const rows = await sql()`SELECT file.*,folder.visibility AS folder_visibility
    FROM document_library_files file
    JOIN document_library_folders folder ON folder.id=file.folder_id
    WHERE folder.parent_id IS NULL AND LOWER(folder.name)=LOWER(${BID_TEMPLATE_FOLDER_NAME})
    ORDER BY file.name,file.updated_at DESC`;
  return rows.map(mapFile);
}

export async function getLibraryFile(id, { actor } = {}) {
  const files = await getLibraryFilesByIds([id], { actor });
  return files[0] || null;
}

export async function getLibraryAgreementHistory(file) {
  const q = sql();
  const [folders, versions] = await Promise.all([
    q`WITH RECURSIVE ancestors AS (
      SELECT id, name, parent_id FROM document_library_folders WHERE id=${file.folderId}
      UNION
      SELECT folder.id, folder.name, folder.parent_id FROM document_library_folders folder
      JOIN ancestors ON folder.id=ancestors.parent_id
    ) SELECT name FROM ancestors`,
    q`WITH RECURSIVE versions AS (
      SELECT ${file.storageKey}::text AS object_key, 0 AS depth, NULL::text AS change, NULL::timestamptz AS changed_at
      UNION ALL
      SELECT source.source_key, versions.depth+1, source.change, source.changed_at FROM versions
      JOIN LATERAL (
        SELECT source_key, 'Signed in Library'::text AS change, created_at AS changed_at
        FROM document_library_signing_events WHERE signed_key=versions.object_key AND file_id=${file.id}
        UNION ALL
        SELECT source_key, 'Edited in Library'::text, NULL::timestamptz
        FROM document_library_pdf_edits WHERE edited_key=versions.object_key
      ) source ON TRUE WHERE versions.depth<10
    ) SELECT * FROM versions ORDER BY depth`,
  ]);
  return { folderNames: folders.map(({ name }) => name), versions };
}

export async function findOwnedLibraryFileByStorageKey(storageKey, actor) {
  await ensureLibrarySchema();
  const [row] = await sql()`SELECT id FROM document_library_files WHERE storage_key=${storageKey} AND created_by_user_id=${actor.id}`;
  return row ? getLibraryFile(row.id, { actor }) : null;
}

export function assertLibraryFileEditable(file) {
  if (file?.profilePhoto) throw Object.assign(new Error("Change this photo from its account profile."), {code:"CONFLICT",status:409});
}

export async function moveLibraryFile({ fileId, folderId = null, actor } = {}) {
  await ensureLibrarySchema();
  assertLibraryFileEditable(assertVisible(await getLibraryFile(fileId, { actor }), actor));
  if (folderId) await getLibraryFolder(folderId, { actor });
  await sql()`UPDATE document_library_files SET folder_id=${folderId || null},updated_at=NOW() WHERE id=${fileId}`;
  return getLibraryFile(fileId, { actor });
}

export async function renameLibraryFile({ fileId, name, actor } = {}) {
  const value = clean(name);
  if (!value) throw Object.assign(new Error("File name is required."), { code: "VALIDATION" });
  assertLibraryFileEditable(assertVisible(await getLibraryFile(fileId, { actor }), actor));
  await sql()`UPDATE document_library_files SET name=${value},updated_at=NOW() WHERE id=${fileId}`;
  return getLibraryFile(fileId, { actor });
}

export async function renameLibraryFolder({ folderId, name, actor } = {}) {
  const value = clean(name, 120);
  if (!value) throw Object.assign(new Error("Folder name is required."), { code: "VALIDATION" });
  await getLibraryFolder(folderId, { actor });
  const rows = await sql()`UPDATE document_library_folders SET name=${value},updated_at=NOW() WHERE id=${folderId} AND system=FALSE RETURNING *`;
  return mapFolder(rows[0]);
}

export function libraryFileDeletionRevision(file) {
  return createHash("sha256").update(JSON.stringify([file.id, file.name, file.folderId, file.visibility, file.storageKey, file.updatedAt])).digest("hex");
}

export async function deleteLibraryFile(fileId, { actor, expectedRevision = null } = {}) {
  const file = assertVisible(await getLibraryFile(fileId, { actor }), actor);
  assertLibraryFileEditable(file);
  if (expectedRevision !== null) {
    const changed = () => Object.assign(new Error("The Library file changed. Review it again before deleting."), { code: "CONFLICT", status: 409 });
    if (libraryFileDeletionRevision(file) !== expectedRevision) throw changed();
    const [row] = await sql()`DELETE FROM document_library_files f WHERE f.id=${fileId}
      AND f.name=${file.name} AND f.storage_key=${file.storageKey}
      AND f.folder_id IS NOT DISTINCT FROM ${file.folderId}::bigint
      AND date_trunc('milliseconds',f.updated_at)=date_trunc('milliseconds',${file.updatedAt}::timestamptz)
      AND COALESCE((SELECT visibility FROM document_library_folders WHERE id=f.folder_id),'shared')=${file.visibility}
      RETURNING f.*`;
    if (!row) throw changed();
    return mapFile(row);
  }
  const rows = await sql()`DELETE FROM document_library_files WHERE id=${fileId} RETURNING *`;
  return mapFile(rows[0]);
}

export async function deleteLibraryFolder(folderId, { actor, emptyFolderReview = null } = {}) {
  const folder = await getLibraryFolder(folderId, { actor });
  if (folder.system) return null;
  if (emptyFolderReview) {
    const [, rows] = await sql().transaction(q => [
      q`SELECT id FROM document_library_folders WHERE id=${folderId} FOR UPDATE`,
      q`DELETE FROM document_library_folders f WHERE f.id=${folderId} AND f.system=FALSE
        AND f.name=${emptyFolderReview.name} AND f.visibility=${emptyFolderReview.visibility}
        AND f.parent_id IS NOT DISTINCT FROM ${emptyFolderReview.parentId}::bigint
        AND NOT EXISTS (SELECT 1 FROM document_library_folders c WHERE c.parent_id=f.id)
        AND NOT EXISTS (SELECT 1 FROM document_library_files d WHERE d.folder_id=f.id)
        RETURNING f.*`,
    ]);
    if (!rows[0]) throw Object.assign(new Error("The folder changed or contains files or subfolders."), { code: "CONFLICT", status: 409 });
    return mapFolder(rows[0]);
  }
  const children = await sql()`SELECT 1 FROM document_library_folders WHERE parent_id=${folderId} LIMIT 1`;
  if (children.length) throw Object.assign(new Error("Delete subfolders first."), { code: "CONFLICT" });
  if (!folder.private) {
    const rows = await sql()`DELETE FROM document_library_folders WHERE id=${folderId} AND system=FALSE RETURNING *`;
    return mapFolder(rows[0]);
  }
  // Lock the folder before moving its files so a concurrent upload cannot fall back to the public root.
  const [, , rows] = await sql().transaction((q) => [
    q`SELECT id FROM document_library_folders WHERE id=${folderId} FOR UPDATE`,
    q`UPDATE document_library_files SET folder_id=${folder.parentId},updated_at=NOW() WHERE folder_id=${folderId}`,
    q`DELETE FROM document_library_folders WHERE id=${folderId} AND system=FALSE RETURNING *`,
  ]);
  return mapFolder(rows[0]);
}


export async function listLibrarySignatures(ownerKey, canDelegate) {
  await ensureLibrarySchema();
  return sql()`SELECT signature_id AS id, owner_key AS "ownerKey", label, image, md5(image) AS version
    FROM document_library_signatures WHERE owner_key=${ownerKey} OR (${canDelegate} AND shareable)
    ORDER BY label, signature_id`;
}

export async function saveLibrarySignature({ ownerKey, label, image, shareable }) {
  await ensureLibrarySchema();
  await sql()`INSERT INTO document_library_signatures(signature_id,owner_key,label,image,shareable)
    VALUES(${crypto.randomUUID()},${ownerKey},${label},${image},${shareable})`;
}

export async function updateLibrarySignature({ id, version, image }, { ownerKey, canDelegate }) {
  await ensureLibrarySchema();
  const rows = await sql()`UPDATE document_library_signatures SET image=${image}
    WHERE signature_id=${id} AND md5(image)=${version}
    AND (owner_key=${ownerKey} OR (${canDelegate} AND shareable)) RETURNING signature_id`;
  return rows.length > 0;
}

export async function removeLibrarySignature(id, { ownerKey, canDelegate }) {
  await ensureLibrarySchema();
  const rows = await sql()`DELETE FROM document_library_signatures WHERE signature_id=${id}
    AND (owner_key=${ownerKey} OR (${canDelegate} AND shareable)) RETURNING signature_id`;
  return rows.length > 0;
}

export async function replaceSignedLibraryFile({ file, storageKey, sizeBytes, actorEmail, signatureOwners, verificationId, signedAt, attestations }) {
  const rows = await sql()`WITH updated AS (
    UPDATE document_library_files SET storage_key=${storageKey}, size_bytes=${sizeBytes}, updated_at=NOW()
    WHERE id=${file.id} AND storage_key=${file.storageKey} AND folder_id IS NOT DISTINCT FROM ${file.folderId}::bigint
    RETURNING id
  )
  INSERT INTO document_library_signing_events(file_id,actor_email,signature_owners,source_key,signed_key,verification_id,created_at,attestations)
    SELECT id,${actorEmail},${signatureOwners}::text[],${file.storageKey},${storageKey},${verificationId}::uuid,${signedAt}::timestamptz,${JSON.stringify(attestations)}::jsonb FROM updated RETURNING id`;
  return rows.length > 0;
}


export async function replaceEditedLibraryPdf({ file, storageKey, sizeBytes }) {
  const rows = await sql()`WITH updated AS (
    UPDATE document_library_files
    SET storage_key=${storageKey}, size_bytes=${sizeBytes}, mime_type='application/pdf', updated_at=NOW()
    WHERE id=${file.id} AND storage_key=${file.storageKey} AND folder_id IS NOT DISTINCT FROM ${file.folderId}::bigint
    RETURNING id
  )
  INSERT INTO document_library_pdf_edits(edited_key, source_key)
    SELECT ${storageKey}, ${file.storageKey} FROM updated RETURNING edited_key`;
  return rows.length > 0;
}

let signatureRequestsReady;

async function signatureRequestSql() {
  await ensureLibrarySchema();
  signatureRequestsReady ||= sql()`
    CREATE TABLE IF NOT EXISTS document_library_signature_requests (
      token_hash TEXT PRIMARY KEY, code_hash TEXT NOT NULL,
      file_id BIGINT NOT NULL REFERENCES document_library_files(id) ON DELETE CASCADE,
      source_key TEXT NOT NULL, folder_id BIGINT, private BOOLEAN NOT NULL,
      requester_id BIGINT NOT NULL, requester_email TEXT NOT NULL, recipient TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL, completed_at TIMESTAMPTZ
    )
  `.catch((error) => { signatureRequestsReady = null; throw error; });
  await signatureRequestsReady;
  return sql();
}

export async function createLibrarySignatureRequest({ tokenHash, codeHash, file, actor, recipient }) {
  const q = await signatureRequestSql();
  await q`INSERT INTO document_library_signature_requests
    (token_hash, code_hash, file_id, source_key, folder_id, private, requester_id, requester_email, recipient, expires_at)
    VALUES (${tokenHash}, ${codeHash}, ${file.id}, ${file.storageKey}, ${file.folderId}, ${Boolean(file.private)},
      ${actor.id}, ${actor.email}, ${recipient}, NOW() + INTERVAL '7 days')`;
}

export async function readLibrarySignatureRequest(tokenHash, codeHash) {
  const q = await signatureRequestSql();
  const [request] = await q`SELECT * FROM document_library_signature_requests
    WHERE token_hash=${tokenHash} AND code_hash=${codeHash} AND expires_at>NOW()`;
  return request || null;
}

export async function revokeLibrarySignatureRequest(tokenHash) {
  const q = await signatureRequestSql();
  await q`DELETE FROM document_library_signature_requests WHERE token_hash=${tokenHash} AND completed_at IS NULL`;
}

export async function completeLibrarySignatureRequest({ request, file, storageKey, sizeBytes, attestation }) {
  const q = await signatureRequestSql();
  // The file compare-and-swap, signing history and one-time redemption commit together.
  const rows = await q`WITH updated AS (
    UPDATE document_library_files SET storage_key=${storageKey}, size_bytes=${sizeBytes}, updated_at=NOW()
    WHERE id=${file.id} AND storage_key=${file.storageKey} AND folder_id IS NOT DISTINCT FROM ${file.folderId}::bigint
      AND EXISTS (SELECT 1 FROM document_library_signature_requests
        WHERE token_hash=${request.token_hash} AND completed_at IS NULL AND source_key=${file.storageKey} AND expires_at>NOW())
      AND COALESCE((SELECT visibility FROM document_library_folders WHERE id=document_library_files.folder_id),'shared')
          =${file.private ? "private" : "shared"}
    RETURNING id
  ), advanced AS (
    UPDATE document_library_signature_requests r SET source_key=${storageKey},
      completed_at=CASE WHEN r.token_hash=${request.token_hash} THEN NOW() ELSE r.completed_at END
    FROM updated WHERE r.file_id=updated.id AND r.source_key=${file.storageKey}
      AND r.folder_id IS NOT DISTINCT FROM ${file.folderId}::bigint AND r.private=${Boolean(file.private)}
      AND r.completed_at IS NULL AND r.expires_at>NOW()
  )
  INSERT INTO document_library_signing_events
    (file_id, actor_email, signature_owners, source_key, signed_key, verification_id, created_at, attestations)
    SELECT id,${request.recipient},${[request.recipient]}::text[],${file.storageKey},${storageKey},
      ${attestation.verificationId}::uuid,${attestation.signedAt}::timestamptz,${JSON.stringify([attestation])}::jsonb
    FROM updated RETURNING id`;
  return rows.length > 0;
}
