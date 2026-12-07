export const measurementCategories = {
  roof: "Roofing", siding: "Siding", windows: "Windows", doors: "Doors", roofFaces: "Roof faces",
  walls: "Walls", fencing: "Fencing", sunroom: "Sunroom", rooms: "Rooms", decks: "Decks", pools: "Pools",
  general: "General",
};

export function classifyEstimateMeasurement(value) {
  const label = String(value || "").toLowerCase();
  return Object.keys(measurementCategories).find((key) =>
    label.includes(measurementCategories[key].toLowerCase()) || label.split(/[^a-z]+/).includes(key.toLowerCase())
  ) ?? (label.includes("interior") ? "rooms" : "general");
}

export function normalizeEstimateMeasurements(value) {
  const keys = Object.keys(measurementCategories);
  const categories = (items) => Array.isArray(items) ? keys.filter((key) => items.includes(key)) : keys;
  const names = (items) => Array.isArray(items)
    ? [...new Set(items.slice(0, 50).map((item) => String(item).trim().slice(0, 80)).filter(Boolean))]
    : [];
  return {
    units: value?.units === "metric" ? "metric" : "imperial",
    customerCategories: categories(value?.customerCategories),
    estimateCategories: categories(value?.estimateCategories),
    levels: names(value?.levels),
    locations: names(value?.locations),
  };
}

const metricUnits = {
  feet: [0.3048, "m"], decimal_feet: [0.3048, "m"], linear_feet: [0.3048, "m"], inches: [0.0254, "m"],
  square_feet: [0.09290304, "m²"], cubic_feet: [0.028316846592, "m³"], squares: [9.290304, "m²"],
};

export function estimateMeasurementQuantity(item, system) {
  const [scale, unit] = (system === "metric" && metricUnits[item.unit]) || [1, item.unit];
  return { quantity: Number((Number(item.value) * scale).toFixed(4)), unit: unit.replaceAll("_", " ") };
}

const quantityUnits = {
  ft: ["length", 0.3048], feet: ["length", 0.3048], "decimal feet": ["length", 0.3048],
  "linear feet": ["length", 0.3048], "linear ft": ["length", 0.3048],
  in: ["length", 0.0254], inches: ["length", 0.0254], m: ["length", 1],
  "sq ft": ["area", 0.09290304], "square feet": ["area", 0.09290304], "m²": ["area", 1],
  square: ["area", 9.290304], squares: ["area", 9.290304],
  "cubic feet": ["volume", 0.028316846592], "m³": ["volume", 1],
  ea: ["count", 1], each: ["count", 1], count: ["count", 1],
};

export function measurementQuantityForLine(item, line, system) {
  if (!line.catalogProductId) return estimateMeasurementQuantity(item, system);
  const normalized = (unit) => String(unit || "").trim().toLowerCase().replaceAll("_", " ");
  const source = normalized(item.unit);
  const target = normalized(line.unit);
  if (source === target) return { quantity: Number(item.value), unit: line.unit };
  const from = quantityUnits[source];
  const to = quantityUnits[target];
  if (!from || !to || from[0] !== to[0]) return null;
  return { quantity: Number((Number(item.value) * from[1] / to[1]).toFixed(4)), unit: line.unit };
}
