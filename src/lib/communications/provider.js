import { quoProvider } from "@/lib/communications/quo";
import { playgroundContext } from "@/lib/playground/context";
import { manualProvider } from "@/lib/communications/manualProvider";
import { mockProvider } from "@/lib/communications/mockProvider";
import { asteriskProvider } from "@/lib/communications/asteriskProvider";
import { voipmsProvider } from "@/lib/communications/voipmsProvider";
import { getVoipMsSyncSummary } from "@/lib/communications/voipms";

export const DEFAULT_COMMUNICATIONS_PROVIDER = "asterisk";

const PROVIDER_REGISTRY = new Map([
  [quoProvider.id, quoProvider],
  [manualProvider.id, manualProvider],
  [mockProvider.id, mockProvider],
  [asteriskProvider.id, asteriskProvider],
  [voipmsProvider.id, voipmsProvider],
]);

function normalizeProviderName(value) {
  return String(value || DEFAULT_COMMUNICATIONS_PROVIDER).trim().toLowerCase() || DEFAULT_COMMUNICATIONS_PROVIDER;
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

function getWebhookConfig(providerId) {
  return {
    path: "/api/dashboard/communications/provider/webhook",
    providerHint: providerId,
    secretHeaderName: "x-communications-secret",
    secretQueryParamName: "secret",
    providerHeaderName: "x-communications-provider",
    secretConfigured: Boolean(String(process.env.COMMUNICATIONS_WEBHOOK_SECRET || "").trim()),
    acceptedMethods: ["POST", "GET"],
    acceptedContentTypes: ["application/json", "application/x-www-form-urlencoded", "query-string"],
    expectedMissedCallSignals: [
      "DialEnd with DialStatus=NOANSWER or CANCEL",
      "Hangup with Cause=19",
      "Normalized call event with status=missed",
    ],
  };
}

export function listCommunicationProviderModes() {
  return [...PROVIDER_REGISTRY.values()]
    .filter((provider) => !provider.hiddenFromSelection)
    .map((provider) => provider.id);
}

export function resolveProviderByName(name = "", { fallbackName = DEFAULT_COMMUNICATIONS_PROVIDER } = {}) {
  const normalized = normalizeProviderName(name);
  const fallback = normalizeProviderName(fallbackName);
  return PROVIDER_REGISTRY.get(normalized) || PROVIDER_REGISTRY.get(fallback) || asteriskProvider;
}

export function resolveCommunicationsProvider({ providerName = "", user = null } = {}) {
  const selectedName = normalizeProviderName(
    providerName || process.env.COMMUNICATIONS_PROVIDER || DEFAULT_COMMUNICATIONS_PROVIDER,
  );
  const provider = resolveProviderByName(selectedName);
  const softphone = provider?.getSoftphoneBootstrap?.({ user }) || { enabled: false };
  if (playgroundContext()?.mode === "playground") Object.assign(softphone, { launchUrl: null, websocketUrl: null, sipDomain: "playground.invalid" });
  const defaultPhoneNumber =
    playgroundContext()?.mode === "playground" ? "+12025550100" : String(process.env.COMMUNICATIONS_DEFAULT_PHONE_NUMBER || "").trim() || "";
  const ringTimeoutSeconds = Number(process.env.COMMUNICATIONS_RING_TIMEOUT_SECONDS || 25);

  return {
    provider,
    providerName: provider.id,
    isManual: provider.id === "manual",
    supportsSmsSend: Boolean(provider?.supportsSmsSend),
    supportsVoiceDial: Boolean(provider?.supportsVoiceDial),
    supportsWebhook: Boolean(provider?.supportsWebhook),
    supportsBrowserSoftphone: Boolean(provider?.supportsBrowserSoftphone),
    supportsEventBridge: Boolean(provider?.supportsEventBridge),
    softphone,
    availableProviders: listCommunicationProviderModes(),
    defaultInboxName: String(process.env.COMMUNICATIONS_DEFAULT_INBOX_NAME || "Company Calls").trim() || "Company Calls",
    defaultPhoneNumber,
    callCenterConfig: {
      businessNumber: defaultPhoneNumber,
      provider: provider.id,
      ringStrategy: String(process.env.COMMUNICATIONS_RING_STRATEGY || "ring all").trim() || "ring all",
      ringTimeoutSeconds: Number.isFinite(ringTimeoutSeconds) && ringTimeoutSeconds > 0 ? ringTimeoutSeconds : 25,
      afterHoursBehavior: String(process.env.COMMUNICATIONS_AFTER_HOURS_BEHAVIOR || "standard").trim() || "standard",
      recordingEnabled: String(process.env.COMMUNICATIONS_RECORDING_ENABLED || "true").trim().toLowerCase() !== "false",
      defaultQueue: String(process.env.COMMUNICATIONS_DEFAULT_QUEUE || "rebuildit-main").trim() || "rebuildit-main",
      staffExtensions: parseJson(process.env.COMMUNICATIONS_STAFF_EXTENSIONS_JSON, {}),
    },
    callEventWebhook: getWebhookConfig(provider.id),
    upstreamSources: {
      voipms: getVoipMsSyncSummary(),
    },
  };
}
