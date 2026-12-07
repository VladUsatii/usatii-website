import { normalizePhoneToE164 } from "@/lib/communications/normalizePhone";
import { measureMobileTiming } from "@/lib/mobile/timing";

function normalizeText(value, maxLength = 4000) {
  return String(value || "").trim().slice(0, maxLength);
}

function normalizeDigits(value) {
  return String(value || "").replace(/[^\d]/g, "").trim();
}

function normalizePhoneLike(value) {
  const normalized = normalizePhoneToE164(value);
  if (normalized) return normalized;
  const digits = normalizeDigits(value);
  return digits ? `+${digits}` : normalizeText(value, 60);
}

function normalizeVoipMsApiNumber(value) {
  const digits = normalizeDigits(value);
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

function firstNonEmpty(record, keys = []) {
  for (const key of keys) {
    const value = normalizeText(record?.[key], 500);
    if (value) return value;
  }
  return "";
}

function phoneFromValue(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = phoneFromValue(item);
      if (found) return found;
    }
    return "";
  }
  if (value && typeof value === "object") {
    return firstNonEmpty(value, ["phone_number", "phoneNumber", "number", "address", "value"]);
  }
  return normalizeText(value, 120);
}

function firstPhone(record, keys = []) {
  for (const key of keys) {
    const value = phoneFromValue(record?.[key]);
    if (value) return value;
  }
  return "";
}

function clampNumber(value, { min = 0, max = Number.MAX_SAFE_INTEGER, fallback = 0 } = {}) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseTimestampCandidate(value) {
  const raw = normalizeText(value, 120);
  if (!raw) return null;

  const naiveDateTimeMatch = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/);
  if (naiveDateTimeMatch) {
    const parsed = new Date(`${naiveDateTimeMatch[1]}T${naiveDateTimeMatch[2]}Z`);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  const naiveDateMatch = raw.match(/^\d{4}-\d{2}-\d{2}$/);
  if (naiveDateMatch) {
    const parsed = new Date(`${raw}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return parsed;
  return null;
}

function parseOccurredAt(record = {}) {
  const directCandidates = [
    record?.timestamp,
    record?.occurredAt,
    record?.date,
    record?.datetime,
    record?.createdAt,
  ];

  for (const candidate of directCandidates) {
    const parsed = parseTimestampCandidate(candidate);
    if (parsed) return parsed.toISOString();
  }

  const datePart = normalizeText(record?.date, 40);
  const timePart = normalizeText(record?.time, 40);
  if (datePart && timePart) {
    const parsed = parseTimestampCandidate(`${datePart} ${timePart}`);
    if (parsed) return parsed.toISOString();
  }

  return new Date().toISOString();
}

function normalizeVoipMsStatus(value) {
  const normalized = normalizeText(value, 120).toLowerCase();
  if (!normalized) return "";
  if (normalized.includes("no answer") || normalized.includes("no_answer") || normalized.includes("noanswer")) return "missed";
  if (normalized.includes("cancel")) return "missed";
  if (normalized.includes("miss")) return "missed";
  if (normalized.includes("answer")) return "answered";
  if (normalized.includes("busy")) return "failed";
  if (normalized.includes("congestion")) return "failed";
  if (normalized.includes("chanunavail")) return "failed";
  if (normalized.includes("unavailable")) return "failed";
  if (normalized.includes("fail")) return "failed";
  if (normalized.includes("ring")) return "ringing";
  if (normalized.includes("end")) return "ended";
  if (normalized.includes("hangup")) return "ended";
  if (normalized.includes("complete")) return "ended";
  return "";
}

function normalizeVoipMsDirection(record = {}) {
  const direct = firstNonEmpty(record, ["direction", "calltype", "call_type", "type"]).toLowerCase();
  if (direct.includes("out")) return "outbound";
  if (direct.includes("in")) return "inbound";

  const description = firstNonEmpty(record, ["description", "sub_account", "subaccount"]).toLowerCase();
  if (description.includes("out")) return "outbound";
  if (description.includes("in")) return "inbound";

  return "inbound";
}

function buildExternalCallId(record = {}) {
  const explicit = firstNonEmpty(record, ["uniqueid", "unique_id", "callid", "call_id", "cdrid", "id"]);
  if (explicit) return `voipms-${explicit}`;

  const occurredAt = parseOccurredAt(record);
  const caller = normalizeDigits(firstNonEmpty(record, ["callerid", "caller_id", "from", "fromNumber"]));
  const destination = normalizeDigits(firstNonEmpty(record, ["did", "did_number", "destination", "to", "toNumber"]));
  const disposition = firstNonEmpty(record, ["disposition", "status", "description"]);
  return `voipms-${occurredAt}-${caller}-${destination}-${disposition}`.slice(0, 300);
}

export function normalizeVoipMsRecord(record = {}) {
  if (!record || typeof record !== "object") return null;

  const status = normalizeVoipMsStatus(
    firstNonEmpty(record, ["disposition", "status", "call_status", "description", "result"]),
  );
  if (!status) return null;

  const direction = normalizeVoipMsDirection(record);
  const fromNumber = normalizePhoneLike(firstNonEmpty(record, ["callerid", "caller_id", "from", "fromNumber", "src"]));
  const toNumber = normalizePhoneLike(firstNonEmpty(record, ["did", "did_number", "destination", "to", "toNumber", "dst"]));
  const durationSeconds = clampNumber(
    firstNonEmpty(record, ["seconds", "duration", "billsec", "duration_seconds"]),
    { min: 0, max: 172800, fallback: 0 },
  );

  return {
    kind: "call",
    provider: "voipms",
    eventType: `call.${status}`,
    status,
    direction,
    occurredAt: parseOccurredAt(record),
    externalCallId: buildExternalCallId(record),
    fromNumber,
    toNumber,
    durationSeconds,
    contactName: firstNonEmpty(record, ["calleridname", "caller_name", "callerName", "description"]),
    metadata: {
      source: "voipms",
      disposition: firstNonEmpty(record, ["disposition", "status", "description"]),
      did: firstNonEmpty(record, ["did", "did_number", "destination", "to", "toNumber"]),
      raw: record,
    },
  };
}

function payloadToRecordList(payload = {}) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];

  const collections = [
    payload.cdr,
    payload.records,
    payload.calls,
    payload.items,
    payload.call_history,
    payload.history,
  ];

  for (const value of collections) {
    if (Array.isArray(value)) return value;
  }

  // The VoIP.ms "Webhook URL" field uses the 3CX generic messaging schema,
  // which nests the actual SMS under data.payload.
  const data = payload.data && typeof payload.data === "object" && !Array.isArray(payload.data) ? payload.data : null;
  const nestedPayload = data?.payload && typeof data.payload === "object" && !Array.isArray(data.payload) ? data.payload : null;
  if (nestedPayload) {
    return [{
      ...data,
      ...nestedPayload,
      id: nestedPayload.id || data.id,
      timestamp: nestedPayload.received_at || nestedPayload.completed_at || data.occurred_at || data.timestamp,
    }];
  }

  const lowerPayload = Object.fromEntries(Object.entries(payload).map(([key, value]) => [String(key).toLowerCase(), value]));
  const directStatus = firstNonEmpty(lowerPayload, ["disposition", "status", "description", "result"]);
  const directPhone = firstNonEmpty(lowerPayload, ["callerid", "caller_id", "from", "fromnumber", "did", "destination", "to", "tonumber"]);
  if (directStatus || directPhone) {
    return [payload];
  }

  return [];
}

export function normalizeVoipMsWebhookPayload(payload = {}) {
  return payloadToRecordList(payload)
    .map((record) => normalizeVoipMsMessageRecord(record) || normalizeVoipMsRecord(record))
    .filter(Boolean);
}

export function normalizeVoipMsMessageRecord(record = {}) {
  if (!record || typeof record !== "object") return null;
  const normalizedRecord = Object.fromEntries(Object.entries(record).map(([key, value]) => [String(key).toLowerCase(), value]));
  const body = firstNonEmpty(normalizedRecord, ["message", "body", "text", "msg"]);
  const media = firstNonEmpty(normalizedRecord, ["media", "media_url", "mediaurl"]);
  if (!body && !media) return null;
  const fromNumber = normalizePhoneLike(firstPhone(normalizedRecord, ["from", "fromnumber", "src", "sender"]));
  const toNumber = normalizePhoneLike(firstPhone(normalizedRecord, ["to", "tonumber", "did", "did_number", "dst", "recipient", "recipients"]));
  if (!fromNumber || !toNumber) return null;
  const explicitId = firstNonEmpty(normalizedRecord, ["id", "sms_id", "message_id", "messageid", "reference"]);
  const occurredAt = parseOccurredAt({ ...normalizedRecord, timestamp: normalizedRecord.timestamp });
  return {
    kind: "message",
    provider: "voipms",
    direction: "inbound",
    channel: media ? "mms" : "sms",
    status: "received",
    occurredAt,
    externalMessageId: explicitId || `voipms-message-${occurredAt}-${normalizeDigits(fromNumber)}-${normalizeDigits(toNumber)}-${body}`.slice(0, 200),
    fromNumber,
    toNumber,
    body: body || "MMS attachment",
    attachments: media ? String(media).split(",").map((url) => ({ url: url.trim(), type: "media" })).filter((item) => item.url) : [],
  };
}

function parseDidList(value) {
  return [...new Set(
    String(value || "")
      .split(/[,\n]/)
      .map((entry) => normalizePhoneLike(entry))
      .filter(Boolean),
  )];
}

export function getVoipMsSyncConfig() {
  const username = normalizeText(
    process.env.VOIPMS_API_USERNAME
      || process.env.VOIPMS_API_USER
      || process.env.VOIPMS_USERNAME
      || process.env.VOIP_MS_API_USERNAME,
    120,
  );
  const password = normalizeText(
    process.env.VOIPMS_API_PASSWORD
      || process.env.VOIPMS_PASSWORD
      || process.env.VOIP_MS_API_PASSWORD,
    240,
  );
  const bearerToken = normalizeText(process.env.VOIPMS_BEARER_TOKEN || process.env.VOIP_MS_BEARER_TOKEN, 1000);
  const enabledFlag = normalizeText(process.env.VOIPMS_SYNC_ENABLED || "true", 12).toLowerCase();
  const didNumbers = parseDidList(process.env.VOIPMS_SYNC_DID_NUMBERS || "");
  const lookbackHours = clampNumber(process.env.VOIPMS_SYNC_LOOKBACK_HOURS, { min: 1, max: 720, fallback: 72 });
  // CDR polling is a fallback behind provider webhooks, so keep bootstrap-driven
  // syncs infrequent enough that multiple dashboard/mobile sessions stay cheap.
  const minSyncIntervalSeconds = clampNumber(process.env.VOIPMS_SYNC_MIN_INTERVAL_SECONDS, { min: 60, max: 86400, fallback: 900 });
  const timezone = normalizeText(process.env.VOIPMS_SYNC_TIMEZONE || "UTC", 60) || "UTC";
  const apiBaseUrl = normalizeText(process.env.VOIPMS_API_BASE_URL || "https://voip.ms/api/v1/rest.php", 300);
  const bearerSmsUrl = normalizeText(process.env.VOIPMS_BEARER_SMS_URL || "https://voip.ms/yeastar/sendmessage.php", 300);
  const enabled = Boolean(username && password && enabledFlag !== "false");

  return {
    enabled,
    username,
    password,
    bearerToken,
    didNumbers,
    lookbackHours,
    minSyncIntervalSeconds,
    timezone,
    apiBaseUrl,
    bearerSmsUrl,
    stateKey: `voipms_cdr:${didNumbers.join(",") || "all"}`,
  };
}

export async function sendVoipMsSms({ fromNumber = "", toNumber = "", body = "", attachments = [], preferLegacyApi = false, signal } = {}) {
  const config = getVoipMsSyncConfig();
  const mediaUrls = (Array.isArray(attachments) ? attachments : [])
    .map((attachment) => String(attachment?.url || "").trim())
    .filter((url) => /^https:\/\//i.test(url))
    .slice(0, 3);
  if (config.bearerToken && !preferLegacyApi) {
    const response = await fetch(config.bearerSmsUrl, {
      method: "POST",
      cache: "no-store",
      ...(signal ? { signal } : {}),
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${config.bearerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: normalizePhoneLike(fromNumber),
        to: normalizePhoneLike(toNumber),
        text: normalizeText(body, 160),
        ...(mediaUrls.length ? { media: mediaUrls } : {}),
      }),
    });
    const payload = await response.json().catch(() => ({}));
    const providerError = Array.isArray(payload?.errors) ? payload.errors[0] : null;
    if (!response.ok || providerError) {
      const error = new Error(String(providerError?.detail || providerError?.title || payload?.message || "VoIP.ms SMS delivery failed."));
      error.code = "VOIPMS_SMS_FAILED";
      error.providerStatus = String(providerError?.code || payload?.status || "").trim() || null;
      throw error;
    }
    return {
      status: "sent",
      providerStatus: String(payload?.status || "success"),
      externalMessageId: String(payload?.id || payload?.message_id || payload?.data?.id || "").trim() || null,
      payload,
    };
  }
  if (!config.username || !config.password) {
    const missing = [
      !config.username ? "VOIPMS_API_USERNAME" : null,
      !config.password ? "VOIPMS_API_PASSWORD" : null,
    ].filter(Boolean);
    const error = new Error(`This deployment cannot read ${missing.join(" and ")}. Redeploy after attaching the variable to Production.`);
    error.code = "VOIPMS_SMS_NOT_CONFIGURED";
    throw error;
  }
  const url = new URL(config.apiBaseUrl);
  url.searchParams.set("api_username", config.username);
  url.searchParams.set("api_password", config.password);
  url.searchParams.set("method", mediaUrls.length ? "sendMMS" : "sendSMS");
  url.searchParams.set("did", normalizeVoipMsApiNumber(fromNumber));
  url.searchParams.set("dst", normalizeVoipMsApiNumber(toNumber));
  url.searchParams.set("message", normalizeText(body, 1600));
  mediaUrls.forEach((mediaUrl, index) => url.searchParams.set(`media${index + 1}`, mediaUrl));
  url.searchParams.set("content_type", "json");

  const response = await fetch(url, {
    method: "GET",
    cache: "no-store",
    ...(signal ? { signal } : {}),
    headers: { Accept: "application/json" },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || String(payload?.status || "").toLowerCase() !== "success") {
    const providerStatus = String(payload?.status || "").toLowerCase();
    const message = providerStatus === "ip_not_enabled"
      ? "VoIP.ms rejected this server IP. Enable it under SOAP and REST/JSON API before sending texts."
      : String(payload?.message || payload?.status || "VoIP.ms SMS delivery failed.");
    const error = new Error(message);
    error.code = "VOIPMS_SMS_FAILED";
    error.providerStatus = providerStatus || null;
    throw error;
  }
  return {
    status: "sent",
    providerStatus: String(payload.status || "success"),
    externalMessageId: String(payload.sms || payload.id || payload.message_id || "").trim() || null,
    payload,
  };
}

export function getVoipMsSyncSummary() {
  const config = getVoipMsSyncConfig();
  return {
    enabled: config.enabled,
    didNumbers: config.didNumbers,
    lookbackHours: config.lookbackHours,
    minSyncIntervalSeconds: config.minSyncIntervalSeconds,
    timezone: config.timezone,
    webhookPath: "/api/communications/voipms/sms/?secret=YOUR_SECRET&id={ID}&timestamp={TIMESTAMP}&from={FROM}&to={TO}&message={MESSAGE}&media={MEDIA}",
    secretHeaderName: "x-communications-secret",
    secretQueryParamName: "secret",
    secretConfigured: Boolean(String(process.env.COMMUNICATIONS_WEBHOOK_SECRET || "").trim()),
  };
}

export async function fetchVoipMsCdr({ fromDate, toDate } = {}) {
  const config = getVoipMsSyncConfig();
  if (!config.enabled) {
    const error = new Error("VoIP.ms sync is not configured.");
    error.code = "VOIPMS_SYNC_NOT_CONFIGURED";
    throw error;
  }

  const url = new URL(config.apiBaseUrl);
  url.searchParams.set("api_username", config.username);
  url.searchParams.set("api_password", config.password);
  url.searchParams.set("method", "getCDR");
  url.searchParams.set("content_type", "json");
  // VoIP.ms requires at least one call-status filter. Request every terminal
  // status so finance reporting reflects the complete billing ledger.
  url.searchParams.set("answered", "1");
  url.searchParams.set("noanswer", "1");
  url.searchParams.set("busy", "1");
  url.searchParams.set("failed", "1");

  if (fromDate instanceof Date && !Number.isNaN(fromDate.getTime())) {
    url.searchParams.set("date_from", fromDate.toISOString().slice(0, 10));
  }
  if (toDate instanceof Date && !Number.isNaN(toDate.getTime())) {
    url.searchParams.set("date_to", toDate.toISOString().slice(0, 10));
  }

  url.searchParams.set("timezone", config.timezone);

  const response = await measureMobileTiming("provider", () => (
    fetch(url, {
      method: "GET",
      cache: "no-store",
      headers: {
        Accept: "application/json",
      },
    })
  ));

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(String(payload?.message || payload?.status || "VoIP.ms API request failed."));
    error.code = "VOIPMS_API_FAILED";
    throw error;
  }

  const records = payloadToRecordList(payload);
  if (records.length === 0 && payload?.status && String(payload.status).toLowerCase() !== "success") {
    const error = new Error(String(payload?.status || "VoIP.ms API returned no records."));
    error.code = "VOIPMS_API_FAILED";
    throw error;
  }

  return payload;
}

export async function fetchVoipMsBalance() {
  const config = getVoipMsSyncConfig();
  if (!config.enabled) { const error = new Error("VoIP.ms is not configured."); error.code = "VOIPMS_SYNC_NOT_CONFIGURED"; throw error; }
  const url = new URL(config.apiBaseUrl);
  url.searchParams.set("api_username", config.username);
  url.searchParams.set("api_password", config.password);
  url.searchParams.set("method", "getBalance");
  url.searchParams.set("content_type", "json");
  const response = await measureMobileTiming("provider", () => fetch(url, { cache: "no-store", headers: { Accept: "application/json" } }));
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || String(payload?.status || "").toLowerCase() !== "success") { const error = new Error(String(payload?.message || payload?.status || "VoIP.ms balance request failed.")); error.code = "VOIPMS_API_FAILED"; throw error; }
  const balance = Number(payload.balance?.current_balance ?? payload.balance?.balance ?? payload.balance ?? payload.current_balance ?? payload.account_balance);
  if (!Number.isFinite(balance)) throw new Error("VoIP.ms returned an invalid account balance.");
  return { balance, currency: String(payload.currency || "USD"), raw: payload };
}

export function parseVoipMsRecordList(payload = {}) {
  return payloadToRecordList(payload);
}
