export const estimateVisibilityFields = {
  detailedPricing: "Detailed pricing",
  unitPrice: "Detailed unit price",
  measurements: "Detailed measurements",
  optionTotal: "Option total",
  totalSection: "Total section",
  lineItemPricing: "Pricing in the line item editor",
  estimateList: "Estimate list pricing",
  paymentTermDisplay: "Pricing in the payment schedule",
  paymentTermEditor: "Pricing in the payment estimator schedule",
  discounts: "Discounts",
};

export const estimateVisibilityModes = {
  always: "Always",
  never: "Never",
  presentation: "Presentation mode only",
  edit: "Edit mode only",
};

export function normalizeEstimateVisibility(value) {
  return Object.fromEntries(Object.keys(estimateVisibilityFields).map((field) => [
    field,
    Object.hasOwn(estimateVisibilityModes, value?.[field]) ? value[field] : "always",
  ]));
}

export function showsEstimateField(settings, field, mode) {
  const visibility = settings?.[field] ?? "always";
  return visibility === "always" || visibility === mode;
}
