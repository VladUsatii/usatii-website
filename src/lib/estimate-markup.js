function percentage(value, fallback) {
  if (value === "" || value == null || !Number.isFinite(Number(value))) return fallback;
  return Math.max(-100, Math.min(1000, Number(value)));
}

function normalizeRange(value) {
  const minimum = percentage(value?.minimum, 0);
  const maximum = Math.max(minimum, percentage(value?.maximum, 1000));
  const defaultRate = Math.max(minimum, Math.min(maximum, percentage(value?.defaultRate, 0)));
  return { minimum, maximum, defaultRate };
}

export function normalizeEstimateMarkup(value) {
  return {
    enabled: value?.enabled === true,
    product: normalizeRange(value?.product),
    labor: normalizeRange(value?.labor),
  };
}

export function priceEstimateLineWithMarkup(line, rate) {
  const policy = line.priceMarkup;
  if (!policy) return line;
  const percent = Math.min(policy.maximum, Math.max(policy.minimum, percentage(rate, policy.defaultRate)));
  const unitPrice = Math.round(policy.basePrice * (100 + percent)) / 100;
  return { ...line, unitPrice, priceMarkup: { ...policy, percent } };
}

export function catalogEstimatePrice(line, basePrice, settings) {
  const policy = settings?.percentMarkup;
  if (policy?.enabled && settings.allowEstimateMarkup !== false && line.markupable !== false) {
    const range = line.lineType === "labor" ? policy.labor : policy.product;
    return priceEstimateLineWithMarkup({ ...line, priceMarkup: { basePrice, ...range } }, range.defaultRate);
  }
  const floor = line.markupable !== false && settings?.allowEstimateMarkup !== false
    ? Number(line.unitCost || 0) * Number(settings?.markupMultiplier || 0)
    : 0;
  return { ...line, unitPrice: Math.max(basePrice, floor) };
}
