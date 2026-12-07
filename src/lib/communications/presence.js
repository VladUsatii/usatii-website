const PRESENCE_TTL_MS = 45_000;
const PRESENCE_RETENTION_MS = 24 * 60 * 60 * 1000;
const MAX_PRESENCE_ENTRIES = 500;

function getPresenceStore() {
  if (!globalThis.__communicationsPresenceStore) {
    globalThis.__communicationsPresenceStore = new Map();
  }
  return globalThis.__communicationsPresenceStore;
}

function prunePresenceStore(store, now = Date.now()) {
  for (const [userId, entry] of store) {
    const lastSeen = new Date(entry?.lastSeenAt || 0).getTime();
    if (!Number.isFinite(lastSeen) || now - lastSeen > PRESENCE_RETENTION_MS) store.delete(userId);
  }
  if (store.size <= MAX_PRESENCE_ENTRIES) return;
  const oldest = [...store.entries()]
    .sort((a, b) => new Date(a[1]?.lastSeenAt || 0).getTime() - new Date(b[1]?.lastSeenAt || 0).getTime());
  for (const [userId] of oldest.slice(0, store.size - MAX_PRESENCE_ENTRIES)) store.delete(userId);
}

function normalizePresenceStatus(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "available" || normalized === "offline" || normalized === "on_call" || normalized === "away" || normalized === "dnd") {
    return normalized;
  }
  return "offline";
}

function mapEntry(entry = {}) {
  const lastSeenAt = entry.lastSeenAt || new Date().toISOString();
  const stale = Date.now() - new Date(lastSeenAt).getTime() > PRESENCE_TTL_MS;
  return {
    userId: String(entry.userId || ""),
    name: entry.name || "",
    email: entry.email || "",
    extension: entry.extension || "",
    status: stale ? "offline" : normalizePresenceStatus(entry.status),
    lastSeenAt,
    sipRegisteredAt: entry.sipRegisteredAt || null,
  };
}

export function updateStaffPresence({
  userId,
  name = "",
  email = "",
  extension = "",
  status = "offline",
  lastSeenAt = null,
  sipRegisteredAt = null,
} = {}) {
  const normalizedUserId = String(userId || "").trim();
  if (!normalizedUserId) {
    return null;
  }

  const store = getPresenceStore();
  prunePresenceStore(store);
  const existing = store.get(normalizedUserId) || {};
  const next = {
    ...existing,
    userId: normalizedUserId,
    name: String(name || existing.name || "").trim(),
    email: String(email || existing.email || "").trim(),
    extension: String(extension || existing.extension || "").trim(),
    status: normalizePresenceStatus(status),
    lastSeenAt: lastSeenAt || new Date().toISOString(),
    sipRegisteredAt: sipRegisteredAt || existing.sipRegisteredAt || null,
  };

  store.set(normalizedUserId, next);
  return mapEntry(next);
}

export function listStaffPresence() {
  const store = getPresenceStore();
  prunePresenceStore(store);
  return [...store.values()]
    .map(mapEntry)
    .sort((a, b) => a.name.localeCompare(b.name));
}
