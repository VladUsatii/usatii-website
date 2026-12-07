import "server-only";

import { createHash, createSign, randomUUID } from "node:crypto";
import http2 from "node:http2";
import { neon } from "@/lib/database";
import { mapMobileNotification } from "@/lib/mobile/mappers";
import { measureMobileTiming, timedSqlClient } from "@/lib/mobile/timing";
import { isRuntimeSchemaCurrent, markRuntimeSchemaCurrent } from "@/lib/runtime-schema-version";

import { deliverPendingDevicePushes } from "./push-delivery";

import { mobileAlertPreference } from "./push-preference-catalog";
import { isMobilePushMuted } from "./push-preferences";

const DEVICE_SCHEMA_LOCK_KEY = 7324109;
// Bump whenever this function's DDL changes.
const DEVICE_SCHEMA_VERSION = 2;
const DEVICE_TOKEN_HASH_VERSION = "sha256";
const PUSH_EVENT_ALLOWLIST = [
  "account",
  "admin",
  "auth",
  "communications",
  "inventory",
  "learning",
  "liveChat",
  "leads",
  "appointments",
  "ai",
  "library",
  "measure",
  "workflow",
];

let sqlClient = null;
let schemaReady = false;
let schemaReadyPromise = null;

function getSqlClient() {
  if (sqlClient) return sqlClient;

  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL (or POSTGRES_URL) is required.");
  }

  sqlClient = timedSqlClient(neon(databaseUrl));
  return sqlClient;
}

function normalizeString(value, { max = 512, fallback = "" } = {}) {
  const normalized = String(value || "").trim();
  return (normalized || fallback).slice(0, max);
}

function normalizeEnvironment(value) {
  const normalized = normalizeString(value, { max: 40, fallback: "development" }).toLowerCase();
  return normalized === "production" ? "production" : "development";
}

function deviceTokenHash(deviceToken) {
  return createHash("sha256")
    .update(String(deviceToken || "").trim())
    .digest("hex");
}

function mapDevice(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    deviceToken: row.device_token,
    deviceTokenHash: row.device_token_hash,
    environment: row.environment,
    bundleId: row.bundle_id || "",
    appVersion: row.app_version || "",
    platform: row.platform || "ios",
    enabled: Boolean(row.enabled),
    lastRegisteredAt: row.last_registered_at,
    unregisteredAt: row.unregistered_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function ensureMobileDeviceSchema() {
  if (schemaReady) return;
  if (schemaReadyPromise) {
    await schemaReadyPromise;
    return;
  }

  schemaReadyPromise = (async () => {
    const sql = getSqlClient();
    if (await isRuntimeSchemaCurrent(sql, "mobile-device", DEVICE_SCHEMA_VERSION)) {
      schemaReady = true;
      return;
    }

    await sql.transaction((txn) => [
      txn`SELECT pg_advisory_xact_lock(${DEVICE_SCHEMA_LOCK_KEY})`,
      txn`
        CREATE TABLE IF NOT EXISTS mobile_device_registrations (
          id BIGSERIAL PRIMARY KEY,
          user_id BIGINT NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
          device_token_hash TEXT NOT NULL UNIQUE,
          device_token_hash_version TEXT NOT NULL DEFAULT 'sha256',
          device_token TEXT NOT NULL,
          environment TEXT NOT NULL DEFAULT 'development',
          bundle_id TEXT NULL,
          app_version TEXT NULL,
          platform TEXT NOT NULL DEFAULT 'ios',
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          last_registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          unregistered_at TIMESTAMPTZ NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `,
      txn`ALTER TABLE mobile_device_registrations ADD COLUMN IF NOT EXISTS device_token_hash_version TEXT`,
      txn`ALTER TABLE mobile_device_registrations ADD COLUMN IF NOT EXISTS environment TEXT`,
      txn`ALTER TABLE mobile_device_registrations ADD COLUMN IF NOT EXISTS bundle_id TEXT`,
      txn`ALTER TABLE mobile_device_registrations ADD COLUMN IF NOT EXISTS app_version TEXT`,
      txn`ALTER TABLE mobile_device_registrations ADD COLUMN IF NOT EXISTS platform TEXT`,
      txn`ALTER TABLE mobile_device_registrations ADD COLUMN IF NOT EXISTS enabled BOOLEAN`,
      txn`ALTER TABLE mobile_device_registrations ADD COLUMN IF NOT EXISTS last_registered_at TIMESTAMPTZ`,
      txn`ALTER TABLE mobile_device_registrations ADD COLUMN IF NOT EXISTS unregistered_at TIMESTAMPTZ`,
      txn`ALTER TABLE mobile_device_registrations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ`,
      txn`ALTER TABLE mobile_device_registrations ALTER COLUMN device_token_hash_version SET DEFAULT 'sha256'`,
      txn`ALTER TABLE mobile_device_registrations ALTER COLUMN environment SET DEFAULT 'development'`,
      txn`ALTER TABLE mobile_device_registrations ALTER COLUMN platform SET DEFAULT 'ios'`,
      txn`ALTER TABLE mobile_device_registrations ALTER COLUMN enabled SET DEFAULT TRUE`,
      txn`UPDATE mobile_device_registrations SET device_token_hash_version = 'sha256' WHERE device_token_hash_version IS NULL`,
      txn`UPDATE mobile_device_registrations SET environment = 'development' WHERE environment IS NULL OR trim(environment) = ''`,
      txn`UPDATE mobile_device_registrations SET platform = 'ios' WHERE platform IS NULL OR trim(platform) = ''`,
      txn`UPDATE mobile_device_registrations SET enabled = TRUE WHERE enabled IS NULL`,
      txn`UPDATE mobile_device_registrations SET last_registered_at = COALESCE(last_registered_at, created_at, NOW())`,
      txn`UPDATE mobile_device_registrations SET updated_at = COALESCE(updated_at, created_at, NOW())`,
      txn`
        CREATE INDEX IF NOT EXISTS mobile_device_registrations_user_enabled_idx
        ON mobile_device_registrations (user_id, enabled, updated_at DESC)
      `,
      txn`
        CREATE INDEX IF NOT EXISTS mobile_device_registrations_token_hash_idx
        ON mobile_device_registrations (device_token_hash)
      `,
    ]);

    await markRuntimeSchemaCurrent(sql, "mobile-device", DEVICE_SCHEMA_VERSION);
    schemaReady = true;
  })();

  try {
    await schemaReadyPromise;
  } finally {
    schemaReadyPromise = null;
  }
}

export async function registerMobileDevice({ userId, deviceToken, environment, bundleId = "", appVersion, platform = "ios" } = {}) {
  const normalizedUserId = normalizeString(userId, { max: 40 });
  const normalizedToken = normalizeString(deviceToken, { max: 4096 });
  if (!/^\d+$/.test(normalizedUserId) || normalizedToken.length < 16) {
    const error = new Error("Invalid mobile device registration.");
    error.code = "INVALID_DEVICE";
    throw error;
  }

  await ensureMobileDeviceSchema();

  const sql = getSqlClient();
  const rows = await sql`
    INSERT INTO mobile_device_registrations (
      user_id,
      device_token_hash,
      device_token_hash_version,
      device_token,
      environment,
      bundle_id,
      app_version,
      platform,
      enabled,
      last_registered_at,
      unregistered_at,
      updated_at
    )
    VALUES (
      ${normalizedUserId},
      ${deviceTokenHash(normalizedToken)},
      ${DEVICE_TOKEN_HASH_VERSION},
      ${normalizedToken},
      ${normalizeEnvironment(environment)},
      ${normalizeString(bundleId, { max: 180 }) || null},
      ${normalizeString(appVersion, { max: 80 }) || null},
      ${normalizeString(platform, { max: 40, fallback: "ios" }).toLowerCase()},
      TRUE,
      NOW(),
      NULL,
      NOW()
    )
    ON CONFLICT (device_token_hash)
    DO UPDATE SET
      user_id = EXCLUDED.user_id,
      device_token_hash_version = EXCLUDED.device_token_hash_version,
      device_token = EXCLUDED.device_token,
      environment = EXCLUDED.environment,
      bundle_id = COALESCE(EXCLUDED.bundle_id, mobile_device_registrations.bundle_id),
      app_version = EXCLUDED.app_version,
      platform = EXCLUDED.platform,
      enabled = TRUE,
      last_registered_at = NOW(),
      unregistered_at = NULL,
      updated_at = NOW()
    RETURNING *
  `;

  return mapDevice(rows[0]);
}

export async function unregisterMobileDevice({ userId, deviceToken = null } = {}) {
  const normalizedUserId = normalizeString(userId, { max: 40 });
  if (!/^\d+$/.test(normalizedUserId)) return 0;

  await ensureMobileDeviceSchema();

  const sql = getSqlClient();
  const normalizedToken = normalizeString(deviceToken, { max: 4096 });
  const rows = normalizedToken
    ? await sql`
        UPDATE mobile_device_registrations
        SET enabled = FALSE,
            unregistered_at = NOW(),
            updated_at = NOW()
        WHERE user_id = ${normalizedUserId}
          AND device_token_hash = ${deviceTokenHash(normalizedToken)}
          AND enabled = TRUE
        RETURNING id
      `
    : await sql`
        UPDATE mobile_device_registrations
        SET enabled = FALSE,
            unregistered_at = NOW(),
            updated_at = NOW()
        WHERE user_id = ${normalizedUserId}
          AND enabled = TRUE
        RETURNING id
      `;

  return rows.length;
}

export async function listActiveMobileDevicesForUser({ userId, environment = null, limit = 50 } = {}) {
  const normalizedUserId = normalizeString(userId, { max: 40 });
  if (!/^\d+$/.test(normalizedUserId)) return [];

  await ensureMobileDeviceSchema();

  const sql = getSqlClient();
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  const normalizedEnvironment = environment ? normalizeEnvironment(environment) : null;

  const rows = normalizedEnvironment
    ? await sql`
        SELECT *
        FROM mobile_device_registrations
        WHERE user_id = ${normalizedUserId}
          AND enabled = TRUE
          AND environment = ${normalizedEnvironment}
        ORDER BY updated_at DESC
        LIMIT ${normalizedLimit}
      `
    : await sql`
        SELECT *
        FROM mobile_device_registrations
        WHERE user_id = ${normalizedUserId}
          AND enabled = TRUE
        ORDER BY updated_at DESC
        LIMIT ${normalizedLimit}
      `;

  return rows.map(mapDevice).filter(Boolean);
}

export function getMobilePushConfiguration() {
  const teamId = normalizeString(process.env.APNS_TEAM_ID, { max: 80 });
  const keyId = normalizeString(process.env.APNS_KEY_ID, { max: 80 });
  const privateKey = normalizeString(process.env.APNS_PRIVATE_KEY, { max: 8000 }).replace(/\\n/g, "\n");
  const bundleId = normalizeString(process.env.APNS_BUNDLE_ID, { max: 160 });
  const developmentBundleId = normalizeString(process.env.APNS_DEVELOPMENT_BUNDLE_ID, { max: 180 }) || (bundleId ? `${bundleId}.debug` : "");
  const voipBundleId = normalizeString(process.env.APNS_VOIP_BUNDLE_ID, { max: 180 });
  const voipDevelopmentBundleId = normalizeString(process.env.APNS_VOIP_DEVELOPMENT_BUNDLE_ID, { max: 180 });
  const baseConfigured = Boolean(teamId && keyId && privateKey);
  const resolvedVoipBundleId = voipBundleId || (bundleId ? `${bundleId}.voip` : "");

  return {
    configured: Boolean(baseConfigured && bundleId),
    voipConfigured: Boolean(baseConfigured && resolvedVoipBundleId),
    teamId,
    keyId,
    privateKey,
    bundleId,
    developmentBundleId,
    voipBundleId: resolvedVoipBundleId,
    voipDevelopmentBundleId: voipDevelopmentBundleId || resolvedVoipBundleId,
  };
}

function base64urlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function apnsJwt(configuration) {
  const signingInput = [
    base64urlJson({ alg: "ES256", kid: configuration.keyId }),
    base64urlJson({ iss: configuration.teamId, iat: Math.floor(Date.now() / 1000) }),
  ].join(".");
  const signature = createSign("SHA256")
    .update(signingInput)
    .end()
    .sign({ key: configuration.privateKey, dsaEncoding: "ieee-p1363" })
    .toString("base64url");
  return `${signingInput}.${signature}`;
}

export function mobilePushPayloadForNotification(notification) {
  const mapped = mapMobileNotification(notification);
  const title = normalizeString(mapped.title, { max: 120, fallback: "USATII AI" });
  const permit = mapped.sourceType === "permit_correspondence" ? notification.fieldDiff : null;
  const preview = permit?.action ? [
    `Next: ${permit.action}`, permit.deadline && `Due: ${permit.deadline}`,
  ].filter(Boolean).join("\n") : mapped.body;
  const body = normalizeString(preview, { max: 240, fallback: "New update available." });
  const deepLink = mapped.deepLink || { route: "usatii://tab/notifications", targetTab: "notifications" };
  const isTimeSensitive = ["communications", "liveChat", "leads"].includes(mapped.category);

  return {
    aps: {
      alert: { title, body },
      sound: "default",
      badge: 1,
      "thread-id": mapped.category || "account",
      ...(isTimeSensitive ? { "interruption-level": "time-sensitive", "relevance-score": 1 } : {}),
    },
    notificationId: mapped.id,
    category: mapped.category,
    sourceType: mapped.sourceType,
    deepLink,
  };
}

function fanoutPolicyAllows(notification) {
  const mapped = mapMobileNotification(notification);
  return PUSH_EVENT_ALLOWLIST.includes(mapped.category);
}

export async function sendApnsPush({
  deviceToken = "",
  environment = "development",
  payload = {},
  configuration,
  topic = "",
  pushType = "alert",
  priority = "10",
  collapseId = "",
  timeoutMs = 0,
} = {}) {
  const normalizedToken = normalizeString(deviceToken, { max: 500 });
  if (!normalizedToken) {
    return { ok: false, apnsId: "", statusCode: 0, error: "missing_device_token" };
  }

  const resolvedConfiguration = configuration || getMobilePushConfiguration();
  if (!resolvedConfiguration.configured) {
    return { ok: false, apnsId: "", statusCode: 0, error: "apns_not_configured" };
  }

  const resolvedTopic = normalizeString(topic || resolvedConfiguration.bundleId, { max: 180 });
  if (!resolvedTopic) {
    return { ok: false, apnsId: "", statusCode: 0, error: "missing_apns_topic" };
  }

  const host = environment === "production" ? "api.push.apple.com" : "api.sandbox.push.apple.com";
  const client = http2.connect(`https://${host}`);
  const apnsId = randomUUID();

  return measureMobileTiming("provider", () => new Promise((resolve) => {
    const body = JSON.stringify(payload);
    const normalizedCollapseId = normalizeString(collapseId, { max: 64 });
    const request = client.request({
      ":method": "POST",
      ":path": `/3/device/${normalizedToken}`,
      authorization: `bearer ${apnsJwt(resolvedConfiguration)}`,
      "apns-topic": resolvedTopic,
      "apns-push-type": normalizeString(pushType, { max: 40, fallback: "alert" }),
      "apns-priority": normalizeString(priority, { max: 10, fallback: "10" }),
      "apns-id": apnsId,
      ...(normalizedCollapseId ? { "apns-collapse-id": normalizedCollapseId } : {}),
    });

    client.on("error", (error) => {
      client.destroy();
      resolve({ ok:false, apnsId, statusCode:0, error:error.message });
    });
    if(timeoutMs > 0)request.setTimeout(timeoutMs, () => {
      request.close();
      client.destroy();
      resolve({ ok:false, apnsId, statusCode:0, error:"apns_timeout" });
    });
    let responseBody = "";
    let statusCode = 0;
    request.setEncoding("utf8");
    request.on("response", (headers) => {
      statusCode = Number(headers[":status"] || 0);
    });
    request.on("data", (chunk) => {
      responseBody += chunk;
    });
    request.on("error", (error) => {
      client.close();
      resolve({ ok: false, apnsId, statusCode: 0, error: error.message });
    });
    request.on("end", () => {
      client.close();
      resolve({
        ok: statusCode >= 200 && statusCode < 300,
        apnsId,
        statusCode,
        error: responseBody || null,
      });
    });
    request.end(body);
  }));
}

async function sendApnsNotification({ device, payload, configuration }) {
  const topic = device.bundleId || (device.environment === "production" ? configuration.bundleId : configuration.developmentBundleId);
  return sendApnsPush({
    deviceToken: device.deviceToken,
    environment: device.environment,
    payload,
    configuration,
    topic,
    pushType: "alert",
    priority: "10",
    collapseId: payload.notificationDedupeKey || "",
    timeoutMs: 15000,
  });
}

export function resolveApnsVoipTopic(configuration = {}, environment = "development") {
  return environment === "production"
    ? configuration.voipBundleId
    : (configuration.voipDevelopmentBundleId || configuration.voipBundleId);
}

export async function sendApnsVoipNotification({ deviceToken = "", environment = "development", payload = {}, configuration } = {}) {
  const resolvedConfiguration = configuration || getMobilePushConfiguration();
  const resolvedVoipTopic = resolveApnsVoipTopic(resolvedConfiguration, environment);
  return sendApnsPush({
    deviceToken,
    environment,
    payload,
    configuration: {
      ...resolvedConfiguration,
      configured: Boolean(resolvedConfiguration.voipConfigured),
      bundleId: resolvedVoipTopic,
    },
    topic: resolvedVoipTopic,
    pushType: "voip",
    priority: "10",
  });
}

export async function fanoutMobileNotificationToUser({ userId, notification, completedDeviceIds = [], onDeviceCompleted = null } = {}) {
  if (!fanoutPolicyAllows(notification)) {
    return { skipped: true, reason: "event_not_allowed", attempted: 0, sent: 0, failed: 0 };
  }

  const devices = await listActiveMobileDevicesForUser({ userId });
  if (devices.length === 0) {
    return { skipped: true, reason: "no_active_devices", attempted: 0, sent: 0, failed: 0 };
  }

  const payload = mobilePushPayloadForNotification(notification);
  if (await isMobilePushMuted({ kind: "staff", id: userId }, mobileAlertPreference(payload))) {
    return { skipped: true, reason: "preference_disabled", attempted: 0, sent: 0, failed: 0 };
  }
  const configuration = getMobilePushConfiguration();
  if (!configuration.configured) {
    return { skipped: true, reason: "apns_not_configured", attempted: 0, sent: 0, failed: 0 };
  }

  if (notification?.dedupeKey) {
    payload.notificationDedupeKey = createHash("sha256").update(notification.dedupeKey).digest("hex");
  }
  return deliverPendingDevicePushes({
    devices, completedDeviceIds, onDeviceCompleted,
    send: (device) => sendApnsNotification({ device, payload, configuration }),
  });
}
