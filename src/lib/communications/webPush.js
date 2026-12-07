import webpush from "web-push";

function text(value, maxLength = 4000) {
  return String(value || "").trim().slice(0, maxLength);
}

export function getWebPushConfig() {
  const publicKey = text(process.env.WEB_PUSH_VAPID_PUBLIC_KEY, 500);
  const privateKey = text(process.env.WEB_PUSH_VAPID_PRIVATE_KEY, 500);
  const subject = text(process.env.WEB_PUSH_VAPID_SUBJECT || "https://www.usatii.com", 500);
  return {
    publicKey,
    privateKey,
    subject,
    enabled: Boolean(publicKey && privateKey && subject),
  };
}

export function getWebPushPublicConfig() {
  const config = getWebPushConfig();
  return {
    enabled: config.enabled,
    publicKey: config.enabled ? config.publicKey : "",
  };
}

export async function sendWebPushNotification({
  endpoint = "",
  authKey = "",
  p256dhKey = "",
  payload = {},
  ttlSeconds = 60,
  timeoutMs = 0,
} = {}) {
  const config = getWebPushConfig();
  if (!config.enabled) {
    return {
      ok: false,
      statusCode: 0,
      error: "Web Push VAPID keys are not configured.",
    };
  }

  const subscription = {
    endpoint: text(endpoint, 2000),
    keys: {
      auth: text(authKey, 500),
      p256dh: text(p256dhKey, 500),
    },
  };
  if (!subscription.endpoint || !subscription.keys.auth || !subscription.keys.p256dh) {
    return {
      ok: false,
      statusCode: 0,
      error: "Web Push subscription is incomplete.",
    };
  }

  webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);

  try {
    const response = await webpush.sendNotification(subscription, JSON.stringify(payload), {
      TTL: Math.max(5, Math.min(600, Number(ttlSeconds) || 60)),
      urgency: "high",
      ...(timeoutMs > 0 ? { timeout: timeoutMs } : {}),
    });
    return {
      ok: true,
      statusCode: response?.statusCode || 201,
      headers: response?.headers || {},
      error: "",
    };
  } catch (error) {
    return {
      ok: false,
      statusCode: Number(error?.statusCode || error?.status || 0),
      headers: error?.headers || {},
      error: text(error?.body || error?.message || "Web Push notification failed.", 500),
    };
  }
}
