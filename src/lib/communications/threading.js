export function toDate(value) {
  const parsed = value ? new Date(value) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

export function computeUnresponded({ lastInboundAt, lastOutboundAt, status = "open" } = {}) {
  if (String(status || "").toLowerCase() !== "open") return false;

  const inbound = toDate(lastInboundAt);
  const outbound = toDate(lastOutboundAt);

  if (!inbound) return false;
  if (!outbound) return true;
  return inbound.getTime() > outbound.getTime();
}

export function buildThreadPreview({ type, direction, body, contactName, durationSeconds }) {
  const normalizedType = String(type || "").toLowerCase();
  const normalizedDirection = String(direction || "").toLowerCase();
  const safeBody = String(body || "").trim();

  if (normalizedType === "call") {
    if (normalizedDirection === "inbound") {
      return "↙ Called you";
    }
    if (normalizedDirection === "outbound") {
      return "↗ You called";
    }
    return "Call logged";
  }

  if (normalizedType === "missed_call") {
    return "Missed call";
  }

  if (normalizedType === "message") {
    if (normalizedDirection === "outbound") {
      return safeBody ? `↗ You: ${safeBody}` : "↗ You sent a message";
    }
    if (normalizedDirection === "inbound") {
      return safeBody || `↙ ${contactName || "Contact"} sent a message`;
    }
    return safeBody || "Message logged";
  }

  if (normalizedType === "note") {
    return "Internal note added";
  }

  if (durationSeconds) {
    return `Call · ${Math.max(0, Number(durationSeconds) || 0)}s`;
  }

  return safeBody || "Activity updated";
}
