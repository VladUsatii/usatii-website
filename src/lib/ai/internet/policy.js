import "server-only";

const TRACKING_KEYS = new Set(["fbclid", "gclid", "dclid", "msclkid", "ref", "referrer"]);
const LIVE = /\b(news|today|current|latest|price|availability|schedule|deadline|solicitation|weather)\b/i;
const HIGH_RISK = /\b(law|legal|permit|code|regulation|rebate|safety|financial|tax|license)\b/i;
const PRODUCT = /\b(product|manufacturer|specification|warranty|vendor|policy|business hours?)\b/i;
const STABLE = /\b(manual|standard|reference|documentation|historical|archive)\b/i;

export const INTERNET_RETENTION_DAYS = Math.max(1, Math.min(20, Number(process.env.AI_INTERNET_RETENTION_DAYS || 20) || 20));

export function internetResearchEnabled() {
  return String(process.env.AI_INTERNET_RESEARCH_ENABLED || "false").toLowerCase() === "true";
}

export function internetResearchShadowEnabled() {
  return String(process.env.AI_INTERNET_RESEARCH_SHADOW || "false").toLowerCase() === "true";
}

export function shouldAutomaticallyResearch(prompt = "") {
  const text = String(prompt || "");
  if (/\b(search|browse|look up|lookup|verify|check online|find online|on the (?:web|internet))\b/i.test(text)) return true;
  return LIVE.test(text) || HIGH_RISK.test(text) || PRODUCT.test(text);
}

export function classifyFreshness(objective = "", requested = "auto") {
  const normalized = String(requested || "auto").toLowerCase();
  if (["live", "high_risk", "product", "ordinary", "stable"].includes(normalized)) return normalized;
  const text = String(objective || "");
  if (LIVE.test(text)) return "live";
  if (HIGH_RISK.test(text)) return "high_risk";
  if (PRODUCT.test(text)) return "product";
  if (STABLE.test(text)) return "stable";
  return "ordinary";
}

export function freshnessTtlMs(freshnessClass) {
  const day = 24 * 60 * 60 * 1000;
  return ({live:15 * 60 * 1000, high_risk:day, product:3 * day, ordinary:7 * day, stable:INTERNET_RETENTION_DAYS * day})[freshnessClass] || 7 * day;
}

export function canonicalizeUrl(rawUrl) {
  const url = new URL(String(rawUrl || ""));
  if (url.protocol !== "https:") throw Object.assign(new Error("Internet research only supports HTTPS URLs."), {code:"VALIDATION"});
  url.hash = "";
  url.hostname = url.hostname.toLowerCase();
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_KEYS.has(key.toLowerCase()) || key.toLowerCase().startsWith("utm_")) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString();
}

export function authorityScore(rawUrl) {
  const hostname = new URL(rawUrl).hostname.toLowerCase();
  if (hostname.endsWith(".gov")) return 1;
  if (hostname.endsWith(".edu")) return 0.92;
  if (/^(www\.)?(osha|irs|energy|cslb)\./.test(hostname)) return 0.98;
  if (/reddit|facebook|instagram|tiktok|pinterest/.test(hostname)) return 0.25;
  return 0.62;
}

export function allowedDomain(url, {preferredDomains = [], blockedDomains = []} = {}) {
  const hostname = new URL(url).hostname.toLowerCase();
  const configured = String(process.env.AI_INTERNET_BLOCKED_DOMAINS || "").split(",").map((item)=>item.trim().toLowerCase()).filter(Boolean);
  const blocks = [...blockedDomains, ...configured].map((item)=>String(item).toLowerCase());
  if (blocks.some((domain)=>hostname === domain || hostname.endsWith(`.${domain}`))) return false;
  if (!preferredDomains.length) return true;
  return preferredDomains.some((domain)=>hostname === String(domain).toLowerCase() || hostname.endsWith(`.${String(domain).toLowerCase()}`));
}
