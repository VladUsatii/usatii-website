import { normalizeVoipMsWebhookPayload, sendVoipMsSms } from "@/lib/communications/voipms";

export const voipmsProvider = {
  id: "voipms",
  label: "VoIP.ms",
  hiddenFromSelection: true,
  supportsSmsSend: true,
  supportsVoiceDial: false,
  supportsWebhook: true,
  supportsBrowserSoftphone: false,
  supportsEventBridge: false,
  async originateCall() {
    const error = new Error("VoIP.ms upstream mode does not support dashboard-originated calls.");
    error.code = "PROVIDER_ORIGINATE_UNSUPPORTED";
    throw error;
  },
  getSoftphoneBootstrap() {
    return {
      enabled: false,
      reason: "upstream_did",
    };
  },
  normalizeWebhookPayload(payload = {}) {
    return normalizeVoipMsWebhookPayload(payload);
  },
  async sendMessage({ fromNumber = "", toNumber = "", body = "", attachments = [] } = {}) {
    return sendVoipMsSms({ fromNumber, toNumber, body, attachments });
  },
};
