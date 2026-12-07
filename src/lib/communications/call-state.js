const RECORDING_STATUS_SET = new Set(["pending", "processing", "ready", "failed"]);

export function normalizeRecordingStatus(value, fallback = "") {
  const normalized = String(value || "").trim().toLowerCase();
  if (RECORDING_STATUS_SET.has(normalized)) {
    return normalized;
  }
  return fallback;
}

export function isLiveCallStatus(status) {
  const normalized = String(status || "").trim().toLowerCase();
  return normalized === "ringing" || normalized === "answered";
}

export function inferRecordingStatus({
  recordingStatus = "",
  recordingUrl = "",
  status = "",
  endedAt = "",
  durationSeconds = 0,
} = {}) {
  const explicit = normalizeRecordingStatus(recordingStatus, "");
  if (explicit === "ready" || explicit === "failed") {
    return explicit;
  }
  if (recordingUrl) {
    return "ready";
  }
  if (explicit === "pending" || explicit === "processing") {
    return explicit;
  }

  const normalizedStatus = String(status || "").trim().toLowerCase();
  const hasEnded = Boolean(endedAt) || ["ended", "failed", "missed"].includes(normalizedStatus);

  if (hasEnded && normalizedStatus === "ended" && Number(durationSeconds || 0) > 0) {
    return "processing";
  }

  return "";
}

export function hasAnsweredCallEnded(call = null) {
  const normalizedStatus = String(call?.status || "").trim().toLowerCase();
  if (normalizedStatus === "answered" && call?.endedAt) {
    return true;
  }
  return normalizedStatus === "ended" && Number(call?.durationSeconds || 0) > 0;
}
