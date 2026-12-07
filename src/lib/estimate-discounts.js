export const estimateDiscountTypes = {
  percent: "Percentage without limit",
  capped: "Percentage with limit",
  fixed: "Flat amount",
};

export function normalizeEstimateDiscounts(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.slice(0, 100).flatMap((item) => {
    const id = String(item?.id || "").slice(0, 80);
    const code = String(item?.code || "").trim().slice(0, 120);
    if (!id || !code || seen.has(id)) return [];
    seen.add(id);
    const type = Object.hasOwn(estimateDiscountTypes, item.type) ? item.type : "percent";
    return [{
      id, code, type,
      description: String(item.description ?? "").trim().slice(0, 500),
      value: Math.min(type === "fixed" ? 1e8 : 100, Math.max(0, Number(item.value) || 0)),
      limit: Math.min(1e8, Math.max(0, Number(item.limit) || 0)),
    }];
  });
}

export function calculateEstimateDiscounts(options, subtotal, maximumRate) {
  const requested = options.reduce((sum, item) => {
    const percent = subtotal * item.value / 100;
    return sum + (item.type === "fixed" ? item.value : item.type === "capped" ? Math.min(percent, item.limit) : percent);
  }, 0);
  const maximum = subtotal * Math.max(0, Math.min(100, Number(maximumRate) || 0)) / 100;
  return Math.round(Math.min(requested, maximum) * 100) / 100;
}

export function resolveEstimateDiscounts(requested, settings, saved = []) {
  const approved = new Map((settings.allowEstimateDiscounts === false ? [] : settings.discountOptions ?? []).map((option) => [option.id, option]));
  for (const option of saved) approved.set(option.id, option);
  const ids = new Set(Array.isArray(requested) ? requested.map((option) => String(option?.id ?? option)) : []);
  return [...ids].flatMap((id) => approved.has(id) ? [approved.get(id)] : []);
}
