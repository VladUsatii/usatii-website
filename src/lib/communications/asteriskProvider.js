import { measureMobileTiming } from "@/lib/mobile/timing";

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

function normalizePhoneLike(value) {
  return String(value || "").replace(/[^\d+]/g, "").trim();
}

function normalizeExtension(value) {
  const digits = String(value || "").replace(/[^\d]/g, "").slice(0, 8);
  return digits || "";
}

function isWebSocketUrl(value) {
  return /^wss?:\/\//i.test(String(value || "").trim());
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  if (typeof value === "object") return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function parseExtensionOverrides() {
  return parseJson(process.env.COMMUNICATIONS_STAFF_EXTENSIONS_JSON, {});
}

function parseSipPasswordOverrides() {
  return parseJson(process.env.COMMUNICATIONS_STAFF_SIP_PASSWORDS_JSON, {});
}

function parseSipCredentialOverrides() {
  return parseJson(process.env.COMMUNICATIONS_STAFF_SIP_CREDENTIALS_JSON, {});
}

function lookupStaffExtension(user = null) {
  const overrides = parseExtensionOverrides();
  const byId = normalizeExtension(user?.id ? overrides[String(user.id)] : "");
  if (byId) return byId;

  const byEmail = normalizeExtension(user?.email ? overrides[String(user.email).toLowerCase()] : "");
  if (byEmail) return byEmail;

  return "";
}

function deriveStaffExtension(user = null, { allowGeneratedFallback = true } = {}) {
  const explicit = lookupStaffExtension(user);
  if (explicit) return explicit;
  if (!allowGeneratedFallback) return "";

  const numericId = Number(user?.id);
  if (Number.isFinite(numericId) && numericId > 0) {
    return String(6000 + (numericId % 1000));
  }

  return "6000";
}

function resolveCredentialOverride(user = null) {
  const overrides = parseSipCredentialOverrides();
  const byId = user?.id ? overrides[String(user.id)] : null;
  if (byId) return byId;

  const emailKey = user?.email ? String(user.email).toLowerCase() : "";
  const byEmail = emailKey ? overrides[emailKey] : null;
  if (byEmail) return byEmail;

  return null;
}

function deriveAuthorizationUsername({ user = null, extension = "" } = {}) {
  const override = resolveCredentialOverride(user);
  if (override && typeof override === "object") {
    const explicit = String(
      override.authorizationUsername || override.authorization_username || override.username || "",
    ).trim();
    if (explicit) return explicit;
  }

  return normalizeExtension(extension) || deriveStaffExtension(user);
}

function deriveSipPassword({ user = null, extension = "" } = {}) {
  const override = resolveCredentialOverride(user);
  if (override && typeof override === "object") {
    const explicit = String(override.sipPassword || override.password || override.secret || "").trim();
    if (explicit) return explicit;
  }

  const passwordOverrides = parseSipPasswordOverrides();
  const byId = user?.id ? String(passwordOverrides[String(user.id)] || "").trim() : "";
  if (byId) return byId;

  const emailKey = user?.email ? String(user.email).toLowerCase() : "";
  const byEmail = emailKey ? String(passwordOverrides[emailKey] || "").trim() : "";
  if (byEmail) return byEmail;

  const byExtension = extension ? String(passwordOverrides[String(extension)] || "").trim() : "";
  if (byExtension) return byExtension;

  return "";
}

function deriveDisplayName(user = null) {
  return String(user?.name || user?.email || "Rebuildit Staff").trim();
}

function isExtensionLike(value) {
  const digits = normalizeExtension(value);
  return Boolean(digits && digits.length >= 2 && digits.length <= 8);
}

function normalizeDirection({ explicitDirection = "", fromNumber = "", toNumber = "" } = {}) {
  const explicit = String(explicitDirection || "").trim().toLowerCase();
  if (explicit === "inbound" || explicit === "outbound") return explicit;

  if (isExtensionLike(fromNumber) && !isExtensionLike(toNumber)) return "outbound";
  if (!isExtensionLike(fromNumber) && isExtensionLike(toNumber)) return "inbound";
  return "inbound";
}

function buildDialEndpoint({ toExtension = "", toNumber = "" } = {}) {
  const normalizedExtension = normalizeExtension(toExtension);
  if (normalizedExtension) {
    return {
      endpoint: `PJSIP/${normalizedExtension}`,
      target: `sip:${normalizedExtension}`,
    };
  }

  const normalizedNumber = normalizePhoneLike(toNumber);
  if (!normalizedNumber) return null;

  const template = String(process.env.ASTERISK_OUTBOUND_ENDPOINT_TEMPLATE || "").trim();
  if (template.includes("{number}")) {
    const endpoint = template.replaceAll("{number}", normalizedNumber);
    return {
      endpoint,
      target: `tel:${normalizedNumber}`,
    };
  }

  return null;
}

function normalizeAmiStatus(eventName, payload = {}) {
  const dialStatus = String(payload?.DialStatus || payload?.dialStatus || "").trim().toUpperCase();
  const cause = Number(payload?.Cause || payload?.cause || 0);
  const lower = String(eventName || "").trim().toLowerCase();

  if (lower.includes("dialbegin") || lower.includes("newchannel")) return "ringing";
  if (lower.includes("dialend")) {
    if (dialStatus === "ANSWER") return "answered";
    if (dialStatus === "NOANSWER" || dialStatus === "CANCEL") return "missed";
    if (dialStatus === "BUSY" || dialStatus === "CONGESTION" || dialStatus === "CHANUNAVAIL") return "failed";
  }
  if (lower.includes("hangup")) {
    if ([19].includes(cause) || dialStatus === "NOANSWER") return "missed";
    if ([17, 18, 21, 34, 38, 41, 44, 47, 49].includes(cause)) return "failed";
    return "ended";
  }

  return "ringing";
}

function normalizeAriStatus(eventName, payload = {}) {
  const lower = String(eventName || "").trim().toLowerCase();
  const channelState = String(payload?.channel?.state || payload?.state || "").trim().toLowerCase();

  if (lower.includes("stasisstart") || lower.includes("channelcreated")) return "ringing";
  if (lower.includes("bridgestart") || lower.includes("bridgeenter")) return "answered";
  if (lower.includes("channelstatechange") && channelState === "up") return "answered";
  if (lower.includes("channelhanguprequest") || lower.includes("stasisend") || lower.includes("channeldestroyed")) {
    return "ended";
  }
  return "ringing";
}

function toEventType(status) {
  if (status === "ringing") return "call.ringing";
  if (status === "answered") return "call.answered";
  if (status === "missed") return "call.missed";
  if (status === "failed") return "call.failed";
  return "call.ended";
}

function normalizeCanonicalEvent(event = {}) {
  const status = String(event.status || "").trim().toLowerCase();
  const normalizedStatus = ["ringing", "answered", "missed", "failed", "ended"].includes(status) ? status : "ringing";
  const occurredAt = normalizeTimestamp(event.occurredAt || event.timestamp || event.startedAt || event.createdAt);
  const fromNumber = normalizePhoneLike(event.fromNumber || event.from || "");
  const toNumber = normalizePhoneLike(event.toNumber || event.to || "");
  const direction = normalizeDirection({
    explicitDirection: event.direction,
    fromNumber,
    toNumber,
  });

  return {
    kind: "call",
    provider: "asterisk",
    eventType: toEventType(normalizedStatus),
    status: normalizedStatus,
    occurredAt,
    externalCallId: String(event.externalCallId || event.callId || event.uniqueid || event.linkedid || `asterisk-${Date.now()}`),
    direction,
    fromNumber,
    toNumber,
    fromExtension: normalizeExtension(event.fromExtension || fromNumber),
    toExtension: normalizeExtension(event.toExtension || toNumber),
    durationSeconds: clampNumber(event.durationSeconds, 0),
    transcriptText: String(event.transcriptText || "").trim(),
    summaryText: String(event.summaryText || "").trim(),
    recordingUrl: String(event.recordingUrl || "").trim(),
    contactName: String(event.contactName || "").trim(),
    metadata: event.metadata && typeof event.metadata === "object" ? event.metadata : {},
  };
}

function normalizeAmiEvent(payload = {}) {
  const eventName = String(payload?.Event || payload?.event || "").trim();
  if (!eventName) return null;

  const status = normalizeAmiStatus(eventName, payload);
  const fromNumber = normalizePhoneLike(
    payload?.CallerIDNum || payload?.calleridnum || payload?.SrcCallerIDNum || payload?.srcCallerIDNum || "",
  );
  const toNumber = normalizePhoneLike(
    payload?.ConnectedLineNum ||
      payload?.connectedlinenum ||
      payload?.DestCallerIDNum ||
      payload?.destcalleridnum ||
      payload?.Exten ||
      "",
  );
  const occurredAt = normalizeTimestamp(payload?.Timestamp || payload?.timestamp || payload?.EventTime || payload?.eventTime);

  return normalizeCanonicalEvent({
    status,
    occurredAt,
    externalCallId: payload?.Linkedid || payload?.DestLinkedid || payload?.Uniqueid || payload?.DestUniqueid || "",
    direction: payload?.Direction || payload?.direction || "",
    fromNumber,
    toNumber,
    contactName: payload?.CallerIDName || payload?.calleridname || "",
    durationSeconds: payload?.Duration || payload?.duration || 0,
    metadata: {
      source: "ami",
      eventName,
      dialStatus: payload?.DialStatus || payload?.dialStatus || null,
      cause: payload?.Cause || payload?.cause || null,
      raw: payload,
    },
  });
}

function normalizeAriEvent(payload = {}) {
  const eventName = String(payload?.type || payload?.event || "").trim();
  if (!eventName) return null;

  const status = normalizeAriStatus(eventName, payload);
  const occurredAt = normalizeTimestamp(payload?.timestamp || payload?.occurredAt || payload?.createdAt);
  const channel = payload?.channel && typeof payload.channel === "object" ? payload.channel : {};
  const caller = channel?.caller && typeof channel.caller === "object" ? channel.caller : {};
  const connected = channel?.connected && typeof channel.connected === "object" ? channel.connected : {};

  return normalizeCanonicalEvent({
    status,
    occurredAt,
    externalCallId: channel?.id || payload?.linkedid || payload?.callId || "",
    direction: payload?.direction || "",
    fromNumber: caller?.number || payload?.fromNumber || "",
    toNumber: connected?.number || payload?.toNumber || "",
    contactName: caller?.name || payload?.contactName || "",
    metadata: {
      source: "ari",
      eventName,
      raw: payload,
    },
  });
}

function normalizeWebhookPayload(payload = {}) {
  const events = Array.isArray(payload?.events) ? payload.events : [payload];
  return events
    .map((event) => {
      if (!event || typeof event !== "object") return null;

      const explicitKind = String(event.kind || "").trim().toLowerCase();
      if (explicitKind === "call") {
        return normalizeCanonicalEvent(event);
      }
      if (explicitKind && explicitKind !== "call") {
        return null;
      }

      if (event.Event || event.event) {
        return normalizeAmiEvent(event);
      }

      if (event.type || event.channel || event.asterisk_id) {
        return normalizeAriEvent(event);
      }

      return normalizeCanonicalEvent(event);
    })
    .filter(Boolean);
}

function getAriConfig() {
  const rawBaseUrl = String(process.env.ASTERISK_ARI_BASE_URL || "").trim();
  const baseUrl = rawBaseUrl.endsWith("/") ? rawBaseUrl : (rawBaseUrl ? `${rawBaseUrl}/` : "");
  const username = String(process.env.ASTERISK_ARI_USERNAME || "").trim();
  const password = String(process.env.ASTERISK_ARI_PASSWORD || "").trim();
  const appName = String(process.env.ASTERISK_ARI_APP || "usatii").trim();

  return {
    baseUrl,
    username,
    password,
    appName,
    enabled: Boolean(baseUrl && username && password),
  };
}

function getBridgeConfig() {
  const rawBaseUrl = String(process.env.ASTERISK_BRIDGE_BASE_URL || "").trim();
  const baseUrl = rawBaseUrl.endsWith("/") ? rawBaseUrl : (rawBaseUrl ? `${rawBaseUrl}/` : "");
  const token = String(process.env.ASTERISK_BRIDGE_TOKEN || "").trim();

  return {
    baseUrl,
    token,
    enabled: Boolean(baseUrl && token),
  };
}

async function originateOverBridge({
  fromExtension = "",
  toExtension = "",
  toNumber = "",
  contactName = "",
  metadata = {},
} = {}) {
  const config = getBridgeConfig();
  if (!config.enabled) {
    const error = new Error("PBX bridge is not configured.");
    error.code = "ASTERISK_NOT_CONFIGURED";
    throw error;
  }

  const url = new URL("originate", config.baseUrl);
  const payload = {
    fromExtension: normalizeExtension(fromExtension),
    toNumber: normalizePhoneLike(toNumber),
    contactName: String(contactName || "").trim(),
    metadata: metadata && typeof metadata === "object" ? metadata : {},
  };

  const normalizedToExtension = normalizeExtension(toExtension);
  if (normalizedToExtension) {
    payload.toExtension = normalizedToExtension;
  }

  let response;
  try {
    response = await measureMobileTiming("provider", () => (
      fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
        cache: "no-store",
      })
    ));
  } catch (error) {
    const bridgeError = new Error("PBX bridge is unreachable.");
    bridgeError.code = "ASTERISK_BRIDGE_UNREACHABLE";
    bridgeError.cause = error;
    throw bridgeError;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(String(data?.error || data?.message || "PBX bridge originate failed."));
    error.code = "ASTERISK_BRIDGE_FAILED";
    error.details = data;
    throw error;
  }

  return data;
}

async function answerInboundOverBridge({
  callSessionId = "",
  pbxChannelId = "",
  toExtension = "",
  toNumber = "",
  acceptedByUserId = "",
  deviceId = "",
  ringAttemptId = "",
  metadata = {},
} = {}) {
  const config = getBridgeConfig();
  if (!config.enabled) {
    const error = new Error("PBX bridge is not configured for inbound call answers.");
    error.code = "ASTERISK_BRIDGE_REQUIRED";
    throw error;
  }

  const normalizedPbxChannelId = String(pbxChannelId || "").trim();
  const normalizedToExtension = normalizeExtension(toExtension);
  const normalizedToNumber = normalizePhoneLike(toNumber);
  if (!normalizedPbxChannelId || (!normalizedToExtension && !normalizedToNumber)) {
    const error = new Error("PBX channel and answering audio target are required.");
    error.code = "ASTERISK_BRIDGE_TARGET_REQUIRED";
    throw error;
  }

  const url = new URL("inbound/answer", config.baseUrl);
  let response;
  try {
    response = await measureMobileTiming("provider", () => (
      fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.token}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          callSessionId: String(callSessionId || "").trim(),
          pbxChannelId: normalizedPbxChannelId,
          toExtension: normalizedToExtension,
          toNumber: normalizedToNumber,
          acceptedByUserId: String(acceptedByUserId || "").trim(),
          deviceId: String(deviceId || "").trim(),
          ringAttemptId: String(ringAttemptId || "").trim(),
          metadata: metadata && typeof metadata === "object" ? metadata : {},
        }),
        cache: "no-store",
      })
    ));
  } catch (error) {
    const bridgeError = new Error("PBX bridge is unreachable.");
    bridgeError.code = "ASTERISK_BRIDGE_UNREACHABLE";
    bridgeError.cause = error;
    throw bridgeError;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(String(data?.error || data?.message || "PBX bridge answer failed."));
    error.code = "ASTERISK_BRIDGE_FAILED";
    error.details = data;
    throw error;
  }

  return data;
}

async function originateOverAri({
  endpoint,
  callerId = "",
  timeoutSeconds = 35,
  context = "",
  extension = "",
  priority = 1,
} = {}) {
  const config = getAriConfig();
  if (!config.enabled) {
    const error = new Error("Asterisk ARI is not configured.");
    error.code = "ASTERISK_NOT_CONFIGURED";
    throw error;
  }

  const url = new URL("channels", config.baseUrl);
  url.searchParams.set("endpoint", endpoint);
  url.searchParams.set("app", config.appName);
  url.searchParams.set("timeout", String(Math.max(1, Math.floor(timeoutSeconds)) * 1000));
  if (callerId) {
    url.searchParams.set("callerId", callerId);
  }
  if (context && extension) {
    url.searchParams.set("context", context);
    url.searchParams.set("extension", extension);
    url.searchParams.set("priority", String(Math.max(1, Math.floor(priority))));
  }

  let response;
  try {
    response = await measureMobileTiming("provider", () => (
      fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${config.username}:${config.password}`).toString("base64")}`,
          Accept: "application/json",
        },
        cache: "no-store",
      })
    ));
  } catch (error) {
    const ariError = new Error("Asterisk is unreachable.");
    ariError.code = "ASTERISK_PBX_UNREACHABLE";
    ariError.cause = error;
    throw ariError;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(String(data?.message || "Asterisk originate failed."));
    error.code = "ASTERISK_ORIGINATE_FAILED";
    error.details = data;
    throw error;
  }

  return data;
}

export const asteriskProvider = {
  id: "asterisk",
  label: "Asterisk PBX",
  supportsSmsSend: false,
  supportsVoiceDial: true,
  supportsWebhook: true,
  supportsBrowserSoftphone: true,
  supportsEventBridge: true,
  getSoftphoneBootstrap({ user } = {}) {
    const extension = deriveStaffExtension(user, { allowGeneratedFallback: false });
    const sipDomain = String(process.env.COMMUNICATIONS_SIP_DOMAIN || process.env.ASTERISK_SIP_DOMAIN || "pbx.local").trim();
    const websocketUrl = String(process.env.COMMUNICATIONS_SIP_WS_URL || process.env.ASTERISK_WEBRTC_WS_URL || "").trim();
    const authorizationUsername = deriveAuthorizationUsername({ user, extension });
    const sipPassword = deriveSipPassword({ user, extension });
    const configurationError = !extension
      ? "No staff extension is assigned for this user."
      : !websocketUrl
      ? "Browser softphone WebSocket URL is not configured."
      : !isWebSocketUrl(websocketUrl)
        ? "Browser softphone WebSocket URL must start with ws:// or wss:// and point to Asterisk's /ws endpoint."
      : !sipDomain
        ? "SIP domain is not configured."
        : !authorizationUsername
          ? "SIP authorization username is missing."
          : !sipPassword
            ? "No SIP password is configured for this staff member."
            : "";

    return {
      enabled: !configurationError,
      mobileReceiveEnabled: Boolean(extension),
      mode: "asterisk",
      extension,
      sipDomain,
      websocketUrl: websocketUrl || null,
      authorizationUsername,
      sipPassword: sipPassword || null,
      displayName: deriveDisplayName(user),
      launchUrl: String(process.env.COMMUNICATIONS_SOFTPHONE_URL || "").trim() || null,
      canOriginateFromServer: getBridgeConfig().enabled || getAriConfig().enabled,
      configurationError: configurationError || null,
    };
  },
  normalizeWebhookPayload,
  async answerInboundCall({
    callSession = null,
    acceptedAttempt = null,
    user = null,
    metadata = {},
  } = {}) {
    const acceptedSurface = String(acceptedAttempt?.surface || metadata?.surface || "").trim().toLowerCase();
    const callbackNumber = normalizePhoneLike(acceptedAttempt?.metadataJson?.callbackNumber || "");
    const mediaMode = String(acceptedAttempt?.metadataJson?.mediaMode || "").trim().toLowerCase();
    const usesNativeMobileAudio = acceptedSurface === "mobile" && mediaMode === "native_sip";
    const toExtension = acceptedSurface !== "mobile" || usesNativeMobileAudio ? acceptedAttempt?.extensionNumber : "";
    return answerInboundOverBridge({
      callSessionId: callSession?.id,
      pbxChannelId: callSession?.pbxChannelId || callSession?.providerCallId || callSession?.externalCallId,
      toExtension,
      toNumber: acceptedSurface === "mobile" && !usesNativeMobileAudio ? callbackNumber : "",
      acceptedByUserId: user?.id,
      deviceId: acceptedAttempt?.deviceId,
      ringAttemptId: acceptedAttempt?.id,
      metadata: {
        ...metadata,
        nativeSip: usesNativeMobileAudio,
      },
    });
  },
  async originateCall({
    user = null,
    fromExtension = "",
    toExtension = "",
    toNumber = "",
    contactName = "",
    context = "",
    extension = "",
    timeoutSeconds = 35,
    metadata = {},
  } = {}) {
    const sourceExtension = normalizeExtension(fromExtension) || deriveStaffExtension(user, { allowGeneratedFallback: false });
    const normalizedToExtension = normalizeExtension(toExtension);
    const normalizedToNumber = normalizePhoneLike(toNumber);
    if (!sourceExtension) {
      const error = new Error("No staff extension is assigned for this user.");
      error.code = "ASTERISK_EXTENSION_REQUIRED";
      throw error;
    }
    if (!normalizedToExtension && !normalizedToNumber) {
      const error = new Error("No valid Asterisk dial target.");
      error.code = "ASTERISK_TARGET_REQUIRED";
      throw error;
    }

    const bridgeConfig = getBridgeConfig();
    const occurredAt = new Date().toISOString();
    if (bridgeConfig.enabled) {
      const response = await originateOverBridge({
        fromExtension: sourceExtension,
        toExtension: normalizedToExtension,
        toNumber: normalizedToNumber,
        contactName,
        metadata,
      });

      const externalCallId = String(
        response?.externalCallId || response?.callId || response?.bridgeCallId || response?.id || `asterisk-${Date.now()}`,
      );
      const event = normalizeCanonicalEvent({
        status: "ringing",
        occurredAt,
        externalCallId,
        direction: "outbound",
        fromExtension: sourceExtension,
        toExtension: normalizedToExtension,
        toNumber: normalizedToNumber,
        contactName,
        metadata: {
          source: "pbx_bridge_originate",
          bridgeResponse: response,
          ...metadata,
        },
      });

      return {
        ok: true,
        provider: "asterisk",
        externalCallId,
        status: "ringing",
        startedAt: occurredAt,
        dialTarget: normalizedToNumber ? `tel:${normalizedToNumber}` : `sip:${normalizedToExtension}`,
        events: [event],
        providerResponse: response,
      };
    }

    const target = buildDialEndpoint({ toExtension: normalizedToExtension, toNumber: normalizedToNumber });
    if (!target?.endpoint) {
      const error = new Error("No valid Asterisk dial target.");
      error.code = "ASTERISK_TARGET_REQUIRED";
      throw error;
    }

    const callerIdLabel = String(process.env.ASTERISK_CALLERID_PREFIX || "Rebuildit").trim();
    const callerId = `"${callerIdLabel}" <${sourceExtension}>`;
    const response = await originateOverAri({
      endpoint: target.endpoint,
      callerId,
      timeoutSeconds,
      context,
      extension,
      priority: 1,
    });

    const externalCallId = String(response?.id || response?.channelId || response?.uniqueid || `asterisk-${Date.now()}`);
    const event = normalizeCanonicalEvent({
      status: "ringing",
      occurredAt,
      externalCallId,
      direction: "outbound",
      fromExtension: sourceExtension,
      toExtension: normalizedToExtension,
      toNumber: normalizedToNumber,
      metadata: {
        source: "ari_originate",
        endpoint: target.endpoint,
        ariResponse: response,
        ...metadata,
      },
    });

    return {
      ok: true,
      provider: "asterisk",
      externalCallId,
      status: "ringing",
      startedAt: occurredAt,
      dialTarget: target.target,
      events: [event],
      providerResponse: response,
    };
  },
  async sendMessage({ body = "" } = {}) {
    return {
      status: "logged",
      externalMessageId: null,
      providerStatus: "asterisk_message_not_supported",
      body,
    };
  },
};
