export const RUN_TRANSITIONS = {
  queued: ["running", "paused", "cancelled"],
  running: ["queued", "waiting_for_user", "waiting_for_approval", "waiting_for_auth", "waiting_for_browser", "paused", "completed", "failed", "cancelled"],
  waiting_for_user: ["queued", "paused", "cancelled"],
  waiting_for_approval: ["queued", "paused", "cancelled"],
  waiting_for_auth: ["queued", "paused", "cancelled"],
  waiting_for_browser: ["queued", "paused", "cancelled"],
  paused: ["queued", "cancelled"],
  completed: [], failed: ["queued", "cancelled"], cancelled: [],
};

export function assertRunTransition(from, to) {
  if (!RUN_TRANSITIONS[from]?.includes(to)) throw Object.assign(new Error(`Cannot transition a run from ${from} to ${to}.`), { code: "AI_RUN_INVALID_TRANSITION" });
}
