import 'server-only';
import { resolveMatchingItems } from './query-store';
import { aggregateWorkFlowChart } from './chart';

export async function executeWorkFlowChart({ chart, search = '', personId = '', ...request }) {
  const resolved = await resolveMatchingItems({ ...request, topLevelOnly: !chart.includeSubitems, hydrateCalculations: true });
  const result = aggregateWorkFlowChart({ columns: resolved.board.columns, groups: resolved.board.groups, items: resolved.items, settings: chart, search, personId });
  const { acceptedItems, ...summary } = result;
  if (chart.drilldown) {
    const bucket = result.buckets.find(b => b.key === chart.drilldown.bucketKey);
    const ids = [...new Set((bucket?.values || []).filter(v => !chart.drilldown.seriesKey || v.seriesKey === chart.drilldown.seriesKey).flatMap(v => v.itemIds))];
    const offset = chart.drilldown.offset || 0;
    return { items: ids.slice(offset, offset + 100).map(id => acceptedItems.get(id)), total: ids.length, nextOffset: offset + 100 < ids.length ? offset + 100 : null, boardRevision: resolved.board.board.revision };
  }
  return { ...summary, buckets: summary.buckets.map(bucket => ({ ...bucket, values: bucket.values.map(({ itemIds: _ids, ...value }) => value) })), boardRevision: resolved.board.board.revision };
}
