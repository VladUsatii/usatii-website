const OFFICE_ADDRESS = process.env.USATII_OFFICE_ADDRESS || "";
const cities = key => new Set(String(process.env[key] || '').split(',').map(name => name.trim().toLowerCase()).filter(Boolean));
const CORE_LOCAL_CITIES = cities('USATII_LOCAL_CITIES');
const NEARBY_CITIES = cities('USATII_NEARBY_CITIES');
const EXTENDED_SERVICE_AREA_CITIES = cities('USATII_SERVICE_CITIES');

const TRAVEL_BUCKET_BASE_MINUTES = {
  local: 15,
  nearby: 30,
  extended: 45,
  outside_area: 60,
};

const TRAVEL_BUCKET_CONFIDENCE = {
  local: "high",
  nearby: "high",
  extended: "medium",
  outside_area: "low",
};

const SERVICE_SCORE_WEIGHTS = {
  Remodeling: 14,
  Roofing: 12,
  Windows: 8,
  Flooring: 7,
};

const HELP_SCORE_WEIGHTS = {
  "Room Additions": 15,
  "Home Renovation": 13,
  "Home Remodeling": 11,
  "Kitchen Remodeling": 10,
  "Basement Remodeling": 8,
  "Garage Remodeling": 7,
};

const TRAVEL_SCORE_WEIGHTS = {
  local: 12,
  nearby: 8,
  extended: 4,
  outside_area: 0,
};

const STATUS_SCORE_PENALTY = {
  pending: 0,
  confirmed: -20,
  cancelled: -25,
  declined: -30,
};

function normalizeCity(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/g, "")
    .replace(/\s+/g, " ");
}

function getPacificHour(scheduledStartAtUtc) {
  const date = new Date(scheduledStartAtUtc);
  if (Number.isNaN(date.getTime())) return null;
  const hourText = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "2-digit",
    hour12: false,
  }).format(date);
  const hour = Number(hourText);
  return Number.isFinite(hour) ? hour : null;
}

function getTimeOfDayAdjustment(hour) {
  if (!Number.isFinite(hour)) return 0;
  if (hour >= 8 && hour <= 10) return 10;
  if (hour >= 11 && hour <= 14) return 5;
  if (hour >= 15 && hour <= 17) return 8;
  return 0;
}

function getNearTermBonus(scheduledStartAtUtc, now) {
  const date = new Date(scheduledStartAtUtc);
  if (Number.isNaN(date.getTime())) return 0;
  const nowDate = now instanceof Date ? now : new Date(now);
  const deltaDays = Math.floor((date.getTime() - nowDate.getTime()) / 86400000);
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

function inferTravelBucket(city) {
  const normalizedCity = normalizeCity(city);
  if (CORE_LOCAL_CITIES.has(normalizedCity)) return "local";
  if (NEARBY_CITIES.has(normalizedCity)) return "nearby";
  if (EXTENDED_SERVICE_AREA_CITIES.has(normalizedCity)) return "extended";
  return "outside_area";
}

function normalizeState(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .slice(0, 2);
}

function getBaseMinutesForAppointment({ travelBucket, state }) {
  const base = TRAVEL_BUCKET_BASE_MINUTES[travelBucket] || 60;
  if (travelBucket !== "outside_area") return base;

  const normalizedState = normalizeState(state);
  if (!normalizedState) return base;

  if (normalizedState !== "CA") {
    return 240;
  }

  return 90;
}

function inferSchedulingRisk({ travelBucket, sameSlotLoad }) {
  let riskPoints = 0;

  if (travelBucket === "outside_area") riskPoints += 2;
  else if (travelBucket === "extended") riskPoints += 1;

  if (sameSlotLoad >= 3) riskPoints += 2;
  else if (sameSlotLoad === 2) riskPoints += 1;

  if (riskPoints >= 3) return "high";
  if (riskPoints >= 2) return "medium";
  return "low";
}

function inferRecommendation({ status, priorityTier, schedulingRisk }) {
  if (status === "confirmed") {
    return "Appointment confirmed. Assign crew and complete pre-visit checklist.";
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
  const travelBucket = inferTravelBucket(appointment?.city);
  const baseMinutes = getBaseMinutesForAppointment({
    travelBucket,
    state: appointment?.state,
  });
  const pacificHour = getPacificHour(appointment?.scheduledStartAtUtc);
  const timeAdjustment = getTimeOfDayAdjustment(pacificHour);
  const minutesFromOfficeEstimate = baseMinutes + timeAdjustment;
  const confidence = TRAVEL_BUCKET_CONFIDENCE[travelBucket] || "low";

  const serviceWeight = SERVICE_SCORE_WEIGHTS[String(appointment?.serviceCategory || "").trim()] || 5;
  const helpWeight = HELP_SCORE_WEIGHTS[String(appointment?.helpTopic || "").trim()] || 4;
  const travelWeight = TRAVEL_SCORE_WEIGHTS[travelBucket] || 0;
  const nearTermBonus = getNearTermBonus(appointment?.scheduledStartAtUtc, now);
  const slotLoadBonus = sameSlotLoad >= 3 ? 8 : sameSlotLoad === 2 ? 4 : 0;
  const statusPenalty = STATUS_SCORE_PENALTY[String(appointment?.status || "").trim().toLowerCase()] ?? -10;

  const priorityScore = clamp(35 + serviceWeight + helpWeight + travelWeight + nearTermBonus + slotLoadBonus + statusPenalty, 0, 100);
  const priorityTier = toPriorityTier(priorityScore);
  const schedulingRisk = inferSchedulingRisk({ travelBucket, sameSlotLoad });
  const nextActionRecommendation = inferRecommendation({
    status: String(appointment?.status || "").trim().toLowerCase(),
    priorityTier,
    schedulingRisk,
  });

  const rationale = [
    `Travel bucket: ${travelBucket.replace("_", " ")} (${minutesFromOfficeEstimate} min estimate from office).`,
    `Location context: ${appointment?.city || "Unknown city"}, ${appointment?.state || "Unknown state"}.`,
    `Service signal: ${appointment?.serviceCategory || "Unknown"} / ${appointment?.helpTopic || "Unknown"}.`,
    `Same-slot load: ${sameSlotLoad} pending or confirmed appointment(s).`,
    `Priority score ${priorityScore} (${priorityTier}) with ${schedulingRisk} scheduling risk.`,
  ];

  return {
    officeAnchor: OFFICE_ADDRESS,
    minutesFromOfficeEstimate: OFFICE_ADDRESS ? minutesFromOfficeEstimate : null,
    travelBucket,
    confidence,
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
