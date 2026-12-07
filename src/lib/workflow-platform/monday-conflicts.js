// Compare normalized field values rather than JSON property insertion order.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value ?? null;
}
export function sameMondayValue(left, right) { return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right)); }

// A local edit wins for that field until Monday agrees with it. Other fields keep syncing.
export function mergeMondayItemFields({ current, incoming, baseline }) {
  const values = { ...incoming.values };
  for (const [id, source] of Object.entries(values)) {
    const local = current.values?.[id] ?? null;
    const known = baseline?.values && Object.hasOwn(baseline.values, id);
    if (!sameMondayValue(local, source) && (!known || !sameMondayValue(local, baseline.values[id]))) values[id] = local;
  }
  const field = key => {
    if (!Object.hasOwn(incoming, key)) return current[key];
    const known = baseline && Object.hasOwn(baseline, key);
    return !sameMondayValue(current[key], incoming[key]) && (!known || !sameMondayValue(current[key], baseline[key])) ? current[key] : incoming[key];
  };
  return { name: field('name'), groupId: field('groupId'), values };
}

export function mondayItemConflicts(item, source) {
  if (!source) return {};
  const conflicts = {};
  for (const key of ['name', 'groupId']) if (Object.hasOwn(source, key)) conflicts[key] = !sameMondayValue(item[key], source[key]);
  for (const [id, value] of Object.entries(source.values || {})) conflicts[id] = !sameMondayValue(item.values?.[id], value);
  return conflicts;
}
