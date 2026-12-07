// Shared chart semantics: aggregate current authorized Work Flow values, never a browser page.
export const CHART_COLORS = ['#579bfc', '#fdc824', '#00c875', '#a25ddc', '#fdab3d', '#e2445c', '#66ccff', '#037f4c'];
export const CHART_NUMERIC_TYPES = ['integer', 'decimal', 'money', 'percent', 'rating', 'duration', 'time_tracking', 'formula_result'];
export const CHART_DATE_TYPES = ['date', 'datetime', 'timeline', 'created_at', 'updated_at'];
export function isChartNumericColumn(column) {
  if (['deny', 'redact'].includes(column.access?.readEffect)) return false;
  if (column.type === 'formula_result' && (column.formula?.resultType || column.settings?.resultType) && (column.formula?.resultType || column.settings?.resultType) !== 'number') return false;
  return CHART_NUMERIC_TYPES.includes(column.type) || (column.binding?.bindingKind === 'rollup' && column.binding.config?.aggregation !== 'join');
}
const fail = message => { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED', status: 400 }); };
export function chartFields(columns = []) {
  return [{ id: 'item.groupId', label: 'Groups', type: 'group' }, { id: 'item.createdAt', label: 'Created', type: 'datetime' }, { id: 'item.updatedAt', label: 'Updated', type: 'datetime' }, ...columns.filter(c => !['deny', 'redact'].includes(c.access?.readEffect) && !['asset_refs', 'long_text', 'json_readonly', 'button', 'document_ref'].includes(c.type))];
}
export function normalizeChartSettings(input = {}, columns = []) {
  const fields = chartFields(columns);
  const xFieldId = input.xFieldId || input.groupByColumnId || columns.find(c => c.type === 'status')?.id || 'item.groupId';
  const x = fields.find(c => c.id === xFieldId);
  if (!x) fail('The X-axis column is unavailable. Choose another column.');
  if (input.chartType === 'bubble' && !isChartNumericColumn(x)) fail('Bubble charts need a numeric X-axis column.');
  const calculation = input.calculation || 'count';
  if (!['count', 'sum', 'average', 'median', 'min', 'max'].includes(calculation)) fail('Choose a supported calculation.');
  const value = columns.find(c => c.id === (input.valueFieldId || input.valueFieldIds?.[0]) && !['deny', 'redact'].includes(c.access?.readEffect));
  if (calculation !== 'count' && (!value || !isChartNumericColumn(value))) fail('Choose a numeric column for the Y-axis.');
  const split = input.splitFieldId ? fields.find(c => c.id === input.splitFieldId && !CHART_DATE_TYPES.includes(c.type)) : null;
  if (input.splitFieldId && !split) fail('The chart grouping column is unavailable.');
  const interval = input.interval || 'month';
  if (!['day', 'week', 'month', 'quarter', 'year'].includes(interval)) fail('Choose a supported date interval.');
  const timezone = input.timezone || 'America/Los_Angeles';
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(); } catch { fail('Choose a valid timezone.'); }
  const datePreset = ['all', 'this-week', 'this-month', 'this-year', 'last-month', 'last-12-months', 'custom'].includes(input.datePreset) ? input.datePreset : (input.dateFrom || input.dateTo ? 'custom' : 'all');
  let dateFrom = input.dateFrom || '', dateTo = input.dateTo || '';
  if (datePreset !== 'custom') {
    dateFrom = ''; dateTo = '';
    if (datePreset !== 'all') {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
      const today = new Date(`${['year', 'month', 'day'].map(type => parts.find(p => p.type === type).value).join('-')}T00:00:00Z`);
      const start = new Date(today), end = new Date(today);
      if (datePreset === 'this-week') { start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7); end.setUTCDate(start.getUTCDate() + 6); }
      if (datePreset === 'this-month') { start.setUTCDate(1); end.setUTCMonth(end.getUTCMonth() + 1, 0); }
      if (datePreset === 'this-year') { start.setUTCMonth(0, 1); end.setUTCMonth(11, 31); }
      if (datePreset === 'last-month') { start.setUTCDate(1); start.setUTCMonth(start.getUTCMonth() - 1); end.setUTCDate(0); }
      if (datePreset === 'last-12-months') { start.setUTCDate(1); start.setUTCMonth(start.getUTCMonth() - 11); end.setUTCMonth(end.getUTCMonth() + 1, 0); }
      dateFrom = start.toISOString().slice(0, 10); dateTo = end.toISOString().slice(0, 10);
    }
  }
  for (const key of ['dateFrom', 'dateTo']) if (input[key] && (!/^\d{4}-\d{2}-\d{2}$/.test(input[key]) || !Number.isFinite(Date.parse(input[key])) || new Date(input[key]).toISOString().slice(0, 10) !== input[key])) fail('Choose valid start and end dates.');
  if (input.dateFrom && input.dateTo && input.dateFrom > input.dateTo) fail('The end date must be on or after the start date.');
  return { benchmark: Number.isFinite(input.benchmark) ? input.benchmark : null, cumulative: Boolean(input.cumulative), percentStacked: Boolean(input.percentStacked), donut: Boolean(input.donut), ...(Array.isArray(input.valueFieldIds) ? { valueFieldIds: input.valueFieldIds, countItems: Boolean(input.countItems) } : {}), xFieldId, calculation, valueFieldId: calculation === 'count' ? null : value.id, splitFieldId: split?.id || null, interval, timezone, datePreset, dateFrom, dateTo, chartType: ['column', 'bar', 'line', 'area', 'pie', 'bubble'].includes(input.chartType) ? input.chartType : 'column', stacked: Boolean(input.stacked), showEmpty: Boolean(input.showEmpty), includeSubitems: Boolean(input.includeSubitems), includeArchived: Boolean(input.includeArchived), showLabels: input.showLabels !== false, sort: ['label', 'value-asc', 'value-desc'].includes(input.sort) ? input.sort : 'label', color: /^#[0-9a-f]{6}$/i.test(input.color || '') ? input.color : null };
}
function rawValue(item, fieldId) {
  return fieldId === 'item.groupId' ? item.groupId : fieldId === 'item.createdAt' ? item.createdAt : fieldId === 'item.updatedAt' ? item.updatedAt : item.values?.[fieldId];
}
function calendarDate(value, timezone) {
  const raw = value?.start || value?.date || value;
  if (typeof raw !== 'string' || !raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return Number.isFinite(Date.parse(raw)) && new Date(raw).toISOString().slice(0, 10) === raw ? raw : null;
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
}
export function chartDateBucket(value, interval = 'month', timezone = 'America/Los_Angeles') {
  const day = calendarDate(value, timezone);
  if (!day) return null;
  const date = new Date(`${day}T00:00:00Z`);
  if (interval === 'week') date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  if (interval === 'month') date.setUTCDate(1);
  if (interval === 'quarter') { date.setUTCDate(1); date.setUTCMonth(Math.floor(date.getUTCMonth() / 3) * 3); }
  if (interval === 'year') { date.setUTCDate(1); date.setUTCMonth(0); }
  const key = date.toISOString().slice(0, 10);
  const label = interval === 'year' ? key.slice(0, 4) : interval === 'quarter' ? `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}` : interval === 'month' ? date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : `${interval === 'week' ? 'Week of ' : ''}${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}`;
  return { key, label };
}
function categories(raw, field, groups, showEmpty) {
  const values = Array.isArray(raw) ? raw : [raw];
  const found = values.filter(v => v !== null && v !== undefined && v !== '').map(v => {
    const key = String(v?.id ?? v?.value ?? v?.amount ?? v?.code ?? v);
    const option = field?.type === 'group' ? groups.find(g => g.id === key) : field?.settings?.options?.find(o => String(o.id) === key);
    return { key, label: option?.label || option?.title || v?.label || v?.name || (typeof v === 'boolean' ? v ? 'Yes' : 'No' : key), color: option?.color };
  });
  return found.length ? [...new Map(found.map(v => [v.key, v])).values()] : showEmpty ? [{ key: '__empty', label: 'Empty' }] : [];
}
function numberValue(value, type) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const raw = type === 'time_tracking' ? value?.totalSeconds : value?.amount ?? value;
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'object') return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
}
function calculate(values, calculation) {
  if (!values.length) return calculation === 'count' || calculation === 'sum' ? 0 : null;
  if (calculation === 'count') return values.length;
  if (calculation === 'min') return Math.min(...values);
  if (calculation === 'max') return Math.max(...values);
  if (calculation === 'median') { const sorted = [...values].sort((a, b) => a - b); const middle = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2; }
  const sum = values.reduce((a, b) => a + b, 0);
  return calculation === 'average' ? sum / values.length : sum;
}
function aggregateSingleChart({ columns = [], groups = [], items = [], settings: input = {}, search = '', personId = '' } = {}) {
  const settings = normalizeChartSettings(input, columns), fields = chartFields(columns);
  const x = fields.find(f => f.id === settings.xFieldId), valueField = columns.find(f => f.id === settings.valueFieldId), split = fields.find(f => f.id === settings.splitFieldId);
  const temporal = CHART_DATE_TYPES.includes(x.type), buckets = new Map(), series = new Map(), currencies = new Set();
  let matchedCount = 0, plottedCount = 0, missingCount = 0;
  const acceptedItems = new Map();
  for (const item of items) {
    if (item.state === 'trashed' || (!settings.includeArchived && item.state === 'archived') || (!settings.includeSubitems && item.parentItemId)) continue;
    if (search && !`${item.name} ${columns.map(c => { const raw = item.values?.[c.id]; return categories(raw, c, groups, true).map(v => v.label).join(' '); }).join(' ')}`.toLowerCase().includes(search.toLowerCase())) continue;
    if (personId && !columns.filter(c => ['person_refs', 'team_refs', 'assignee_refs', 'people', 'person', 'team_assignees'].includes(c.type)).some(c => (Array.isArray(item.values?.[c.id]) ? item.values[c.id] : [item.values?.[c.id]]).some(v => String(v?.id || v || '') === personId))) continue;
    matchedCount += 1;
    if ([x.id, split?.id].filter(Boolean).some(id => ['error', 'redacted', 'unavailable', 'ambiguous'].includes(item.valueHealth?.[id]?.health) || item.valueHealth?.[id]?.code === 'PARTIAL_SOURCE_ACCESS')) { missingCount += 1; continue; }
    const raw = rawValue(item, x.id), day = temporal ? calendarDate(raw, settings.timezone) : null;
    if (temporal && day && ((settings.dateFrom && day < settings.dateFrom) || (settings.dateTo && day > settings.dateTo))) continue;
    const category = temporal ? chartDateBucket(raw, settings.interval, settings.timezone) : null;
    const xs = temporal ? category ? [category] : settings.showEmpty ? [{ key: '__empty', label: 'Empty' }] : [] : categories(raw, x, groups, settings.showEmpty);
    const ys = split ? categories(rawValue(item, split.id), split, groups, settings.showEmpty) : [{ key: '__value', label: settings.calculation === 'count' ? 'Count items' : valueField.label, color: settings.color }];
    const health = valueField ? item.valueHealth?.[valueField.id]?.health : null; const partial = valueField && item.valueHealth?.[valueField.id]?.code === 'PARTIAL_SOURCE_ACCESS';
    const numeric = settings.calculation === 'count' ? 1 : partial || ['error', 'redacted', 'unavailable', 'ambiguous'].includes(health) ? null : numberValue(rawValue(item, valueField.id), valueField.type);
    if (!xs.length || !ys.length || numeric === null) { missingCount += 1; continue; }
    if (valueField?.type === 'money') currencies.add(rawValue(item, valueField.id)?.currency || valueField.settings?.currency || 'USD');
    plottedCount += 1; acceptedItems.set(item.id, item);
    for (const y of ys) {
      if (!series.has(y.key)) series.set(y.key, { ...y, color: /^#[0-9a-f]{6}$/i.test(y.color || '') ? y.color : CHART_COLORS[series.size % CHART_COLORS.length] });
      for (const category of xs) {
        if (!buckets.has(category.key)) buckets.set(category.key, { ...category, cells: new Map() });
        const bucket = buckets.get(category.key);
        if (!bucket.cells.has(y.key)) bucket.cells.set(y.key, { numbers: [], itemIds: [] });
        bucket.cells.get(y.key).numbers.push(numeric); bucket.cells.get(y.key).itemIds.push(item.id);
      }
    }
  }
  if (currencies.size > 1) fail('This selection contains multiple currencies. Filter to one currency before totaling it.');
  if (buckets.size > 500 || series.size > 30) fail('This chart has too many categories. Use a larger date interval, or filter the chart to fewer categories.');
  // Fill missing periods so zero-activity weeks/months do not disappear from trends.
  if (temporal && buckets.size) {
    const keys = [...buckets.keys()].filter(k => k !== '__empty').sort();
    const start = settings.dateFrom ? chartDateBucket(settings.dateFrom, settings.interval, settings.timezone)?.key : keys[0];
    const end = settings.dateTo ? chartDateBucket(settings.dateTo, settings.interval, settings.timezone)?.key : keys.at(-1);
    if (start && end) {
      const date = new Date(`${start}T00:00:00Z`);
      for (let count = 0; date.toISOString().slice(0, 10) <= end; count += 1) {
        if (count >= 500) fail('This range contains more than 500 periods. Choose a larger date interval.');
        const category = chartDateBucket(date.toISOString().slice(0, 10), settings.interval, settings.timezone);
        if (!buckets.has(category.key)) buckets.set(category.key, { ...category, cells: new Map() });
        if (settings.interval === 'day' || settings.interval === 'week') date.setUTCDate(date.getUTCDate() + (settings.interval === 'day' ? 1 : 7));
        else date.setUTCMonth(date.getUTCMonth() + (settings.interval === 'month' ? 1 : settings.interval === 'quarter' ? 3 : 12));
      }
    }
  }
  const result = [...buckets.values()].map(bucket => ({ key: bucket.key, label: bucket.label, values: [...series.keys()].map(key => { const cell = bucket.cells.get(key); return { seriesKey: key, value: calculate(cell?.numbers || [], settings.calculation), count: cell?.itemIds.length || 0, itemIds: cell?.itemIds || [] }; }) }));
  result.sort((a, b) => settings.sort === 'label' ? (temporal ? a.key : a.label).localeCompare(temporal ? b.key : b.label, 'en', { numeric: true }) : (settings.sort === 'value-desc' ? -1 : 1) * (a.values.reduce((n, v) => n + (v.value || 0), 0) - b.values.reduce((n, v) => n + (v.value || 0), 0)));
  return { settings, xLabel: x.label, yLabel: settings.calculation === 'count' ? 'Count items' : `${settings.calculation[0].toUpperCase()}${settings.calculation.slice(1)} of ${valueField.label}`, unit: valueField?.type === 'time_tracking' ? 'seconds' : [...currencies][0] || null, temporal, series: [...series.values()], buckets: result, matchedCount, plottedCount, missingCount, acceptedItems };
}

// Multiple Y-axis columns share the same calculation and categorical/date axis.
export function aggregateWorkFlowChart(request = {}) {
  const input = request.settings || {};
  const measures = Array.isArray(input.valueFieldIds) ? [...new Set(input.valueFieldIds)] : null;
  if (!measures?.length) return finishChart(aggregateSingleChart(request));
  if (measures.length > 10) fail('Choose up to 10 Y-axis columns.');
  const definitions = [...(input.countItems ? [{ valueFieldId: null, calculation: 'count' }] : []), ...measures.map(valueFieldId => ({ valueFieldId, calculation: input.calculation === 'count' ? 'sum' : input.calculation || 'sum' }))];
  const parts = definitions.map(definition => aggregateSingleChart({ ...request, settings: { ...input, ...definition, sort: 'label' } }));
  const currencies = new Set(parts.map(part => part.unit).filter(unit => unit && /^[A-Z]{3}$/.test(unit)));
  if (currencies.size > 1) fail('These columns contain different currencies. Choose columns with the same currency.');
  if ((input.stacked || input.chartType === 'pie') && new Set(parts.map(part => part.unit || 'number')).size > 1) fail('Stacked and pie charts need matching units. Use a grouped chart to compare counts and amounts.');
  const series = [], buckets = new Map(), acceptedItems = new Map();
  parts.forEach((part, index) => {
    const prefix = definitions[index].valueFieldId || '__count';
    for (const item of part.acceptedItems.values()) acceptedItems.set(item.id, item);
    for (const s of part.series) series.push({ ...s, key: `${prefix}:${s.key}`, label: part.settings.splitFieldId ? `${part.yLabel} · ${s.label}` : definitions[index].valueFieldId ? request.columns.find(c => c.id === prefix).label : 'Count items', color: CHART_COLORS[series.length % CHART_COLORS.length] });
    for (const bucket of part.buckets) {
      if (!buckets.has(bucket.key)) buckets.set(bucket.key, { key: bucket.key, label: bucket.label, values: [] });
      buckets.get(bucket.key).values.push(...bucket.values.map(value => ({ ...value, seriesKey: `${prefix}:${value.seriesKey}` })));
    }
  });
  if (series.length > 30) fail('Choose fewer Y-axis columns or grouping categories.');
  const result = [...buckets.values()].map(bucket => ({ ...bucket, values: series.map(s => bucket.values.find(v => v.seriesKey === s.key) || { seriesKey: s.key, value: ['sum', 'count'].includes(input.calculation || 'sum') ? 0 : null, count: 0, itemIds: [] }) }));
  result.sort((a, b) => !input.sort || input.sort === 'label' ? (parts[0].temporal ? a.key : a.label).localeCompare(parts[0].temporal ? b.key : b.label, 'en', { numeric: true }) : (input.sort === 'value-desc' ? -1 : 1) * (a.values.reduce((n, v) => n + (v.value || 0), 0) - b.values.reduce((n, v) => n + (v.value || 0), 0)));
  return finishChart({ ...parts[0], settings: { ...parts[0].settings, calculation: input.calculation === 'count' ? 'sum' : input.calculation || 'sum', valueFieldIds: measures, countItems: Boolean(input.countItems) }, series, buckets: result, yLabel: 'Values', unit: parts.every(part => part.unit === parts[0].unit) ? parts[0].unit : null, acceptedItems, plottedCount: acceptedItems.size, missingCount: Math.max(0, parts[0].matchedCount - acceptedItems.size) });
}

function finishChart(result) {
  if (result.settings.cumulative) {
    if (!result.temporal || !['sum', 'count'].includes(result.settings.calculation)) fail('Cumulative charts require a date axis with Sum or Count items.');
    result.buckets.sort((a, b) => a.key.localeCompare(b.key));
    const totals = new Map(), ids = new Map();
    result.buckets = result.buckets.map(bucket => ({ ...bucket, values: bucket.values.map(cell => {
      const total = (totals.get(cell.seriesKey) || 0) + (cell.value || 0); totals.set(cell.seriesKey, total);
      const members = [...(ids.get(cell.seriesKey) || []), ...cell.itemIds]; ids.set(cell.seriesKey, members);
      return { ...cell, value: total, count: new Set(members).size, itemIds: [...new Set(members)] };
    }) }));
  }
  if (result.settings.percentStacked) {
    if (result.buckets.some(bucket => bucket.values.some(cell => cell.value < 0))) fail('100% stacked charts require non-negative values.');
    result.settings.stacked = true;
    result.buckets = result.buckets.map(bucket => { const total = bucket.values.reduce((sum, cell) => sum + (cell.value || 0), 0); return { ...bucket, values: bucket.values.map(cell => ({ ...cell, rawValue: cell.value, value: total ? (cell.value || 0) / total * 100 : 0 })) }; });
    result.unit = 'percent';
  }
  return result;
}
