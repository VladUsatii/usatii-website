"use client";
export function TradeSelect({ label = 'Trades', value = '', onChange, options = [], required = false }) {
  const selected = value.split(',').map(item => item.trim()).filter(Boolean);
  const choices = [...new Set([...options, ...selected])].filter(Boolean);
  return <fieldset className="sm:col-span-2"><legend className="mb-2 text-xs font-semibold text-slate-500">{label}{required ? ' *' : ''} — select all that apply</legend><div className="flex flex-wrap gap-2">{choices.map(trade => <label key={trade} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"><input type="checkbox" checked={selected.includes(trade)} onChange={event => onChange((event.target.checked ? [...selected, trade] : selected.filter(item => item !== trade)).join(', '))}/>{trade}</label>)}</div></fieldset>;
}
