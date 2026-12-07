import "server-only";
import { getAiRuntimeSql } from "@/lib/ai/store";

// Persist the execution boundary before calling the owning service. A completed
// step returns its receipt; an interrupted step must be reconciled, never replayed.
export async function beginAiRunStep({ runId, leaseToken, stepKey, operation, args, readOnly = false }) {
  const sql = await getAiRuntimeSql();
  const rows = await sql`INSERT INTO ai_agent_run_steps(run_id,step_key,operation,arguments_json,status,lease_token)
    SELECT id,${stepKey},${operation},${JSON.stringify(args)}::jsonb,'started',${leaseToken}
    FROM ai_agent_runs WHERE id=${runId} AND status='running' AND lease_token=${leaseToken} AND lease_until>NOW()
    ON CONFLICT(run_id,step_key) DO NOTHING RETURNING *`;
  if (rows[0]) return { execute: true, step: rows[0] };
  const existing = await sql`SELECT s.* FROM ai_agent_run_steps s JOIN ai_agent_runs r ON r.id=s.run_id
    WHERE s.run_id=${runId} AND s.step_key=${stepKey} AND r.status='running' AND r.lease_token=${leaseToken} AND r.lease_until>NOW()`;
  const step = existing[0];
  if (!step) throw Object.assign(new Error("Run lease is no longer valid."), { code: "AI_RUN_LEASE_LOST" });
  if (step.operation !== operation || JSON.stringify(step.arguments_json) !== JSON.stringify(args)) {
    // PostgreSQL JSONB orders keys, so compare semantic objects below instead.
    const canonical = (value) => value && typeof value === "object"
      ? Array.isArray(value) ? value.map(canonical) : Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
    if (step.operation !== operation || JSON.stringify(canonical(step.arguments_json)) !== JSON.stringify(canonical(args))) throw Object.assign(new Error("Step key was reused for a different operation."), { code: "AI_RUN_STEP_CONFLICT" });
  }
  if (readOnly && step.status !== "completed") {
    const reclaimed = await sql`UPDATE ai_agent_run_steps s SET status='started',lease_token=${leaseToken},
        error_json=NULL,updated_at=NOW()
      FROM ai_agent_runs r WHERE s.run_id=r.id AND s.run_id=${runId} AND s.step_key=${stepKey}
        AND s.status IN ('started','failed','uncertain') AND r.status='running'
        AND r.lease_token=${leaseToken} AND r.lease_until>NOW() RETURNING s.*`;
    if (!reclaimed[0]) throw Object.assign(new Error("Read-only step could not be reclaimed."), { code: "AI_RUN_LEASE_LOST" });
    return { execute: true, step: reclaimed[0] };
  }
  return { execute: false, reconcile: step.status !== "completed", step };
}

export async function finishAiRunStep({ runId, leaseToken, stepKey, result, error, uncertain = false }) {
  const sql = await getAiRuntimeSql();
  const status = uncertain ? "uncertain" : error ? "failed" : "completed";
  const rows = await sql`UPDATE ai_agent_run_steps s SET status=${status},result_json=${JSON.stringify(result ?? null)}::jsonb,
      error_json=${JSON.stringify(error ?? null)}::jsonb,updated_at=NOW()
    FROM ai_agent_runs r WHERE s.run_id=r.id AND s.run_id=${runId} AND s.step_key=${stepKey}
      AND s.status='started' AND s.lease_token=${leaseToken} AND r.status='running'
      AND r.lease_token=${leaseToken} AND r.lease_until>NOW() RETURNING s.*`;
  if (!rows[0]) throw Object.assign(new Error("Step cannot be completed by this worker."), { code: "AI_RUN_LEASE_LOST" });
  return rows[0];
}
