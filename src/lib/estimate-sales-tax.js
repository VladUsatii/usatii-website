import { calculateEstimateTotals } from "./estimator-calculations";

export const estimateTaxBases = {
  none: "None",
  product: "Product total",
  labor: "Labor total",
  both: "Product + labor total",
};

export function normalizeEstimateSalesTax(value) {
  const rate = Number(value?.rate);
  return {
    enabled: value?.enabled === true,
    basis: Object.hasOwn(estimateTaxBases, value?.basis) ? value.basis : "none",
    rate: Number.isFinite(rate) ? Math.min(100, Math.max(0, rate)) : 0,
  };
}

export function estimateSalesTaxRates(value) {
  const { enabled, basis, rate } = normalizeEstimateSalesTax(value);
  return { taxBasis: enabled ? basis : "none", taxRate: enabled && basis !== "none" ? rate : 0 };
}

export function applySavedEstimateSalesTax(metadata, value) {
  const salesTax = normalizeEstimateSalesTax(value);
  const rates = estimateSalesTaxRates(salesTax);
  const totals = calculateEstimateTotals(metadata.lineItems ?? [], { ...metadata, ...rates });
  const revenue = totals.subtotal - totals.discount + totals.markup;
  const grossProfit = revenue - Number(metadata.internalCost || 0);
  return { ...metadata, ...totals, salesTax, taxRate: rates.taxRate, grossProfit, grossMargin: revenue > 0 ? grossProfit / revenue * 100 : 0 };
}
