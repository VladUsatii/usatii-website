function sanitizeToken(value, { max = 20, fallback = "" } = {}) {
  const normalized = String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized.slice(0, max) || fallback;
}

export function buildInventoryProjectCode({ poNumber, homeownerLastName } = {}) {
  const poToken = sanitizeToken(poNumber, { max: 20, fallback: "PO" });
  const homeToken = sanitizeToken(homeownerLastName, { max: 20, fallback: "PROJECT" });
  return `${poToken}-${homeToken}`;
}

export function buildInventoryBarcodeValue({
  projectCode,
  sku = "",
  itemName = "",
  uniqueSuffix = "",
} = {}) {
  const projectToken = sanitizeToken(projectCode, { max: 22, fallback: "PROJECT" });
  const skuToken = sanitizeToken(sku, { max: 14 });
  const itemToken = sanitizeToken(itemName, { max: 12, fallback: "ITEM" });
  const suffixToken = sanitizeToken(uniqueSuffix, { max: 16, fallback: "0000" });
  const midToken = skuToken || itemToken;
  return ["RBI", projectToken, midToken, suffixToken].filter(Boolean).join("-");
}

export function buildInventoryQrValue(options = {}) {
  return buildInventoryBarcodeValue(options);
}

export function normalizeInventoryQrValue(value, { max = 160 } = {}) {
  const normalized = String(value || "").trim();
  return normalized.slice(0, max) || "RBI";
}

export function buildInventoryUnitBarcode(barcodeValue, unitNumber, unitCount) {
  const base = normalizeInventoryQrValue(barcodeValue);
  const count = Math.max(1, Math.trunc(Number(unitCount) || 1));
  const unit = Math.trunc(Number(unitNumber) || 0);
  if (count === 1) return base;
  if (unit < 1 || unit > count) throw new RangeError("Inventory unit number is outside the material quantity.");
  return `${base}-U${String(unit).padStart(3, "0")}`;
}

export function parseInventoryUnitBarcode(value) {
  const normalized = String(value || "").trim().toUpperCase();
  const match = normalized.match(/^(.*)-U(\d{3,})$/);
  if (!match) return { barcodeValue: normalized, unitNumber: null };
  return { barcodeValue: match[1], unitNumber: Number(match[2]) };
}

const CODE39_PATTERNS = {
  "0": "nnnwwnwnn",
  "1": "wnnwnnnnw",
  "2": "nnwwnnnnw",
  "3": "wnwwnnnnn",
  "4": "nnnwwnnnw",
  "5": "wnnwwnnnn",
  "6": "nnwwwnnnn",
  "7": "nnnwnnwnw",
  "8": "wnnwnnwnn",
  "9": "nnwwnnwnn",
  A: "wnnnnwnnw",
  B: "nnwnnwnnw",
  C: "wnwnnwnnn",
  D: "nnnnwwnnw",
  E: "wnnnwwnnn",
  F: "nnwnwwnnn",
  G: "nnnnnwwnw",
  H: "wnnnnwwnn",
  I: "nnwnnwwnn",
  J: "nnnnwwwnn",
  K: "wnnnnnnww",
  L: "nnwnnnnww",
  M: "wnwnnnnwn",
  N: "nnnnwnnww",
  O: "wnnnwnnwn",
  P: "nnwnwnnwn",
  Q: "nnnnnnwww",
  R: "wnnnnnwwn",
  S: "nnwnnnwwn",
  T: "nnnnwnwwn",
  U: "wwnnnnnnw",
  V: "nwwnnnnnw",
  W: "wwwnnnnnn",
  X: "nwnnwnnnw",
  Y: "wwnnwnnnn",
  Z: "nwwnwnnnn",
  "-": "nwnnnnwnw",
  ".": "wwnnnnwnn",
  " ": "nwwnnnwnn",
  $: "nwnwnwnnn",
  "/": "nwnwnnnwn",
  "+": "nwnnnwnwn",
  "%": "nnnwnwnwn",
  "*": "nwnnwnwnn",
};

const CODE39_ALLOWED_CHARACTERS = new Set(Object.keys(CODE39_PATTERNS));

export function normalizeCode39Value(value, { max = 60 } = {}) {
  const normalized = String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9 .$/+%-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/\s+/g, " ");

  const filtered = [...normalized].filter((character) => CODE39_ALLOWED_CHARACTERS.has(character) && character !== "*");
  const result = filtered.join("").trim();
  return result.slice(0, max) || "RBI";
}

export function getCode39Segments(value) {
  const encodedValue = `*${normalizeCode39Value(value)}*`;
  const segments = [];

  for (let charIndex = 0; charIndex < encodedValue.length; charIndex += 1) {
    const character = encodedValue[charIndex];
    const pattern = CODE39_PATTERNS[character] || CODE39_PATTERNS["R"];

    for (let patternIndex = 0; patternIndex < pattern.length; patternIndex += 1) {
      const token = pattern[patternIndex];
      const width = token === "w" ? 3 : 1;
      const kind = patternIndex % 2 === 0 ? "bar" : "space";
      segments.push({ kind, width });
    }

    if (charIndex < encodedValue.length - 1) {
      segments.push({ kind: "space", width: 1 });
    }
  }

  return segments;
}

export function renderCode39SvgMarkup({ value, height = 56, color = "#0f172a" } = {}) {
  const segments = getCode39Segments(value);
  const totalWidth = segments.reduce((sum, segment) => sum + segment.width, 0);
  let cursor = 0;
  const rects = [];

  for (const segment of segments) {
    if (segment.kind === "bar") {
      rects.push(`<rect x="${cursor}" y="0" width="${segment.width}" height="${height}" fill="${color}" />`);
    }
    cursor += segment.width;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${height}" preserveAspectRatio="none" role="img" aria-label="Barcode">${rects.join("")}</svg>`;
}
