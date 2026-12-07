function graphError(message, code, details = {}) {
  return Object.assign(new Error(message), { code, status: 409, details });
}

export function topologicalWorkFlowOrder(nodes, edges) {
  const ids = [...new Set(nodes.map(String))];
  const known = new Set(ids);
  const outgoing = new Map(ids.map((id) => [id, []]));
  const indegree = new Map(ids.map((id) => [id, 0]));
  for (const edge of edges) {
    const from = String(edge.from);
    const to = String(edge.to);
    if (!known.has(from) || !known.has(to)) throw graphError("Graph edge references an unknown node.", "UNKNOWN_GRAPH_NODE", { from, to });
    if (from === to) throw graphError("A node cannot depend on itself.", "GRAPH_CYCLE", { cycle: [from, to] });
    outgoing.get(from).push(to);
    indegree.set(to, indegree.get(to) + 1);
  }
  const queue = ids.filter((id) => indegree.get(id) === 0).sort();
  const order = [];
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const next of outgoing.get(id)) {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) { queue.push(next); queue.sort(); }
    }
  }
  if (order.length !== ids.length) {
    const cycleNodes = ids.filter((id) => indegree.get(id) > 0);
    throw graphError("The dependency would create a cycle.", "GRAPH_CYCLE", { cycleNodes });
  }
  return order;
}

export function assertWorkFlowEdgeAcyclic(nodes, edges, candidate) {
  return topologicalWorkFlowOrder(nodes, [...edges, candidate]);
}

function parseDay(value, name) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value)) || Number.isNaN(date.getTime())) throw Object.assign(new Error(`${name} must be a valid date.`), { code: "VALIDATION_FAILED", status: 400 });
  return date;
}

function formatDay(date) { return date.toISOString().slice(0, 10); }

export function addWorkFlowLag(value, amount, unit, policy = {}) {
  const date = parseDay(value, "Date");
  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) throw Object.assign(new Error("Scheduling lag must be a whole number."), { code: "VALIDATION_FAILED", status: 400 });
  if (unit === "week") date.setUTCDate(date.getUTCDate() + numeric * 7);
  else if (unit === "day") date.setUTCDate(date.getUTCDate() + numeric);
  else if (unit === "business_day") {
    const direction = numeric < 0 ? -1 : 1;
    const workingDays = new Set(policy.workingDays || [1, 2, 3, 4, 5]);
    const holidays = new Set(policy.holidays || []);
    let remaining = Math.abs(numeric);
    while (remaining > 0) {
      date.setUTCDate(date.getUTCDate() + direction);
      if (workingDays.has(date.getUTCDay()) && !holidays.has(formatDay(date))) remaining -= 1;
    }
  } else if (["hour", "minute"].includes(unit)) {
    date.setTime(date.getTime() + numeric * (unit === "hour" ? 3600000 : 60000));
  } else throw Object.assign(new Error("Unsupported scheduling lag unit."), { code: "VALIDATION_FAILED", status: 400 });
  return formatDay(date);
}

export function previewWorkFlowSchedule({ items, dependencies, changedItemId, proposedStart, proposedEnd, policy = {} }) {
  const itemMap = new Map(items.map((item) => [String(item.id), { ...item }]));
  if (!itemMap.has(String(changedItemId))) throw Object.assign(new Error("Changed item is not in the schedule."), { code: "NOT_FOUND", status: 404 });
  const edges = dependencies.map((dependency) => ({ from: String(dependency.predecessorItemId), to: String(dependency.successorItemId) }));
  const order = topologicalWorkFlowOrder([...itemMap.keys()], edges);
  const changed = itemMap.get(String(changedItemId));
  changed.start = proposedStart || changed.start;
  changed.end = proposedEnd || changed.end;
  const affected = [];
  const conflicts = [];
  for (const id of order) {
    for (const dependency of dependencies.filter((entry) => String(entry.successorItemId) === id)) {
      const predecessor = itemMap.get(String(dependency.predecessorItemId));
      const successor = itemMap.get(id);
      const type = dependency.dependencyType || "finish_start";
      const predecessorAnchor = type.startsWith("start_") ? predecessor?.start : predecessor?.end;
      const successorField = type.endsWith("_finish") ? "end" : "start";
      if (!predecessorAnchor) continue;
      const required = addWorkFlowLag(predecessorAnchor, Number(dependency.lagAmount || 0), dependency.lagUnit || "day", policy);
      if (successor[successorField] && successor[successorField] >= required) continue;
      if (successor.locked || dependency.locked) {
        conflicts.push({ itemId: id, dependencyId: dependency.id, code: dependency.locked ? "LOCKED_DEPENDENCY" : "LOCKED_ITEM", field: successorField, current: successor[successorField] || null, required });
        continue;
      }
      const duration = successor.start && successor.end ? Math.max(0, Math.round((parseDay(successor.end, "End") - parseDay(successor.start, "Start")) / 86400000)) : 0;
      const before = { start: successor.start || null, end: successor.end || null };
      if (successorField === "start") {
        successor.start = required;
        successor.end = addWorkFlowLag(required, duration, "day", policy);
      } else {
        successor.end = required;
        successor.start = addWorkFlowLag(required, -duration, "day", policy);
      }
      affected.push({ itemId: id, before, proposed: { start: successor.start, end: successor.end }, dependencyId: dependency.id });
    }
  }
  return { order, affected, conflicts, warnings: conflicts.map((conflict) => ({ itemId: conflict.itemId, code: `${conflict.code}_SKIPPED` })) };
}
