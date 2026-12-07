import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { matchMentions, reviewPool, splitBonus } from "./model";
import { fetchBusinessReview } from "./google";
async function database() {
  const sql = getWorkFlowSql();
  const [row] = await sql`SELECT to_regclass('google_review_bonuses') AS ready`;
  if (!row.ready)
    await sql.transaction((tx) => [
      tx`SELECT pg_advisory_xact_lock(55482187)`,
      tx`CREATE TABLE IF NOT EXISTS review_worker_aliases(worker text PRIMARY KEY, aliases jsonb NOT NULL)`,
      tx`CREATE TABLE IF NOT EXISTS google_review_bonuses(resource text PRIMARY KEY, reviewed_at timestamptz NOT NULL, google_updated timestamptz NOT NULL, comment text NOT NULL, pool int NOT NULL, matches jsonb NOT NULL, allocations jsonb NOT NULL, project text NOT NULL, state text NOT NULL, confirmed_by text, revision integer NOT NULL DEFAULT 1)`,
    ]);
  return sql;
}
async function roster(sql) {
  return sql`SELECT p.*,coalesce(a.aliases,'[]'::jsonb) AS aliases FROM
  (SELECT 'employee:'||id AS key,email AS name FROM portal_users WHERE is_active AND role='admin') p
  LEFT JOIN review_worker_aliases a ON a.worker=p.key ORDER BY p.name,p.key`;
}
export async function recordReview(name) {
  const review = await fetchBusinessReview(name);
  const sql = await database(),
    people = await roster(sql);
  const matches = matchMentions(review.comment, people),
    pool = reviewPool(review);
  // Identify a single past project, then cross-check each named worker
  // against clock records before automatically booking an earned bonus.
  const ids = [
    ...new Set(
      (review.comment || "").match(
        /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi,
      ) || [],
    ),
  ];
  const customer = String(review.reviewer?.displayName || "").trim();
  let project = "";
  if (matches.workers.length && !matches.ambiguous.length && ids.length <= 1) {
    const jobs =
      await sql`SELECT d.id::text FROM installer_dispatches d WHERE d.data->>'kind'='installation'
      AND d.data->>'status'='published' AND (d.data->>'endsAt')::timestamptz<=${review.createTime}::timestamptz
      AND (CASE WHEN ${ids.length === 1} THEN d.id::text=${ids[0]?.toLowerCase() || ""}
        ELSE ${customer.includes(" ") && !review.reviewer?.isAnonymous} AND EXISTS(
          SELECT 1 FROM customers c WHERE (d.data->'customerIds') ? c.id::text AND lower(trim(c.name))=lower(${customer})
        ) END) LIMIT 2`;
    if (jobs.length === 1) {
      const crew =
        await sql`SELECT DISTINCT 'installer:'||installer_id AS key FROM installer_clock_events WHERE dispatch_id=${jobs[0].id}::uuid AND action='clock_in'`;
      if (matches.workers.every((key) => crew.some((p) => p.key === key)))
        project = jobs[0].id;
    }
  }
  const allocations = splitBonus(pool, matches.workers);
  await sql`INSERT INTO google_review_bonuses(resource,reviewed_at,google_updated,comment,pool,matches,allocations,project,state)
  VALUES(${name},${review.createTime},${review.updateTime},${review.comment || ""},${pool},${JSON.stringify(matches)}::jsonb,${JSON.stringify(allocations)}::jsonb,${project},${project ? "Earned" : "Needs verification"})
  ON CONFLICT(resource) DO UPDATE SET google_updated=excluded.google_updated,comment=excluded.comment,pool=excluded.pool,matches=excluded.matches,allocations=excluded.allocations,project=excluded.project,state='Needs verification',confirmed_by=null,revision=google_review_bonuses.revision+1
  WHERE excluded.google_updated>google_review_bonuses.google_updated`;
  return { review: name, poolCents: pool, ...matches, allocations };
}
export async function reviewBonusRegister() {
  const sql = await database();
  return {
    people: await roster(sql),
    reviews:
      await sql`SELECT * FROM google_review_bonuses ORDER BY reviewed_at DESC`,
  };
}
export async function updateBonus(input, actor) {
  const sql = await database(),
    people = await roster(sql);
  const known = new Set(people.map((p) => p.key));
  if (input.action === "aliases") {
    if (!known.has(input.worker)) throw Error("Unknown worker.");
    await sql`INSERT INTO review_worker_aliases VALUES(${input.worker},${JSON.stringify(input.aliases)}::jsonb) ON CONFLICT(worker) DO UPDATE SET aliases=excluded.aliases`;
    return;
  }
  if (input.workers.some((key) => !known.has(key)))
    throw Error("Unknown worker.");
  const [row] =
    await sql`SELECT pool FROM google_review_bonuses WHERE resource=${input.review}`;
  if (!row) throw Error("Review not found.");
  const allocations = splitBonus(row.pool, input.workers);
  const updated =
    await sql`UPDATE google_review_bonuses SET state=${allocations.length ? "Earned" : "Ineligible"},allocations=${JSON.stringify(allocations)}::jsonb,project=${input.project},confirmed_by=${String(actor.id)},revision=revision+1 WHERE resource=${input.review} AND revision=${input.revision} RETURNING resource`;
  if (!updated.length) throw Error("The review changed. Reload before saving.");
}

export async function earnedReviewBonusCents(worker, from, to) {
  const sql = await database();
  const [row] = await sql`SELECT coalesce(sum((share->>'cents')::bigint),0) AS cents
    FROM google_review_bonuses CROSS JOIN LATERAL jsonb_array_elements(allocations) share
    WHERE state='Earned' AND reviewed_at>=${from}::timestamptz AND reviewed_at<${to}::timestamptz
      AND share->>'worker'=${worker}`;
  return Number(row.cents);
}
