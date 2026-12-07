import net from "node:net";

const AUTOMATIC_ACTIONS = new Set([
  "navigate", "observe", "click", "click_at", "type", "select", "scroll", "switch_tab", "wait", "download", "save_artifact", "accept_cookies",
]);

const CONFIRM_ACTIONS = new Set([
  "create_external_account", "send_external_message", "upload_external_file",
]);

const ALWAYS_CONFIRM_ACTIONS = new Set([
  "certify_facts", "accept_legal_terms", "submit_bid", "withdraw_bid", "purchase", "pay", "enter_banking_information",
]);

export function classifyBrowserAction(action = "") {
  const normalized = String(action || "").trim().toLowerCase();
  if (ALWAYS_CONFIRM_ACTIONS.has(normalized)) return { riskClass: "CRITICAL", approval: "IMMEDIATE" };
  if (CONFIRM_ACTIONS.has(normalized)) return { riskClass: "WRITE", approval: "REQUIRED" };
  if (AUTOMATIC_ACTIONS.has(normalized)) return { riskClass: normalized === "download" || normalized === "save_artifact" ? "DOWNLOAD" : "READ", approval: "NONE" };
  return { riskClass: "UNKNOWN", approval: "REQUIRED" };
}

export function inferBrowserApprovalAction(descriptor = "") {
  const value=String(descriptor||"").toLowerCase();
  const rules=[
    [/(withdraw|retract).{0,30}(bid|proposal|response)/,"withdraw_bid"],
    [/(submit|finalize|deliver|send).{0,35}(bid|proposal|application|solicitation response)/,"submit_bid"],
    [/(purchase|place order|checkout|buy now)/,"purchase"],
    [/(make payment|pay now|confirm payment)/,"pay"],
    [/(routing number|bank account|wire transfer|ach)/,"enter_banking_information"],
    [/(certify|attest|swear|signature certification)/,"certify_facts"],
    [/(accept|agree).{0,25}(terms|conditions|agreement)/,"accept_legal_terms"],
    [/(send message|send question|contact buyer|email buyer)/,"send_external_message"],
    [/(upload|attach).{0,30}(file|document|proposal|response)/,"upload_external_file"],
    [/(create account|sign up|register account)/,"create_external_account"],
  ];
  return rules.find(([pattern])=>pattern.test(value))?.[1]||null;
}

export function assertBrowserUrlAllowed(value, { currentUrl = "", allowCrossDomain = true } = {}) {
  let url;
  try { url = new URL(String(value || "")); } catch { throw Object.assign(new Error("A valid http or https URL is required."), { code: "BROWSER_URL_INVALID" }); }
  if (!["http:", "https:"].includes(url.protocol)) throw Object.assign(new Error("Only http and https browser destinations are allowed."), { code: "BROWSER_URL_PROTOCOL_BLOCKED" });
  if (["localhost", "127.0.0.1", "0.0.0.0", "::1"].includes(url.hostname.toLowerCase()) || url.hostname.endsWith(".local")) {
    throw Object.assign(new Error("Local network destinations are not available to the browser agent."), { code: "BROWSER_URL_PRIVATE_BLOCKED" });
  }
  if(net.isIP(url.hostname)){
    const host=url.hostname.toLowerCase(),parts=host.split(".").map(Number);
    const privateIpv4=parts.length===4&&(parts[0]===10||parts[0]===127||parts[0]===0||(parts[0]===169&&parts[1]===254)||(parts[0]===172&&parts[1]>=16&&parts[1]<=31)||(parts[0]===192&&parts[1]===168));
    const privateIpv6=host==="::1"||host.startsWith("fc")||host.startsWith("fd")||host.startsWith("fe80:");
    if(privateIpv4||privateIpv6)throw Object.assign(new Error("Private network destinations are not available to the browser agent."),{code:"BROWSER_URL_PRIVATE_BLOCKED"});
  }
  if (!allowCrossDomain && currentUrl) {
    const current = new URL(currentUrl);
    if (current.hostname !== url.hostname) throw Object.assign(new Error("Cross-domain navigation requires authorization."), { code: "BROWSER_CROSS_DOMAIN_BLOCKED" });
  }
  url.username = ""; url.password = "";
  return url.toString();
}

export function redactBrowserValue(value) {
  if (value == null) return value;
  if (Array.isArray(value)) return value.map(redactBrowserValue);
  if (typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => {
    if (/(password|passwd|secret|token|otp|mfa|credential|authorization|cookie)/i.test(key)) return [key, "[REDACTED]"];
    return [key, redactBrowserValue(entry)];
  }));
}

export function isBrowserSessionTerminal(status = "") {
  return ["COMPLETED", "FAILED", "CANCELLED", "EXPIRED"].includes(String(status).toUpperCase());
}
