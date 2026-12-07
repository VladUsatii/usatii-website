import { playgroundContext } from "@/lib/playground/context";
import "server-only";
import {
  normalizeQboEnvironment,
  QBO_SCOPES,
  qboAuthBaseUrl,
  qboRevokeUrl,
  qboTokenUrl,
} from "@/lib/qbo/constants";
import { createQboRequestError } from "@/lib/qbo/errors";

export function getQboOAuthConfig() {
  if (playgroundContext()?.mode === "playground") return { environment: "sandbox", clientId: "playground", clientSecret: "playground", redirectUri: "/api/qbo/connect/callback", webhookVerifierToken: "playground", configured: true, webhookConfigured: true };
  const environment = normalizeQboEnvironment(process.env.QBO_ENVIRONMENT);
  const clientId = String(process.env.QBO_CLIENT_ID || "").trim();
  const clientSecret = String(process.env.QBO_CLIENT_SECRET || "").trim();
  const redirectUri = String(process.env.QBO_REDIRECT_URI || "").trim();
  const webhookVerifierToken = String(process.env.QBO_WEBHOOK_VERIFIER_TOKEN || "").trim();

  return {
    environment,
    clientId,
    clientSecret,
    redirectUri,
    webhookVerifierToken,
    configured: Boolean(clientId && clientSecret && redirectUri),
    webhookConfigured: Boolean(webhookVerifierToken),
  };
}

export function qboConfigWarnings(config = getQboOAuthConfig(), { encryptionConfigured = false } = {}) {
  const warnings = [];
  if (!config.clientId) warnings.push("QBO_CLIENT_ID is not configured.");
  if (!config.clientSecret) warnings.push("QBO_CLIENT_SECRET is not configured.");
  if (!config.redirectUri) warnings.push("QBO_REDIRECT_URI is not configured.");
  if (!encryptionConfigured) warnings.push("QBO_TOKEN_ENCRYPTION_KEY or AUTH_SECRET is required for encrypted token storage.");
  if (!config.webhookVerifierToken) warnings.push("QBO_WEBHOOK_VERIFIER_TOKEN is not configured, so webhook signatures cannot be accepted.");
  if (!String(process.env.CRON_SECRET || "").trim()) {
    warnings.push("CRON_SECRET is not configured, so the scheduled QuickBooks refresh cannot authenticate.");
  }
  return warnings;
}

export function buildQboAuthorizationUrl({ state, environment = "sandbox" } = {}) {
  if (playgroundContext()?.mode === "playground") return `/api/qbo/connect/callback?${new URLSearchParams({state,code:"playground",realmId:"playground"})}`;
  const config = getQboOAuthConfig();
  if (!config.clientId || !config.redirectUri) {
    throw new Error("QuickBooks OAuth is not configured.");
  }
  const url = new URL(qboAuthBaseUrl());
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("scope", QBO_SCOPES.join(" "));
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  url.searchParams.set("environment", normalizeQboEnvironment(environment));
  return url.toString();
}

function basicAuthHeader({ clientId, clientSecret }) {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
}

async function tokenRequest(params) {
  const config = getQboOAuthConfig();
  if (!config.configured) {
    throw new Error("QuickBooks OAuth is not configured.");
  }
  const response = await fetch(qboTokenUrl(), {
    method: "POST",
    headers: {
      Authorization: basicAuthHeader(config),
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw createQboRequestError({
      message: payload?.error_description || payload?.error || "QuickBooks token request failed.",
      response,
      payload,
      endpoint: qboTokenUrl(),
      operation: String(params?.grant_type || "token_request"),
      code: "QBO_TOKEN_REQUEST_FAILED",
    });
  }
  return payload;
}

export function tokenExpiryFromNow(seconds) {
  return new Date(Date.now() + Math.max(0, Number(seconds) || 0) * 1000).toISOString();
}

export async function exchangeQboAuthorizationCode({ code }) {
  const config = getQboOAuthConfig();
  return tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
  });
}

export async function refreshQboTokens({ refreshToken }) {
  return tokenRequest({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    x_refresh_token_hard_expires_in: "true",
  });
}

export async function revokeQboToken({ token }) {
  const config = getQboOAuthConfig();
  if (!config.configured) {
    throw new Error("QuickBooks OAuth is not configured.");
  }
  const response = await fetch(qboRevokeUrl(), {
    method: "POST",
    headers: {
      Authorization: basicAuthHeader(config),
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw createQboRequestError({
      message: payload?.error_description || payload?.error || "QuickBooks token revoke failed.",
      response,
      payload,
      endpoint: qboRevokeUrl(),
      operation: "token_revoke",
      code: "QBO_TOKEN_REVOKE_FAILED",
    });
  }
}
