import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { isKnownMobileErrorCode } from "@/lib/mobile/error-codes";
import { measureMobileTimingSync } from "@/lib/mobile/timing";

function isGetRequest(request) {
  return String(request?.method || "GET").toUpperCase() === "GET";
}

function mobileHeaders(request, extra = {}) {
  const headers = new Headers(extra);
  headers.set("x-request-id", getRequestId(request));
  return headers;
}

function mobileWeakEtag(data) {
  const payload = JSON.stringify(data ?? null);
  const digest = createHash("sha256").update(payload).digest("base64url");
  return `W/"mobile-${digest}"`;
}

function requestMatchesEtag(request, etag) {
  const header = String(request?.headers?.get?.("if-none-match") || "").trim();
  if (!header) return false;
  return header
    .split(",")
    .map((value) => value.trim())
    .some((value) => value === "*" || value === etag);
}

export function getRequestId(request) {
  return String(request?.headers?.get?.("x-request-id") || "").trim() || randomUUID();
}

export function mobileData(request, data, { status = 200 } = {}) {
  const requestId = getRequestId(request);
  const headers = mobileHeaders(request);

  if (isGetRequest(request) && status === 200) {
    const etag = mobileWeakEtag(data);
    headers.set("ETag", etag);
    headers.set("Cache-Control", "private, no-cache");
    if (requestMatchesEtag(request, etag)) {
      return new NextResponse(null, { status: 304, headers });
    }
  }

  return measureMobileTimingSync("serialization", () => (
    NextResponse.json(
      {
        data,
        meta: {
          requestId,
        },
      },
      { status, headers },
    )
  ));
}

export function mobileEmpty(request, { status = 200 } = {}) {
  return mobileData(request, {}, { status });
}

export function mobileError(request, code, message, { status = 400, details = {} } = {}) {
  const normalizedCode = String(code || "VALIDATION_FAILED").trim() || "VALIDATION_FAILED";
  const requestId = getRequestId(request);
  return measureMobileTimingSync("serialization", () => (
    NextResponse.json(
      {
        error: {
          code: normalizedCode,
          message,
          requestId,
          details: {
            ...details,
            knownCode: isKnownMobileErrorCode(normalizedCode),
          },
        },
      },
      { status, headers: mobileHeaders(request) },
    )
  ));
}
