import "server-only";
import { cookies } from "next/headers";
import { safeRecordDashboardEvent } from "@/lib/analytics-store";
import {
  appendMobileTimingHeaders,
  getMobileTimingSnapshot,
  measureMobileTiming,
  runWithMobileTiming,
} from "@/lib/mobile/timing";

function cookieValue(cookieStore, key) {
  try {
    return String(cookieStore.get(key)?.value || "").trim() || null;
  } catch {
    return null;
  }
}

function inferSource(request, cookieStore) {
  const cookieSource = cookieValue(cookieStore, "rb_source");
  if (cookieSource) return cookieSource;

  const referer = String(request.headers.get("referer") || "").trim();
  if (!referer) return "direct";
  try {
    return new URL(referer).hostname || "direct";
  } catch {
    return "direct";
  }
}

function requestIdFromHeaders(request) {
  return String(request?.headers?.get?.("x-request-id") || request?.headers?.get?.("X-Request-ID") || "").trim() || null;
}

function rate(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.min(1, parsed));
}

function defaultRate(name, fallback) {
  if (process.env.NODE_ENV === "test" && process.env[name] == null) return 1;
  return rate(process.env[name], fallback);
}

export function shouldRecordApiMetric({
  routeName = "",
  method = "GET",
  statusCode = 200,
  durationMs = 0,
  randomValue = Math.random(),
} = {}) {
  const status = Number(statusCode || 0);
  const duration = Number(durationMs || 0);
  const slowThresholdMs = Math.max(250, Number(process.env.API_METRICS_SLOW_MS || 2_000) || 2_000);

  if (status >= 500 || duration >= slowThresholdMs) return true;

  let sampleRate;
  if (status >= 400) {
    sampleRate = defaultRate("API_METRICS_CLIENT_ERROR_SAMPLE_RATE", 0.1);
  } else if (/telemetry_events_(post|get)$/i.test(String(routeName || ""))) {
    sampleRate = 0;
  } else if (["GET", "HEAD", "OPTIONS"].includes(String(method || "GET").toUpperCase())) {
    sampleRate = defaultRate("API_METRICS_GET_SAMPLE_RATE", 0.01);
  } else {
    sampleRate = defaultRate("API_METRICS_MUTATION_SAMPLE_RATE", 0.05);
  }
  return Number(randomValue) < sampleRate;
}

export function withApiMetrics(routeName, handler) {
  return async function wrappedHandler(request, context) {
    return runWithMobileTiming(request, async () => {
      const startedAt = Date.now();
      let statusCode = 500;
      let timing = null;

      try {
        const response = await measureMobileTiming("handler", () => handler(request, context));
        statusCode = Number(response?.status || 200);
        timing = getMobileTimingSnapshot();
        return appendMobileTimingHeaders(response);
      } catch (error) {
        statusCode = 500;
        timing = getMobileTimingSnapshot();
        throw error;
      } finally {
        const durationMs = Date.now() - startedAt;
        if (shouldRecordApiMetric({
          routeName,
          method: request.method,
          statusCode,
          durationMs,
        })) {
          let cookieStore = null;
          try {
            cookieStore = await cookies();
          } catch {
            cookieStore = { get: () => null };
          }
          const visitorId = cookieValue(cookieStore, "rb_vid");
          const sessionId = cookieValue(cookieStore, "rb_sid");
          const source = inferSource(request, cookieStore);

          await safeRecordDashboardEvent({
            eventType: "api_request",
            eventName: routeName,
            visitorId,
            sessionId,
            path: request.nextUrl?.pathname || null,
            source,
            statusCode,
            durationMs,
            metadata: {
              method: request.method,
              requestId: requestIdFromHeaders(request),
              mobileTiming: timing,
              sampled: true,
            },
          });
        }
      }
    });
  };
}
