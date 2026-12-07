export function choiceFact(column, value) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(entry => choiceFact(column, entry)).filter(Boolean).join(', ');
  const id = typeof value === 'object' ? value.id : value;
  return column?.settings?.options?.find(option => String(option.id) === String(id))?.label || (typeof value === 'object' ? value.label || value.name || '' : String(value));
}
