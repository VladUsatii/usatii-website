import "server-only";
import https from "node:https";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { adpError, fingerprint } from "./model";

const pem = value => String(value || "").replaceAll("\\n", "\n");
let cachedToken;
export function adpConfiguration() {
  const missing = ["ADP_CLIENT_ID", "ADP_CLIENT_SECRET", "ADP_CLIENT_CERT_PEM", "ADP_CLIENT_KEY_PEM", "ADP_MANAGER_AOID"].filter(name => !process.env[name]);
  if (process.env.ADP_PRODUCT !== "workforce-now") missing.push("ADP_PRODUCT=workforce-now (confirm your product first)");
  return { ready: missing.length === 0, missing, product: process.env.ADP_PRODUCT || null, environment: process.env.ADP_ENVIRONMENT === "sandbox" ? "sandbox" : "production" };
}
function credentials() {
  const config = adpConfiguration();
  if (!config.ready) throw adpError("ADP setup is incomplete. Configure the client credentials, signed certificate, manager AOID, and confirmed product.", 409);
  const cert = pem(process.env.ADP_CLIENT_CERT_PEM), key = pem(process.env.ADP_CLIENT_KEY_PEM);
  try {
    const certificate = new X509Certificate(cert);
    if (!certificate.checkPrivateKey(createPrivateKey(key))) throw new Error("mismatch");
    if (Date.parse(certificate.validTo) <= Date.now() || Date.parse(certificate.validFrom) > Date.now()) throw new Error("expired");
  } catch { throw adpError("The ADP client certificate must be signed, currently valid, and match its private key. A CSR cannot be used as the certificate.", 409); }
  return { cert, key };
}
export async function adpRequest(url, { method = "GET", body, headers = {} } = {}) {
  const target = new URL(url), allowed = ["accounts.adp.com", "api.adp.com", "uat-api.adp.com"];
  if (target.protocol !== "https:" || !allowed.includes(target.hostname) || target.port || target.username || target.password) throw adpError("Invalid ADP endpoint.");
  const tls = credentials();
  return new Promise((resolve, reject) => {
    const request = https.request(target, { method, ...tls, rejectUnauthorized: true, headers: { Accept: "application/json", ...headers } }, response => {
      const chunks = []; let size = 0;
      response.on("data", chunk => { size += chunk.length; if (size > 8 * 1024 * 1024) request.destroy(new Error("response too large")); else chunks.push(chunk); });
      response.on("error", () => reject(adpError("ADP response was interrupted. Check transfer history before retrying.", 502)));
      response.on("end", () => {
        let parsed = {};
        try { const raw = Buffer.concat(chunks).toString("utf8"); parsed = raw ? JSON.parse(raw) : {}; } catch { reject(adpError("ADP returned an unreadable response. Check transfer history before retrying.", 502)); return; }
        const status = response.statusCode;
        if (status < 200 || status >= 300) { reject(Object.assign(adpError(status === 401 || status === 403 ? "ADP denied access. Check the certificate, credentials, and API subscription." : status === 429 ? "ADP rate limit reached. Retry after the time shown in transfer history." : `ADP returned HTTP ${status} for ${target.pathname.includes("oauth") ? "authentication" : target.pathname.includes("team-time-cards") ? "team timecards" : "the requested resource"}.`, 502), { adpStatus: status, retryAfter: retryAfter(response.headers["retry-after"]) })); return; }
        resolve({ status, body: parsed, location: response.headers.location || null, retryAfter: retryAfter(response.headers["retry-after"]) });
      });
    });
    const timer = setTimeout(() => request.destroy(new Error("deadline")), 25000);
    request.once("close", () => clearTimeout(timer));
    request.on("error", () => reject(adpError("Could not reach ADP. A submitted export may still be processing; check transfer history before retrying.", 502)));
    if (body) request.write(body);
    request.end();
  });
}
export function retryAfter(value, now = Date.now()) {
  const seconds = Number(value);
  const milliseconds = value && Number.isFinite(seconds) ? seconds * 1000 : value && Number.isFinite(Date.parse(value)) ? Date.parse(value) - now : 300000;
  return new Date(now + Math.max(60000, milliseconds)).toISOString();
}
async function token() {
  const key = fingerprint([process.env.ADP_CLIENT_ID, process.env.ADP_CLIENT_CERT_PEM, process.env.ADP_CLIENT_SECRET]);
  if (cachedToken?.key === key && cachedToken.expires > Date.now() + 60000) return cachedToken.value;
  const response = await adpRequest("https://accounts.adp.com/auth/oauth/v2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "client_credentials", client_id: process.env.ADP_CLIENT_ID || "", client_secret: process.env.ADP_CLIENT_SECRET || "" }).toString() });
  if (typeof response.body.access_token !== "string" || !Number.isFinite(Number(response.body.expires_in))) throw adpError("ADP did not issue a usable access token.", 502);
  cachedToken = { key, value: response.body.access_token, expires: Date.now() + Number(response.body.expires_in) * 1000 };
  return cachedToken.value;
}
export function apiOrigin() { return process.env.ADP_ENVIRONMENT === "sandbox" ? "https://uat-api.adp.com" : "https://api.adp.com"; }
export async function callAdp(path, { payload } = {}) {
  if (!/^\/(?:time\/v2\/workers\/|events\/time\/v2\/time-entries\.modify(?:[/?]|$)|hr\/v2\/workers(?:[/?]|$))/.test(path) || path.includes("..")) throw adpError("Invalid ADP resource.");
  const accessToken = await token();
  return adpRequest(`${apiOrigin()}${path}`, { method: payload ? "POST" : "GET", headers: { Authorization: `Bearer ${accessToken}`, ...(payload ? { "Content-Type": "application/json", Prefer: "respond-async" } : {}) }, ...(payload ? { body: JSON.stringify(payload) } : {}) });
}
export function pollingPath(response) {
  const value = response.location || (response.body?.confirmMessage?.meta?.resourceSetID ? `/events/time/v2/time-entries.modify/${encodeURIComponent(response.body.confirmMessage.meta.resourceSetID)}` : null);
  if (!value) return null;
  const url = new URL(value, apiOrigin());
  if (url.origin !== apiOrigin() || !/^\/events\/time\/v2\/time-entries\.modify\/[A-Za-z0-9_-]+$/.test(url.pathname) || url.search) throw adpError("ADP returned an unsupported status URL. Review this transfer before retrying.", 502);
  return url.pathname;
}
export async function readTimecards(periodStart) {
  const query = new URLSearchParams({ "$expand": "dayEntries", "$filter": (periodStart === "current" || periodStart === "previous") ? `timeCards/periodCode/codeValue eq '${periodStart}'` : `timeCards/timePeriod/startDate eq '${periodStart}'`, "$top": "100", "$skip": "0", roleCode: "practitioner" });
  const base = `/time/v2/workers/${encodeURIComponent(process.env.ADP_MANAGER_AOID || "")}/team-time-cards`;
  const teams = [], deadline = Date.now() + 60000;
  let skip = 0, nextPath = null, bytes = 0;
  for (let page = 0; page < 100; page++) {
    if (Date.now() > deadline) throw adpError("ADP pagination took too long. Narrow the import range.", 409);
    query.set("$skip", String(skip));
    const result = await callAdp(nextPath || `${base}?${query}`);
    const rows = result.body.teamTimeCards;
    if (!Array.isArray(rows)) throw adpError("ADP returned an unsupported timecard response.", 502);
    bytes += Buffer.byteLength(JSON.stringify(rows));
    if (bytes > 16 * 1024 * 1024) throw adpError("ADP returned too much time data. Narrow the import range.", 409);
    teams.push(...rows);
    const meta = result.body.meta || {};
    if (meta.completeIndicator === true) return { teamTimeCards: teams };
    const link = (meta.links || []).find(item => ["next", "nextpage"].includes(String(item.rel || item.ref || "").toLowerCase()));
    nextPath = null;
    if (link?.href) {
      const url = new URL(link.href, apiOrigin());
      if (url.origin !== apiOrigin() || url.pathname !== base) throw adpError("ADP returned an unsupported pagination URL.", 502);
      nextPath = url.pathname + url.search;
    }
    const total = Number(meta.totalNumber);
    if (!nextPath && meta.completeIndicator !== false && (!Number.isFinite(total) || teams.length >= total) && rows.length < 100) return { teamTimeCards: teams };
    if (!rows.length) throw adpError("ADP returned an incomplete paginated timecard response.", 502);
    skip += rows.length;
  }
  throw adpError("ADP returned too many pages. Narrow the import range.", 409);
}
