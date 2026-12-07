// Shared checklist and ranking rules. Completion is independent of old work reviews.
export function completedGuideSteps(record, guide) {
  if (!record || !guide) return [];
  const raw = Array.isArray(record.completed_steps) ? record.completed_steps :
    Array.from({ length: record.status === 'completed' ? guide.steps.length : Math.min(Number(record.step_index) || 0, guide.steps.length - 1) }, (_, i) => i);
  return [...new Set(raw.filter(i => Number.isInteger(i) && i >= 0 && i < guide.steps.length))].sort((a, b) => a - b);
}
export function guideProgress(record, guide) {
  const steps = completedGuideSteps(record, guide);
  return { steps, count: steps.length, total: guide.steps.length, percent: Math.round(steps.length / guide.steps.length * 100), complete: steps.length === guide.steps.length };
}
export function learningLevel(completed) {
  return completed >= 30 ? 'Dashboard expert' : completed >= 15 ? 'Team mentor' : completed >= 5 ? 'Skilled explorer' : completed >= 1 ? 'Rising learner' : 'Getting started';
}
export function rankGuideEmployees(employees, records, guides) {
  const catalog = new Map(guides.map(g => [g.id, g]));
  const byUser = new Map();
  for (const record of records) {
    if (!catalog.has(record.guide_id)) continue;
    if (!byUser.has(String(record.user_id))) byUser.set(String(record.user_id), new Map());
    byUser.get(String(record.user_id)).set(record.guide_id, record);
  }
  const totalSteps = guides.reduce((sum, g) => sum + g.steps.length, 0);
  const rows = employees.map(employee => {
    const entries = byUser.get(String(employee.id)) || new Map();
    let completed = 0, steps = 0, started = 0;
    for (const [id, record] of entries) {
      const progress = guideProgress(record, catalog.get(id));
      steps += progress.count; completed += Number(progress.complete); started += Number(progress.count > 0 && !progress.complete);
    }
    return { ...employee, id: String(employee.id), completed, steps, started, xp: steps * 10 + completed * 50, percent: totalSteps ? Math.round(steps / totalSteps * 1000) / 10 : 0, totalGuides: guides.length, level: learningLevel(completed) };
  }).sort((a, b) => b.xp - a.xp || b.completed - a.completed || a.name.localeCompare(b.name));
  return rows.map(row => ({ ...row, rank: row.xp ? rows.findIndex(other => other.xp === row.xp) + 1 : null }));
}
