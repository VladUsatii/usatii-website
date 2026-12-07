export const LEAD_TRADES = ['Software development','Integrations','Support','Other'];
export function leadTrades(lead) {
  const values = Array.isArray(lead.jobTypes) && lead.jobTypes.length ? lead.jobTypes : String(lead.jobType || '').split(',');
  return [...new Set(values.map(value => String(value).trim()).filter(Boolean))];
}

export function normalizeTradeSelection(value) {
  const selected = leadTrades({ jobType: value });
  if (!selected.length || selected.some(trade => !LEAD_TRADES.includes(trade))) throw Object.assign(new Error('Select valid trades.'), { code: 'VALIDATION' });
  return selected.join(', ');
}
