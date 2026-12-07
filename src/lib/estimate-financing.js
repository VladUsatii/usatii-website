import { calculateMonthlyPayment } from "./estimator-calculations";

function amount(value, maximum = 100000000) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(maximum, number)) : 0;
}

function applicationLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href.slice(0, 1500) : "";
  } catch {
    return "";
  }
}

export function normalizeEstimateFinanceOptions(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.slice(0, 100).flatMap((plan) => {
    const id = String(plan?.id ?? "").slice(0, 80);
    const name = String(plan?.name ?? "").trim().slice(0, 240);
    if (!id || !name || seen.has(id)) return [];
    seen.add(id);
    return [{
      id, name, active: plan.active !== false,
      provider: String(plan.provider ?? "").trim().slice(0, 120),
      applicationUrl: applicationLink(plan.applicationUrl),
      merchantFee: amount(plan.merchantFee, 100),
      type: plan.type === "factor" ? "factor" : "term",
      apr: amount(plan.apr, 100),
      months: Math.max(1, Math.round(amount(plan.months, 600))),
      factor: amount(plan.factor, 100),
      filters: plan.filters === true,
      minimum: amount(plan.minimum),
      maximum: amount(plan.maximum),
      minimumPayment: amount(plan.minimumPayment),
      states: String(plan.states ?? "").toUpperCase().split(/[\s,]+/).filter((state) => /^[A-Z]{2}$/.test(state)).slice(0, 60).join(", "),
    }];
  });
}

export function estimateFinanceOffers(plans, { total, downPaymentRate, state }) {
  const stateCode = String(state ?? "").trim().toUpperCase();
  return (plans ?? []).flatMap((plan) => {
    if (!plan.active) return [];
    const terms = calculateMonthlyPayment({ total, downPaymentRate, apr: plan.apr, termMonths: plan.months });
    if (plan.type === "factor") terms.monthly = terms.principal * plan.factor / 100;
    if (plan.filters && (
      terms.principal < plan.minimum || (plan.maximum > 0 && terms.principal > plan.maximum) ||
      terms.monthly < plan.minimumPayment || (plan.states && !plan.states.split(", ").includes(stateCode))
    )) return [];
    return [{ ...plan, ...terms }];
  });
}

export const pricePresentationTitles = {
  cash: "Cash", sameAsCash: "Same as Cash", range: "Payment Range", downPayment: "Down Payment",
  description: "Description", investment: "Investment", options: "Investment Options", subtotal: "Subtotal", total: "Total",
};

export function normalizePricePresentation(value) {
  const titles = Object.fromEntries(Object.entries(pricePresentationTitles).map(([key, fallback]) =>
    [key, String(value?.titles?.[key] || "").trim().slice(0, 80) || fallback]
  ));
  const minimumFactor = amount(value?.minimumFactor, 100);
  const seen = new Set();
  const slides = Array.isArray(value?.slides) ? value.slides.slice(0, 40).flatMap((slide) => {
    const id = String(slide?.id ?? "").slice(0, 80);
    const title = String(slide?.title ?? "").trim().slice(0, 160);
    if (!id || !title || seen.has(id)) return [];
    seen.add(id);
    return [{
      id, title, enabled: slide.enabled !== false,
      scheduleId: String(slide.scheduleId || "").slice(0, 80),
      discountIds: Array.isArray(slide.discountIds) ? [...new Set(slide.discountIds.map(String))].slice(0, 100) : [],
    }];
  }) : [];
  return {
    enabled: value?.enabled === true, legacy: value?.legacy === true, round: value?.round === true,
    promotions: value?.promotions === true, minimumFactor, maximumFactor: Math.max(minimumFactor, amount(value?.maximumFactor, 100)),
    sameAsCashMonths: [6, 12, 18, 24, 36, 48].filter((term) => value?.sameAsCashMonths?.includes?.(term)),
    titles, slides,
  };
}
