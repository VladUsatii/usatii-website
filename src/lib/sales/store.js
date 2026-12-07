import 'server-only';
import { SALES_ANALYSIS_VERSION } from '@/lib/sales/model';
import { randomUUID } from 'node:crypto';
import { neon } from "@/lib/database";
import { ensureStaffSchema } from '@/lib/staff-users';

let ready;
const sqlClient = () => neon(process.env.DATABASE_URL || process.env.POSTGRES_URL);
export async function ensureSalesSchema() {
  if (!ready) ready = (async () => {
    await ensureStaffSchema();
    const sql = sqlClient();
    await sql.transaction(tx => [
      tx`SELECT pg_advisory_xact_lock(7324145)`,
      tx`CREATE TABLE IF NOT EXISTS sales_recordings (
        id UUID PRIMARY KEY, rep_id BIGINT NOT NULL REFERENCES portal_users(id),
        created_by BIGINT NOT NULL REFERENCES portal_users(id), title TEXT NOT NULL,
        team TEXT NOT NULL DEFAULT '', customer_name TEXT NOT NULL DEFAULT '',
        conversation_type TEXT NOT NULL DEFAULT 'in-person', recorded_at TIMESTAMPTZ NOT NULL,
        consent_confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        object_key TEXT, upload_key TEXT, audio_type TEXT, audio_bytes BIGINT,
        duration_seconds DOUBLE PRECISION NOT NULL DEFAULT 0,
        transcript TEXT NOT NULL DEFAULT '', segments JSONB NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','uploaded','processing','ready','failed')),
        outcome TEXT NOT NULL DEFAULT 'unknown' CHECK (outcome IN ('unknown','won','lost','follow-up')),
        analysis JSONB, analysis_model TEXT, analyzed_at TIMESTAMPTZ,
        completed_follow_ups JSONB NOT NULL DEFAULT '[]',
        processing_token UUID, processing_started_at TIMESTAMPTZ, error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      tx`ALTER TABLE sales_recordings ADD COLUMN IF NOT EXISTS won_at TIMESTAMPTZ`,
      tx`ALTER TABLE sales_recordings ADD COLUMN IF NOT EXISTS handoff_customer_id BIGINT`,
      tx`ALTER TABLE sales_recordings ADD COLUMN IF NOT EXISTS script_id UUID`,
      tx`ALTER TABLE sales_recordings ALTER COLUMN rep_id DROP NOT NULL`,
      tx`ALTER TABLE sales_recordings ALTER COLUMN consent_confirmed_at DROP NOT NULL`,
      tx`ALTER TABLE sales_recordings ADD COLUMN IF NOT EXISTS source_provider TEXT`,
      tx`ALTER TABLE sales_recordings ADD COLUMN IF NOT EXISTS source_id TEXT`,
      tx`ALTER TABLE sales_recordings ADD COLUMN IF NOT EXISTS source_user_id TEXT`,
      tx`ALTER TABLE sales_recordings ADD COLUMN IF NOT EXISTS source_rep_name TEXT`,
      tx`ALTER TABLE sales_recordings ADD COLUMN IF NOT EXISTS source_metadata JSONB NOT NULL DEFAULT '{}'`,
      tx`ALTER TABLE sales_recordings ADD COLUMN IF NOT EXISTS source_deleted BOOLEAN NOT NULL DEFAULT FALSE`,
      tx`CREATE UNIQUE INDEX IF NOT EXISTS sales_recordings_source_idx ON sales_recordings(source_provider, source_id) WHERE source_id IS NOT NULL`,
      tx`CREATE INDEX IF NOT EXISTS sales_recordings_date_idx ON sales_recordings(recorded_at DESC)`,
      tx`CREATE INDEX IF NOT EXISTS sales_recordings_rep_idx ON sales_recordings(rep_id, recorded_at DESC)`,
      tx`CREATE TABLE IF NOT EXISTS sales_recording_views (
        recording_id UUID NOT NULL REFERENCES sales_recordings(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(recording_id, user_id)
      )`,
      tx`CREATE TABLE IF NOT EXISTS sales_playlists (
        id UUID PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        created_by BIGINT NOT NULL REFERENCES portal_users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      tx`CREATE TABLE IF NOT EXISTS sales_playlist_recordings (
        playlist_id UUID NOT NULL REFERENCES sales_playlists(id) ON DELETE CASCADE,
        recording_id UUID NOT NULL REFERENCES sales_recordings(id) ON DELETE CASCADE,
        added_by BIGINT NOT NULL REFERENCES portal_users(id), added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY(playlist_id, recording_id)
      )`,
      tx`CREATE TABLE IF NOT EXISTS sales_recording_comments (
        id UUID PRIMARY KEY, recording_id UUID NOT NULL REFERENCES sales_recordings(id) ON DELETE CASCADE,
        author_id BIGINT NOT NULL REFERENCES portal_users(id), body TEXT NOT NULL,
        start_seconds DOUBLE PRECISION, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      tx`CREATE INDEX IF NOT EXISTS sales_recording_comments_recording_idx ON sales_recording_comments(recording_id, created_at)`,
      tx`CREATE TABLE IF NOT EXISTS sales_comment_reads (
        recording_id UUID NOT NULL REFERENCES sales_recordings(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
        read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(recording_id, user_id)
      )`,
    ]);
  })().catch(error => { ready = null; throw error; });
  return ready;
}

export async function listSalesRecords({ from, to, repId = '', team = '', query = '', outcome = '', viewerId, libraryPage = null, sort = 'newest' }) {
  await ensureSalesSchema();
  const sql = sqlClient();
  // Library pages include a filtered total. Analytics callers retain their bounded result set.
  return sql`SELECT CASE WHEN ${libraryPage !== null} THEN count(*) OVER () END AS match_count, r.id, COALESCE(r.rep_id::text, r.source_provider || ':' || r.source_user_id) AS rep_id, COALESCE(u.email, r.source_rep_name) AS rep_name, r.title, r.team, r.customer_name,
    r.conversation_type, r.recorded_at, r.duration_seconds, r.status, r.outcome,
    r.analysis, r.completed_follow_ups, r.analyzed_at, r.created_by::text,
    (r.object_key IS NOT NULL) AS has_audio, (length(r.transcript) > 0) AS has_transcript,
    EXISTS(SELECT 1 FROM sales_recording_views v WHERE v.recording_id = r.id AND v.user_id = ${viewerId}) AS viewed
    FROM sales_recordings r LEFT JOIN portal_users u ON u.id = r.rep_id
    WHERE NOT r.source_deleted AND r.recorded_at >= ${from}::timestamptz AND r.recorded_at < ${to}::timestamptz
      AND (${repId} = '' OR COALESCE(r.rep_id::text, r.source_provider || ':' || r.source_user_id) = ${repId}) AND (${team} = '' OR r.team = ${team})
      AND (${outcome} = '' OR r.outcome = ${outcome})
      AND (${query} = '' OR strpos(lower(r.title || ' ' || r.customer_name || ' ' || COALESCE(u.email,r.source_rep_name,'') || ' ' || r.transcript), lower(${query})) > 0)
    ORDER BY CASE WHEN ${sort} = 'score' THEN (r.analysis->>'overallScore')::numeric END DESC NULLS LAST,
      CASE WHEN ${sort} = 'oldest' THEN r.recorded_at END ASC,
      r.recorded_at DESC, r.id DESC LIMIT ${libraryPage === null ? 2001 : 25} OFFSET ${libraryPage === null ? 0 : (libraryPage - 1) * 25}`;
}
export async function recordingFilterOptions() {
  await ensureSalesSchema();
  const rows = await sqlClient()`SELECT DISTINCT COALESCE(r.rep_id::text, r.source_provider || ':' || r.source_user_id) AS id,
    COALESCE(u.email, r.source_rep_name) AS name, r.team
    FROM sales_recordings r LEFT JOIN portal_users u ON u.id = r.rep_id WHERE NOT r.source_deleted ORDER BY name, r.team`;
  return {
    reps: [...new Map(rows.filter(row => row.id && row.name).map(({id,name}) => [id,{id,name}])).values()],
    teams: [...new Set(rows.map(row => row.team).filter(Boolean))].sort(),
  };
}
export async function markSalesRecordingViewed(recordingId, userId) {
  await sqlClient()`INSERT INTO sales_recording_views(recording_id, user_id) VALUES (${recordingId}::uuid, ${userId})
    ON CONFLICT(recording_id, user_id) DO UPDATE SET viewed_at = NOW()`;
}
export async function getSalesRecord(id) {
  await ensureSalesSchema();
  const [row] = await sqlClient()`SELECT r.*, COALESCE(u.email, r.source_rep_name) AS rep_name, COALESCE(r.rep_id::text, r.source_provider || ':' || r.source_user_id) AS rep_id, r.created_by::text FROM sales_recordings r LEFT JOIN portal_users u ON u.id = r.rep_id WHERE r.id = ${id}::uuid AND NOT r.source_deleted`;
  return row || null;
}
export async function createSalesRecord(input, actor) {
  await ensureSalesSchema();
  const [row] = await sqlClient()`INSERT INTO sales_recordings(id, rep_id, created_by, title, team, customer_name, conversation_type, recorded_at, transcript, script_id)
    VALUES (${randomUUID()}::uuid, ${input.repId || actor.id}, ${actor.id}, ${input.title}, ${input.team}, ${input.customerName}, ${input.conversationType}, ${input.recordedAt}::timestamptz, ${input.transcript}, ${input.scriptId || null}::uuid) RETURNING id`;
  return getSalesRecord(row.id);
}
export async function patchSalesRecord(id, patch) {
  const [row] = await sqlClient()`UPDATE sales_recordings SET
    script_id = CASE WHEN ${patch.scriptId !== undefined} THEN ${patch.scriptId ?? null}::uuid ELSE script_id END,
    title = COALESCE(${patch.title ?? null}, title), team = COALESCE(${patch.team ?? null}, team),
    customer_name = COALESCE(${patch.customerName ?? null}, customer_name),
    won_at = CASE WHEN ${patch.outcome ?? null}::text='won' THEN COALESCE(won_at,now()) WHEN ${patch.outcome ?? null}::text IS NOT NULL THEN NULL ELSE won_at END,
    outcome = COALESCE(${patch.outcome ?? null}, outcome), transcript = COALESCE(${patch.transcript ?? null}, transcript),
    analysis = CASE WHEN ${patch.transcript !== undefined || patch.scriptId !== undefined} THEN NULL ELSE analysis END,
    analyzed_at = CASE WHEN ${patch.transcript !== undefined || patch.scriptId !== undefined} THEN NULL ELSE analyzed_at END,
    segments = CASE WHEN ${patch.transcript !== undefined} THEN '[]'::jsonb ELSE segments END,
    processing_token = CASE WHEN ${patch.transcript !== undefined || patch.scriptId !== undefined} THEN NULL ELSE processing_token END,
    status = CASE WHEN ${patch.transcript !== undefined || patch.scriptId !== undefined} THEN 'draft' ELSE status END,
    completed_follow_ups = CASE WHEN ${patch.transcript !== undefined || patch.scriptId !== undefined} THEN '[]'::jsonb ELSE COALESCE(${patch.completedFollowUps ? JSON.stringify(patch.completedFollowUps) : null}::jsonb, completed_follow_ups) END,
    updated_at = NOW()
    WHERE id = ${id}::uuid AND (status <> 'processing' OR processing_started_at < NOW() - INTERVAL '6 minutes') RETURNING id`;
  return row ? getSalesRecord(id) : null;
}
export async function setSalesUpload(id, key, type, bytes) {
  const [row] = await sqlClient()`UPDATE sales_recordings SET upload_key = ${key}, audio_type = ${type}, audio_bytes = ${bytes}, updated_at = NOW()
    WHERE id = ${id}::uuid AND object_key IS NULL AND status <> 'processing' RETURNING id`;
  return Boolean(row);
}
export async function completeSalesUpload(id, uploadKey, objectKey, duration) {
  const [row] = await sqlClient()`UPDATE sales_recordings SET object_key = ${objectKey}, upload_key = NULL, duration_seconds = ${duration}, status = 'uploaded', updated_at = NOW()
    WHERE id = ${id}::uuid AND upload_key = ${uploadKey} AND object_key IS NULL AND status <> 'processing' RETURNING id`;
  return Boolean(row);
}
export async function claimSalesProcessing(id) {
  const token = randomUUID();
  const [row] = await sqlClient()`UPDATE sales_recordings SET status = 'processing', processing_token = ${token}::uuid, processing_started_at = NOW(), error = NULL
    WHERE id = ${id}::uuid AND (analysis IS NULL OR COALESCE((analysis->>'rubricVersion')::int,0)<${SALES_ANALYSIS_VERSION}) AND (status <> 'processing' OR processing_started_at < NOW() - INTERVAL '6 minutes') RETURNING *`;
  return row ? { token, record: row } : null;
}
export async function claimSalesTranscription(id) {
  const token=randomUUID();
  const [record]=await sqlClient()`UPDATE sales_recordings SET status='processing',processing_token=${token}::uuid,processing_started_at=NOW(),error=NULL
    WHERE id=${id}::uuid AND transcript='' AND object_key IS NOT NULL
      AND (status<>'processing' OR processing_started_at<NOW()-INTERVAL '6 minutes') RETURNING *`;
  return record?{record,token}:null;
}
export async function finishSalesTranscription(id,token,{text='',segments=[],error=null}) {
  const [saved]=await sqlClient()`UPDATE sales_recordings SET
    transcript=CASE WHEN ${!error} AND transcript='' THEN ${text} ELSE transcript END,
    segments=CASE WHEN ${!error} AND transcript='' THEN ${JSON.stringify(segments)}::jsonb ELSE segments END,
    status=CASE WHEN transcript<>'' THEN 'uploaded' ELSE ${error?'failed':'uploaded'} END,
    error=CASE WHEN transcript<>'' THEN NULL ELSE ${error} END,processing_token=NULL,processing_started_at=NULL,updated_at=NOW()
    WHERE id=${id}::uuid AND processing_token=${token}::uuid RETURNING id`;
  return Boolean(saved);
}
export async function saveSalesTranscript(id, token, text, segments) {
  await sqlClient()`UPDATE sales_recordings SET transcript = ${text}, segments = ${JSON.stringify(segments)}::jsonb WHERE id = ${id}::uuid AND processing_token = ${token}::uuid`;
}
export async function finishSalesProcessing(id, token, { analysis, model, error }) {
  await sqlClient()`UPDATE sales_recordings SET status = ${error ? 'failed' : 'ready'}, error = ${error || null},
    analysis = ${analysis ? JSON.stringify(analysis) : null}::jsonb, analysis_model = ${model || null},
    analyzed_at = CASE WHEN ${!error} THEN NOW() ELSE NULL END, processing_token = NULL, updated_at = NOW()
    WHERE id = ${id}::uuid AND processing_token = ${token}::uuid`;
}

export async function listSalesPlaylists() {
  await ensureSalesSchema();
  return sqlClient()`SELECT p.id, p.title, p.description, p.created_at, p.updated_at, u.email AS created_by_name,
    COUNT(pr.recording_id)::int AS recording_count
    FROM sales_playlists p JOIN portal_users u ON u.id = p.created_by
    LEFT JOIN sales_playlist_recordings pr ON pr.playlist_id = p.id
    GROUP BY p.id, u.email ORDER BY p.updated_at DESC`;
}
export async function createSalesPlaylist(input, actorId) {
  await ensureSalesSchema();
  const [row] = await sqlClient()`INSERT INTO sales_playlists(id, title, description, created_by)
    VALUES (${randomUUID()}::uuid, ${input.title}, ${input.description}, ${actorId}) RETURNING *`;
  return row;
}
export async function addSalesPlaylistRecording(playlistId, recordingId, actorId) {
  await ensureSalesSchema();
  const rows = await sqlClient().transaction(tx => [
    tx`INSERT INTO sales_playlist_recordings(playlist_id, recording_id, added_by)
      SELECT p.id, r.id, ${actorId} FROM sales_playlists p CROSS JOIN sales_recordings r
      WHERE p.id = ${playlistId}::uuid AND r.id = ${recordingId}::uuid
      ON CONFLICT(playlist_id, recording_id) DO NOTHING RETURNING playlist_id`,
    tx`UPDATE sales_playlists SET updated_at = NOW() WHERE id = ${playlistId}::uuid RETURNING id`,
  ]);
  return Boolean(rows[1]?.length);
}
export async function getSalesPlaylist(playlistId) {
  await ensureSalesSchema();
  const [playlist] = await sqlClient()`SELECT p.id, p.title, p.description, p.created_at, p.updated_at, u.email AS created_by_name
    FROM sales_playlists p JOIN portal_users u ON u.id = p.created_by WHERE p.id = ${playlistId}::uuid`;
  if (!playlist) return null;
  const recordings = await sqlClient()`SELECT r.id, r.title, r.recorded_at, r.duration_seconds, r.team,
    COALESCE(u.email, r.source_rep_name) AS rep_name, r.analysis, pr.added_at
    FROM sales_playlist_recordings pr JOIN sales_recordings r ON r.id = pr.recording_id
    LEFT JOIN portal_users u ON u.id = r.rep_id WHERE pr.playlist_id = ${playlistId}::uuid AND NOT r.source_deleted
    ORDER BY pr.added_at DESC`;
  return { ...playlist, recordings };
}
export async function listSalesCommentThreads(userId, recordingId = '') {
  await ensureSalesSchema();
  return sqlClient()`SELECT r.id AS recording_id, r.title, COALESCE(r.rep_id::text, r.source_provider || ':' || r.source_user_id) AS rep_id, COALESCE(rep.email, r.source_rep_name) AS rep_name, r.team,
    MAX(c.created_at) AS updated_at, COUNT(c.id)::int AS comment_count,
    BOOL_OR(c.created_at > COALESCE(cr.read_at, 'epoch'::timestamptz) AND c.author_id <> ${userId}) AS unread,
    COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'body', c.body, 'startSeconds', c.start_seconds,
      'createdAt', c.created_at, 'authorId', c.author_id::text, 'authorName', author.email) ORDER BY c.created_at)
      FILTER (WHERE c.id IS NOT NULL), '[]'::jsonb) AS comments
    FROM sales_recordings r LEFT JOIN portal_users rep ON rep.id = r.rep_id
    JOIN sales_recording_comments c ON c.recording_id = r.id
    JOIN portal_users author ON author.id = c.author_id
    LEFT JOIN sales_comment_reads cr ON cr.recording_id = r.id AND cr.user_id = ${userId}
    WHERE NOT r.source_deleted AND (${recordingId} = '' OR r.id = NULLIF(${recordingId}, '')::uuid)
    GROUP BY r.id, rep.email, cr.read_at ORDER BY MAX(c.created_at) DESC`;
}
export async function createSalesComment(input, actorId) {
  await ensureSalesSchema();
  const [row] = await sqlClient()`INSERT INTO sales_recording_comments(id, recording_id, author_id, body, start_seconds)
    SELECT ${randomUUID()}::uuid, r.id, ${actorId}, ${input.body}, ${input.startSeconds}
    FROM sales_recordings r WHERE r.id = ${input.recordingId}::uuid RETURNING *`;
  return row || null;
}
export async function markSalesCommentsRead(userId, recordingId = '') {
  await ensureSalesSchema();
  if (recordingId) {
    await sqlClient()`INSERT INTO sales_comment_reads(recording_id, user_id) VALUES (${recordingId}::uuid, ${userId})
      ON CONFLICT(recording_id, user_id) DO UPDATE SET read_at = NOW()`;
    return;
  }
  await sqlClient()`INSERT INTO sales_comment_reads(recording_id, user_id)
    SELECT DISTINCT recording_id, ${userId} FROM sales_recording_comments
    ON CONFLICT(recording_id, user_id) DO UPDATE SET read_at = NOW()`;
}
