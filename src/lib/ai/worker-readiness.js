import "server-only";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";

// Read queue state without initializing AI, browser, accounting, or staff stores.
// No cached negative result: a newly queued job is visible on the next tick.
export async function inspectAiWorkerReadiness() {
  const sql = getWorkFlowSql();
  try {
    const [row] = await sql`
      SELECT
        EXISTS(SELECT 1 FROM ai_agent_runs WHERE status IN ('queued','running')) AS runs,
        EXISTS(SELECT 1 FROM ai_agent_runs WHERE status='waiting_for_approval') AS approvals,
        EXISTS(SELECT 1 FROM ai_agent_runs WHERE status='waiting_for_browser') AS browser,
        EXISTS(SELECT 1 FROM ai_conversation_continuations WHERE attempts<5 AND
          ((status='pending' AND available_at<=NOW()) OR
           (status='processing' AND claimed_at<NOW()-INTERVAL '5 minutes'))) AS legacy
    `;
    if (!row) throw new Error("AI worker readiness returned no result.");
    return row;
  } catch (error) {
    // A fresh database still needs the original workers to initialize schemas.
    if (error?.code === "42P01") return { runs: true, approvals: true, browser: true, legacy: true };
    throw error;
  }
}
