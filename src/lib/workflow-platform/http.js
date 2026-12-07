import { NextResponse } from "next/server";

const DEFAULT_MESSAGES = {
  AUTHENTICATION_REQUIRED: "Authentication is required.",
  ACCESS_DENIED: "You do not have permission to perform this action.",
  NOT_FOUND: "The requested resource was not found.",
  VALIDATION_FAILED: "The request contains invalid values.",
  REQUIRED_FIELD_MISSING: "A required field is missing.",
  REVISION_REQUIRED: "The current revision is required.",
  REVISION_CONFLICT: "The resource changed after it was opened.",
  IDEMPOTENCY_CONFLICT: "The idempotency key conflicts with an earlier request.",
  JOB_PENDING: "The original operation is still processing.",
  INTERNAL_ERROR: "Work Flow could not complete the request.",
  WORK_FLOW_SCHEMA_OUTDATED: "Work Flow is being upgraded. Apply the required database migration before serving requests.",
};

export function workFlowSuccess(data, { status = 200, correlationId = crypto.randomUUID(), revision = null, schemaVersion = null, warnings = [], pageInfo = null } = {}) {
  const meta = { requestId: crypto.randomUUID(), correlationId, warnings };
  if (revision !== null) meta.revision = String(revision);
  if (schemaVersion !== null) meta.schemaVersion = String(schemaVersion);
  if (pageInfo) meta.pageInfo = pageInfo;
  return NextResponse.json({ data, meta }, { status, headers: { "Cache-Control": "private, no-store", "X-Correlation-Id": correlationId } });
}

export function workFlowError(error, correlationId = crypto.randomUUID()) {
  const code = String(error?.code || "INTERNAL_ERROR");
  const status = Number(error?.status) || ({ AUTHENTICATION_REQUIRED: 401, ACCESS_DENIED: 403, NOT_FOUND: 404, VALIDATION_FAILED: 400, REQUIRED_FIELD_MISSING: 400, REVISION_REQUIRED: 428, REVISION_CONFLICT: 409, IDEMPOTENCY_CONFLICT: 409, JOB_PENDING: 409 }[code] || 500);
  if (status >= 500) {
    console.error("Work Flow request failed", {
      correlationId,
      code,
      status,
      message: String(error?.message || "Unknown server error"),
      stack: typeof error?.stack === "string" ? error.stack : undefined,
    });
  }
  const expose = status < 500 || code === "WORK_FLOW_SCHEMA_OUTDATED";
  const payload = {
    code,
    message: expose ? String(error?.message || DEFAULT_MESSAGES[code] || DEFAULT_MESSAGES.INTERNAL_ERROR) : DEFAULT_MESSAGES.INTERNAL_ERROR,
    requestId: crypto.randomUUID(),
    correlationId,
    retryable: Boolean(error?.retryable),
  };
  if (expose && Array.isArray(error?.fieldErrors)) payload.fieldErrors = error.fieldErrors;
  if (expose && error?.details && typeof error.details === "object") payload.details = error.details;
  return NextResponse.json({ error: payload }, { status, headers: { "Cache-Control": "private, no-store", "X-Correlation-Id": correlationId } });
}

export function parseIfMatch(request, { required = false } = {}) {
  const value = String(request?.headers?.get?.("x-work-flow-revision") || request?.headers?.get?.("if-match") || "").trim().replace(/^W\//, "").replace(/^"|"$/g, "");
  if (!value) {
    if (required) throw Object.assign(new Error(DEFAULT_MESSAGES.REVISION_REQUIRED), { code: "REVISION_REQUIRED", status: 428 });
    return null;
  }
  if (!/^\d+$/.test(value)) throw Object.assign(new Error("If-Match must contain a numeric revision."), { code: "VALIDATION_FAILED", status: 400 });
  return value;
}

export function requireIdempotencyKey(request) {
  const value = String(request?.headers?.get?.("idempotency-key") || "").trim();
  if (!value || value.length > 200) throw Object.assign(new Error("A valid Idempotency-Key header is required."), { code: "VALIDATION_FAILED", status: 400, fieldErrors: [{ field: "Idempotency-Key", code: "REQUIRED", message: "A valid Idempotency-Key header is required." }] });
  return value;
}
