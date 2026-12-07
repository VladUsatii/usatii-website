export const CONTACT_STATUS_VALUES = ["new", "active", "dormant", "blocked", "archived"];
export const CONTACT_PRIORITY_VALUES = ["low", "normal", "high", "urgent"];
export const CONTACT_TAG_SUGGESTIONS = [
  "Hot lead",
  "VIP",
  "Vendor",
  "Problem client",
  "Insurance",
  "Repeat customer",
];
export const CUSTOM_FIELD_TYPE_VALUES = ["text", "textarea", "select", "number", "date", "email", "phone"];

const CONTACT_STATUS_SET = new Set(CONTACT_STATUS_VALUES);
const CONTACT_PRIORITY_SET = new Set(CONTACT_PRIORITY_VALUES);
const CUSTOM_FIELD_TYPE_SET = new Set(CUSTOM_FIELD_TYPE_VALUES);
const TAG_CANONICAL_MAP = new Map(CONTACT_TAG_SUGGESTIONS.map((tag) => [tag.toLowerCase(), tag]));
const NEGATIVE_SIGNAL_PATTERNS = [
  "angry",
  "upset",
  "refund",
  "lawsuit",
  "complaint",
  "frustrat",
  "cancel",
  "issue",
  "problem",
  "escalat",
];

function normalizeToken(value, maxLength = 180) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, maxLength);
}

function normalizeCaseInsensitiveSet(values = [], maxItems = 16) {
  const items = [];
  const seen = new Set();

  for (const raw of Array.isArray(values) ? values : []) {
    const normalized = normalizeToken(raw, 40);
    if (!normalized) continue;

    const canonical = TAG_CANONICAL_MAP.get(normalized.toLowerCase()) || normalized;
    const dedupeKey = canonical.toLowerCase();
    if (seen.has(dedupeKey)) continue;

    seen.add(dedupeKey);
    items.push(canonical);
    if (items.length >= maxItems) break;
  }

  return items;
}

export function normalizeContactStatus(value, fallback = "new") {
  const normalized = normalizeToken(value, 24).toLowerCase();
  return CONTACT_STATUS_SET.has(normalized) ? normalized : fallback;
}

export function normalizeContactPriority(value, fallback = "normal") {
  const normalized = normalizeToken(value, 24).toLowerCase();
  return CONTACT_PRIORITY_SET.has(normalized) ? normalized : fallback;
}

export function normalizeCustomFieldType(value, fallback = "text") {
  const normalized = normalizeToken(value, 24).toLowerCase();
  return CUSTOM_FIELD_TYPE_SET.has(normalized) ? normalized : fallback;
}

export function normalizeContactTags(value) {
  if (Array.isArray(value)) {
    return normalizeCaseInsensitiveSet(value);
  }

  const raw = String(value || "").trim();
  if (!raw) return [];

  return normalizeCaseInsensitiveSet(raw.split(/[,\n|]/g));
}

export function normalizeCallerIdentity(input = {}) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const callerName = normalizeToken(source.callerName || source.name, 180);
  const callerIdName = normalizeToken(source.callerIdName || source.displayName, 180);
  const email = normalizeToken(source.email, 180).toLowerCase();
  const company = normalizeToken(source.company, 180);
  const city = normalizeToken(source.city, 120);
  const state = normalizeToken(source.state, 120);
  const country = normalizeToken(source.country, 120);
  const timezone = normalizeToken(source.timezone, 120);
  const carrier = normalizeToken(source.carrier, 120);
  const lineType = normalizeToken(source.lineType, 120);
  const website = normalizeToken(source.website, 240);
  const sourceLabel = normalizeToken(source.source, 120);
  const spamLikely = source.spamLikely === true || String(source.spamLikely || "").trim().toLowerCase() === "true";

  const normalized = {
    callerName,
    callerIdName,
    email,
    company,
    city,
    state,
    country,
    timezone,
    carrier,
    lineType,
    website,
    source: sourceLabel,
    spamLikely,
  };

  return Object.fromEntries(Object.entries(normalized).filter(([, value]) => {
    if (typeof value === "boolean") return value === true;
    return Boolean(value);
  }));
}

export function mergeCallerIdentity(primary = {}, secondary = {}) {
  const first = normalizeCallerIdentity(primary);
  const second = normalizeCallerIdentity(secondary);
  const keys = new Set([...Object.keys(first), ...Object.keys(second)]);
  const merged = {};

  for (const key of keys) {
    if (typeof first[key] === "boolean" || typeof second[key] === "boolean") {
      merged[key] = Boolean(first[key] || second[key]);
      continue;
    }
    merged[key] = first[key] || second[key] || "";
  }

  return normalizeCallerIdentity(merged);
}

export function computeContactCompleteness(contact = {}) {
  const requiredFields = [
    { id: "phone", label: "Phone", value: contact.phone || contact.phoneE164 || "" },
    { id: "email", label: "Email", value: contact.email || "" },
    { id: "company", label: "Company", value: contact.company || contact.account?.name || "" },
    { id: "address", label: "Address", value: contact.address || "" },
    { id: "role", label: "Role", value: contact.role || "" },
  ];

  const missingFields = requiredFields.filter((item) => !normalizeToken(item.value, 250)).map((item) => item.label);
  const completedCount = requiredFields.length - missingFields.length;
  const score = Math.round((completedCount / requiredFields.length) * 100);

  return {
    score,
    missingFields,
    completedCount,
    totalFields: requiredFields.length,
  };
}

export function computeContactActivityStreak({
  lastActivityAt = null,
  lastInboundAt = null,
  lastOutboundAt = null,
  now = new Date(),
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = Number.isNaN(nowDate.getTime()) ? Date.now() : nowDate.getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  const lastContactMs = lastActivityAt ? new Date(lastActivityAt).getTime() : 0;
  const lastInboundMs = lastInboundAt ? new Date(lastInboundAt).getTime() : 0;
  const lastOutboundMs = lastOutboundAt ? new Date(lastOutboundAt).getTime() : 0;
  const daysIdle = lastContactMs > 0 ? Math.max(0, Math.floor((nowMs - lastContactMs) / dayMs)) : null;

  return {
    lastContactedAt: lastActivityAt || null,
    lastInboundAt: lastInboundAt || null,
    lastOutboundAt: lastOutboundAt || null,
    daysIdle,
    idleBand:
      daysIdle == null ? "unknown"
      : daysIdle <= 2 ? "fresh"
      : daysIdle <= 14 ? "warm"
      : daysIdle <= 45 ? "cool"
      : "cold",
  };
}

export function computeContactHealthScore({
  missedCalls30d = 0,
  unrespondedThreadCount = 0,
  negativeSignalCount = 0,
  noteCount = 0,
  openThreadCount = 0,
  completenessScore = 0,
  daysIdle = null,
  priority = "normal",
} = {}) {
  let score = 76;
  const reasons = [];

  if (missedCalls30d > 0) {
    score -= Math.min(24, missedCalls30d * 8);
    reasons.push(`${missedCalls30d} missed call${missedCalls30d === 1 ? "" : "s"} in the last 30 days`);
  }

  if (unrespondedThreadCount > 0) {
    score -= Math.min(30, unrespondedThreadCount * 10);
    reasons.push(`${unrespondedThreadCount} unresponded conversation${unrespondedThreadCount === 1 ? "" : "s"}`);
  }

  if (negativeSignalCount > 0) {
    score -= Math.min(18, negativeSignalCount * 6);
    reasons.push(`${negativeSignalCount} negative sentiment signal${negativeSignalCount === 1 ? "" : "s"}`);
  }

  if (daysIdle != null) {
    if (daysIdle >= 60) {
      score -= 26;
      reasons.push(`${daysIdle} days idle`);
    } else if (daysIdle >= 30) {
      score -= 16;
      reasons.push(`${daysIdle} days idle`);
    } else if (daysIdle >= 14) {
      score -= 8;
      reasons.push(`${daysIdle} days idle`);
    } else if (daysIdle <= 3) {
      score += 6;
    }
  }

  if (openThreadCount > 0 && noteCount > 0) {
    score += 4;
  }

  if (completenessScore >= 90) {
    score += 6;
  } else if (completenessScore < 50) {
    score -= 8;
    reasons.push("missing key contact information");
  }

  if (normalizeContactPriority(priority) === "urgent") {
    score -= 4;
  }

  const bounded = Math.max(0, Math.min(100, Math.round(score)));
  const label = bounded >= 80 ? "strong" : bounded >= 55 ? "watch" : "at risk";

  return {
    score: bounded,
    label,
    reasons,
  };
}

function buildNameKey(contact = {}) {
  return normalizeToken(contact.name, 180).toLowerCase();
}

function buildCompanyKey(contact = {}) {
  return normalizeToken(contact.account?.name || contact.company, 180).toLowerCase();
}

function buildPhoneSuffix(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length >= 7 ? digits.slice(-7) : digits;
}

export function findDuplicateContactGroups(contacts = []) {
  const items = Array.isArray(contacts) ? contacts.filter(Boolean) : [];
  const byId = new Map(items.map((contact) => [String(contact.id), contact]));
  const parent = new Map(items.map((contact) => [String(contact.id), String(contact.id)]));
  const reasonsByPair = new Map();

  function find(id) {
    const current = parent.get(id) || id;
    if (current === id) return id;
    const root = find(current);
    parent.set(id, root);
    return root;
  }

  function union(a, b, reason) {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) {
      parent.set(rootB, rootA);
    }
    const pairKey = [a, b].sort().join(":");
    const existing = reasonsByPair.get(pairKey) || new Set();
    existing.add(reason);
    reasonsByPair.set(pairKey, existing);
  }

  const buckets = [
    { reason: "matching email", key: (contact) => normalizeToken(contact.email, 180).toLowerCase() || "" },
    { reason: "matching full phone", key: (contact) => normalizeToken(contact.phoneE164, 60) || "" },
    {
      reason: "matching name and company",
      key: (contact) => {
        const nameKey = buildNameKey(contact);
        const companyKey = buildCompanyKey(contact);
        return nameKey && companyKey ? `${nameKey}|${companyKey}` : "";
      },
    },
    {
      reason: "matching name and phone suffix",
      key: (contact) => {
        const nameKey = buildNameKey(contact);
        const phoneKey = buildPhoneSuffix(contact.phoneE164 || contact.phone);
        return nameKey && phoneKey ? `${nameKey}|${phoneKey}` : "";
      },
    },
  ];

  for (const bucket of buckets) {
    const groups = new Map();
    for (const contact of items) {
      const key = bucket.key(contact);
      if (!key) continue;
      const current = groups.get(key) || [];
      current.push(contact);
      groups.set(key, current);
    }

    for (const group of groups.values()) {
      if (group.length < 2) continue;
      for (let index = 1; index < group.length; index += 1) {
        union(String(group[0].id), String(group[index].id), bucket.reason);
      }
    }
  }

  const grouped = new Map();
  for (const contact of items) {
    const root = find(String(contact.id));
    const current = grouped.get(root) || [];
    current.push(contact);
    grouped.set(root, current);
  }

  return [...grouped.values()]
    .filter((group) => group.length > 1)
    .map((group) => {
      const contactsWithScores = group
        .slice()
        .sort((left, right) => scorePrimaryDuplicateContact(right) - scorePrimaryDuplicateContact(left));

      const contactIds = contactsWithScores.map((contact) => String(contact.id));
      const reasons = new Set();
      for (let outerIndex = 0; outerIndex < contactIds.length; outerIndex += 1) {
        for (let innerIndex = outerIndex + 1; innerIndex < contactIds.length; innerIndex += 1) {
          const pairKey = [contactIds[outerIndex], contactIds[innerIndex]].sort().join(":");
          const pairReasons = reasonsByPair.get(pairKey);
          if (!pairReasons) continue;
          for (const reason of pairReasons.values()) {
            reasons.add(reason);
          }
        }
      }

      return {
        id: contactIds.join("-"),
        reasons: [...reasons],
        primaryContactId: String(contactsWithScores[0]?.id || ""),
        contacts: contactsWithScores,
      };
    })
    .sort((left, right) => {
      const leftMs = left.contacts[0]?.lastActivityAt ? new Date(left.contacts[0].lastActivityAt).getTime() : 0;
      const rightMs = right.contacts[0]?.lastActivityAt ? new Date(right.contacts[0].lastActivityAt).getTime() : 0;
      return rightMs - leftMs;
    });
}

export function scorePrimaryDuplicateContact(contact = {}) {
  const completeness = computeContactCompleteness(contact).score;
  const activity = computeContactActivityStreak({
    lastActivityAt: contact.lastActivityAt,
    lastInboundAt: contact.lastInboundAt,
    lastOutboundAt: contact.lastOutboundAt,
  });

  let score = completeness;
  if (contact.email) score += 12;
  if (contact.phone || contact.phoneE164) score += 12;
  if (contact.account?.name || contact.company) score += 8;
  if (contact.relationshipOwnerUserId) score += 5;
  if (activity.daysIdle != null) {
    score += Math.max(0, 30 - Math.min(30, activity.daysIdle));
  }
  if (normalizeContactStatus(contact.status, "new") === "archived") score -= 12;
  if (normalizeContactPriority(contact.priority, "normal") === "urgent") score += 4;
  return score;
}

export function countNegativeSignalsFromText(text) {
  const normalized = normalizeToken(text, 40000).toLowerCase();
  if (!normalized) return 0;
  return NEGATIVE_SIGNAL_PATTERNS.reduce((count, token) => (
    normalized.includes(token) ? count + 1 : count
  ), 0);
}
