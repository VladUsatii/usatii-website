const STATUS_SCORE_PENALTY = {
  pending: 0,
  confirmed: -20,
  cancelled: -25,
  declined: -30,
};

function getNearTermBonus(scheduledStartAtUtc, now) {
  const date = new Date(scheduledStartAtUtc);
  if (Number.isNaN(date.getTime())) return 0;
  const nowDate = now instanceof Date ? now : new Date(now);
  const deltaDays = Math.floor((date.getTime() - nowDate.getTime()) / 86400000);
  if (deltaDays < 0) return 0;
  if (deltaDays <= 2) return 12;
  if (deltaDays <= 7) return 7;
  if (deltaDays <= 14) return 3;
  return 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function toPriorityTier(priorityScore) {
  if (priorityScore >= 75) return "high";
  if (priorityScore >= 50) return "medium";
  return "low";
}

function inferSchedulingRisk({ sameSlotLoad }) {
  if (sameSlotLoad >= 3) return "high";
  if (sameSlotLoad === 2) return "medium";
  return "low";
}

function inferRecommendation({ status, priorityTier, schedulingRisk }) {
  if (status === "confirmed") {
    return "Appointment confirmed. Confirm who will attend and prepare the project agenda.";
  }
  if (status === "cancelled") {
    return "Appointment cancelled. Offer alternate slots and capture cancellation reason.";
  }
  if (status === "declined") {
    return "Appointment declined. Record reason and move to nurture sequence if appropriate.";
  }

  if (priorityTier === "high" || schedulingRisk === "high") {
    return "Call customer within 15 minutes and verify project scope, access, and expectations.";
  }
  if (priorityTier === "medium" || schedulingRisk === "medium") {
    return "Follow up today with confirmation details and preliminary scope questions.";
  }
  return "Standard follow-up within one business day.";
}

function maskName(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return `${raw.slice(0, 1)}${"*".repeat(Math.max(2, raw.length - 1))}`;
}

function maskEmail(value) {
  const raw = String(value || "").trim();
  const atIndex = raw.indexOf("@");
  if (atIndex <= 0) return "hidden@example.com";
  const local = raw.slice(0, atIndex);
  const domain = raw.slice(atIndex + 1);
  const domainParts = domain.split(".");
  const tld = domainParts.slice(1).join(".");
  const maskedDomain = `${domainParts[0]?.slice(0, 1) || "x"}***${tld ? `.${tld}` : ""}`;
  return `${local.slice(0, 1)}***@${maskedDomain}`;
}

function maskPhone(value) {
  const digits = String(value || "").replace(/\D+/g, "");
  if (!digits) return "***-***-****";
  const last4 = digits.slice(-4).padStart(4, "*");
  return `***-***-${last4}`;
}

function maskPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
  return {
    ...payload,
    locationInput: payload.locationInput ? "[redacted]" : "",
    address1: payload.address1 ? "[redacted]" : "",
    address2: payload.address2 ? "[redacted]" : "",
  };
}

export function deriveAppointmentInsights({ appointment, sameSlotLoad = 0, now = new Date() } = {}) {
  const nearTermBonus = getNearTermBonus(appointment?.scheduledStartAtUtc, now);
  const slotLoadBonus = sameSlotLoad >= 3 ? 8 : sameSlotLoad === 2 ? 4 : 0;
  const statusPenalty = STATUS_SCORE_PENALTY[String(appointment?.status || "").trim().toLowerCase()] ?? -10;

  const priorityScore = clamp(55 + nearTermBonus + slotLoadBonus + statusPenalty, 0, 100);
  const priorityTier = toPriorityTier(priorityScore);
  const schedulingRisk = inferSchedulingRisk({ sameSlotLoad });
  const nextActionRecommendation = inferRecommendation({
    status: String(appointment?.status || "").trim().toLowerCase(),
    priorityTier,
    schedulingRisk,
  });

  const rationale = [
    `Project request: ${appointment?.serviceCategory || "Unknown"} / ${appointment?.helpTopic || "Unknown"}.`,
    `Same-slot load: ${sameSlotLoad} pending or confirmed appointment(s).`,
    `Priority score ${priorityScore} (${priorityTier}) with ${schedulingRisk} scheduling risk.`,
  ];

  return {
    priorityScore,
    priorityTier,
    schedulingRisk,
    nextActionRecommendation,
    rationale,
  };
}

export function maskAppointmentForEmployee(appointment) {
  return {
    ...appointment,
    firstName: maskName(appointment?.firstName),
    lastName: maskName(appointment?.lastName),
    mobilePhone: maskPhone(appointment?.mobilePhone),
    email: maskEmail(appointment?.email),
    locationInput: appointment?.locationInput ? "[redacted]" : "",
    address1: appointment?.address1 ? "[redacted]" : "",
    address2: appointment?.address2 ? "[redacted]" : "",
    submissionPayloadJson: maskPayload(appointment?.submissionPayloadJson),
  };
}

export function enrichAppointmentForViewer({
  appointment,
  viewerRole = "employee",
  sameSlotLoad = 0,
  now = new Date(),
} = {}) {
  const insights = deriveAppointmentInsights({ appointment, sameSlotLoad, now });
  const normalizedRole = String(viewerRole || "").trim().toLowerCase();
  const canReadSensitive = normalizedRole === "admin" || normalizedRole === "employee";
  const base = canReadSensitive ? appointment : maskAppointmentForEmployee(appointment);

  return {
    ...base,
    insights,
  };
}
