function normalizeTimestamp(value) {
  const parsed = value ? new Date(value) : new Date();
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString();
  return parsed.toISOString();
}

function clampNumber(value, fallback = 0) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.floor(parsed));
}

function normalizeStatus(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (["ringing", "answered", "missed", "ended", "failed"].includes(normalized)) return normalized;
  return "ringing";
}

function toEventType(status) {
  if (status === "ringing") return "call.ringing";
  if (status === "answered") return "call.answered";
  if (status === "missed") return "call.missed";
  if (status === "failed") return "call.failed";
  return "call.ended";
}

function parseExtensionOverrides() {
  const raw = String(process.env.COMMUNICATIONS_STAFF_EXTENSIONS_JSON || "").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeExtension(value) {
  const digits = String(value || "").replace(/[^\d]/g, "").slice(0, 8);
  return digits || "";
}

function deriveStaffExtension(user = null) {
  const overrides = parseExtensionOverrides();
  const byId = normalizeExtension(user?.id ? overrides[String(user.id)] : "");
  if (byId) return byId;

  const byEmail = normalizeExtension(user?.email ? overrides[String(user.email).toLowerCase()] : "");
  if (byEmail) return byEmail;

  const numericId = Number(user?.id);
  if (Number.isFinite(numericId) && numericId > 0) {
    return String(6000 + (numericId % 1000));
  }

  return "6000";
}

function normalizeCallEvent(event = {}) {
  const status = normalizeStatus(event.status || event.callStatus || event.state || event.type);
  const occurredAt = normalizeTimestamp(event.occurredAt || event.startedAt || event.createdAt);
  return {
    kind: "call",
    provider: "mock",
    eventType: toEventType(status),
    status,
    occurredAt,
    externalCallId: String(event.externalCallId || event.callId || `mock-${Date.now()}`),
    direction: String(event.direction || "outbound").toLowerCase() === "inbound" ? "inbound" : "outbound",
    fromNumber: String(event.fromNumber || event.from || "").trim(),
    toNumber: String(event.toNumber || event.to || "").trim(),
    fromExtension: normalizeExtension(event.fromExtension || ""),
    toExtension: normalizeExtension(event.toExtension || ""),
    durationSeconds: clampNumber(event.durationSeconds, 0),
    transcriptText: String(event.transcriptText || "").trim(),
    summaryText: String(event.summaryText || "").trim(),
    recordingUrl: String(event.recordingUrl || "").trim(),
    contactName: String(event.contactName || "").trim(),
    metadata: event.metadata && typeof event.metadata === "object" ? event.metadata : {},
  };
}

function normalizeWebhookPayload(payload = {}) {
  const events = Array.isArray(payload?.events) ? payload.events : [payload];
  return events
    .map((event) => {
      const eventKind = String(event?.kind || "").trim().toLowerCase();
      if (eventKind && eventKind !== "call") return null;

      const eventType = String(event?.eventType || event?.type || "").trim().toLowerCase();
      if (eventType.includes("message")) return null;

      return normalizeCallEvent(event);
    })
    .filter(Boolean);
}

export const mockProvider = {
  id: "mock",
  label: "Mock PBX",
  supportsSmsSend: false,
  supportsVoiceDial: true,
  supportsWebhook: true,
  supportsBrowserSoftphone: true,
  supportsEventBridge: true,
  getSoftphoneBootstrap({ user } = {}) {
    const extension = deriveStaffExtension(user);
    const softphoneUrl = String(process.env.COMMUNICATIONS_SOFTPHONE_URL || "").trim();
    const sipDomain = String(process.env.COMMUNICATIONS_SIP_DOMAIN || "pbx.local").trim();
    return {
      enabled: true,
      mode: "mock",
      extension,
      sipDomain,
      launchUrl: softphoneUrl || null,
      websocketUrl: String(process.env.COMMUNICATIONS_SIP_WS_URL || "").trim() || null,
      canOriginateFromServer: true,
    };
  },
  normalizeWebhookPayload,
  async originateCall({
    fromExtension = "",
    toExtension = "",
    toNumber = "",
    contactName = "",
    metadata = {},
  } = {}) {
    const occurredAt = new Date().toISOString();
    const externalCallId = `mock-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const target = toExtension ? `sip:${toExtension}` : toNumber ? `tel:${toNumber}` : "";

    const initialEvent = normalizeCallEvent({
      status: "ringing",
      occurredAt,
      externalCallId,
      direction: "outbound",
      fromExtension: normalizeExtension(fromExtension),
      toExtension: normalizeExtension(toExtension),
      toNumber,
      contactName,
      metadata: {
        target,
        ...metadata,
      },
    });

    return {
      ok: true,
      provider: "mock",
      externalCallId,
      status: "ringing",
      startedAt: occurredAt,
      dialTarget: target,
      events: [initialEvent],
    };
  },
  async sendMessage({ body = "" } = {}) {
    return {
      status: "logged",
      externalMessageId: null,
      providerStatus: "mock_logged",
      body,
    };
  },
};
