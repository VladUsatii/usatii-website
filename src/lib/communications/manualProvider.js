export const manualProvider = {
  id: "manual",
  label: "Manual",
  supportsSmsSend: false,
  supportsVoiceDial: false,
  supportsWebhook: false,
  supportsBrowserSoftphone: false,
  supportsEventBridge: false,
  async originateCall() {
    return {
      ok: false,
      reason: "manual_mode",
    };
  },
  getSoftphoneBootstrap() {
    return {
      enabled: false,
      reason: "manual_mode",
    };
  },
  normalizeWebhookPayload() {
    return [];
  },
  async sendMessage({ body = "" } = {}) {
    return {
      status: "logged",
      externalMessageId: null,
      providerStatus: "manual_logged",
      body,
    };
  },
};
