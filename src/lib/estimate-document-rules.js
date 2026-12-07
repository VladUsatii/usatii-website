export function normalizeEstimateDocumentRules(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).flatMap((rule) => {
    const category = String(rule?.category ?? "").trim().slice(0, 120);
    const productId = String(rule?.productId ?? "").trim().slice(0, 120);
    const fileRef = String(rule?.fileRef ?? "");
    const fileName = String(rule?.fileName ?? "").trim().slice(0, 240);
    return (category || productId) && /^library:\d{1,19}$/.test(fileRef) && fileName
      ? [{ category, productId, fileRef, fileName }]
      : [];
  });
}

export function matchingEstimateDocuments(rules, lines) {
  const matches = new Map();
  for (const rule of rules ?? []) {
    if (lines.some((line) =>
      line.catalogProductId && (
        rule.productId
          ? String(line.catalogProductId) === rule.productId
          : line.category?.trim().toLowerCase() === rule.category.toLowerCase()
      )
    )) matches.set(rule.fileRef, rule);
  }
  return [...matches.values()];
}
