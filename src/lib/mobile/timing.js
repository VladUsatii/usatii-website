import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

const timingStore = new AsyncLocalStorage();
const TIMING_BUCKETS = ["auth", "db", "provider", "serialization", "handler"];

function nowMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function roundedMs(value) {
  return Math.max(0, Math.round(Number(value || 0) * 10) / 10);
}

function isDebugTimingRequest(request) {
  const header = String(request?.headers?.get?.("x-mobile-debug-timing") || "").trim().toLowerCase();
  return (header === "1" || header === "true") && process.env.MOBILE_DEBUG_TIMING_HEADERS === "1";
}

export function shouldUseMobileTiming(request) {
  const pathname = String(request?.nextUrl?.pathname || new URL(request?.url || "http://localhost/").pathname || "");
  if (!pathname.startsWith("/api/mobile/v1/")) return false;
  return process.env.NODE_ENV !== "production" || isDebugTimingRequest(request);
}

export async function runWithMobileTiming(request, callback) {
  if (!shouldUseMobileTiming(request)) {
    return callback();
  }

  const context = {
    startedAt: nowMs(),
    buckets: Object.fromEntries(TIMING_BUCKETS.map((bucket) => [bucket, 0])),
  };
  return timingStore.run(context, callback);
}

export function recordMobileTiming(bucket, durationMs) {
  const context = timingStore.getStore();
  if (!context || !Object.prototype.hasOwnProperty.call(context.buckets, bucket)) return;
  context.buckets[bucket] += Math.max(0, Number(durationMs || 0));
}

export async function measureMobileTiming(bucket, callback) {
  const startedAt = nowMs();
  try {
    return await callback();
  } finally {
    recordMobileTiming(bucket, nowMs() - startedAt);
  }
}

export function measureMobileTimingSync(bucket, callback) {
  const startedAt = nowMs();
  try {
    return callback();
  } finally {
    recordMobileTiming(bucket, nowMs() - startedAt);
  }
}

export function timedSqlClient(sqlClient) {
  if (typeof sqlClient !== "function") return sqlClient;

  return new Proxy(sqlClient, {
    apply(target, thisArg, args) {
      return measureMobileTiming("db", () => Reflect.apply(target, thisArg, args));
    },
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export function getMobileTimingSnapshot() {
  const context = timingStore.getStore();
  if (!context) return null;

  const totalMs = roundedMs(nowMs() - context.startedAt);
  return {
    totalMs,
    ...Object.fromEntries(
      TIMING_BUCKETS.map((bucket) => [`${bucket}Ms`, roundedMs(context.buckets[bucket])]),
    ),
  };
}

export function appendMobileTimingHeaders(response) {
  const snapshot = getMobileTimingSnapshot();
  if (!snapshot || !response?.headers?.set) return response;

  response.headers.set(
    "Server-Timing",
    [
      `mobile_total;dur=${snapshot.totalMs}`,
      `mobile_auth;dur=${snapshot.authMs}`,
      `mobile_db;dur=${snapshot.dbMs}`,
      `mobile_provider;dur=${snapshot.providerMs}`,
      `mobile_serialization;dur=${snapshot.serializationMs}`,
      `mobile_handler;dur=${snapshot.handlerMs}`,
    ].join(", "),
  );
  response.headers.set(
    "x-mobile-timing",
    `total=${snapshot.totalMs}; auth=${snapshot.authMs}; db=${snapshot.dbMs}; provider=${snapshot.providerMs}; serialization=${snapshot.serializationMs}; handler=${snapshot.handlerMs}`,
  );
  return response;
}
