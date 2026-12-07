const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const ADDRESS_SUFFIX = "street|st|avenue|ave|road|rd|drive|dr|lane|ln|court|ct|boulevard|blvd|way|place|pl|terrace|ter|highway|hwy|circle|cir";

function clean(value, max = 250) {
  return String(value || "").replace(/^[\s,:;-]+|[\s.!?]+$/g, "").replace(/\s+/g, " ").slice(0, max).trim();
}

function normalized(value) {
  return clean(value).toLocaleLowerCase();
}

function announcedName(body) {
  const person = "([a-z][a-z'’-]+(?:\\s+(?!(?:and|from|at|with|email|calling)\\b)[a-z][a-z'’-]+){0,3})(?=[,.!?\\n]|$|\\s+(?:and|from|at|with|email|calling)\\b)";
  const patterns = [
    new RegExp(`\\bmy name is\\s+${person}`, "i"),
    new RegExp(`\\bthis is\\s+${person}`, "i"),
    new RegExp(`\\bi(?:'m| am)\\s+${person}`, "i"),
  ];
  for (const pattern of patterns) {
    const match = String(body || "").match(pattern);
    if (match?.[1]) return clean(match[1], 180).replace(/\b\w/g, (letter) => letter.toUpperCase());
  }
  return "";
}

function announcedAddress(body) {
  const explicit = String(body || "").match(/\b(?:my address is|address is|i live at|we live at|located at|come to)\s+([^\n]{5,250})/i)?.[1];
  if (explicit) return clean(explicit);
  const street = String(body || "").match(new RegExp(`\\b(\\d{1,7}\\s+[a-z0-9.'’-]+(?:\\s+[a-z0-9.'’-]+){0,7}\\s+(?:${ADDRESS_SUFFIX})\\.?)(?:[,\\n]|$)`, "i"))?.[1];
  return clean(street);
}

export function recognizeSmsIdentity(messages = [], contact = {}) {
  const found = new Map();
  for (const message of messages) {
    if (String(message?.direction || "").toLowerCase() !== "inbound") continue;
    if (!["sms", "manual"].includes(String(message?.channel || "").toLowerCase())) continue;
    const candidates = [
      ["name", announcedName(message.body), "Name announced in this text"],
      ["email", String(message.body || "").match(EMAIL_PATTERN)?.[0] || "", "Email found in this text"],
      ["address", announcedAddress(message.body), "Address found in this text"],
    ];
    for (const [field, rawValue, label] of candidates) {
      const value = clean(rawValue, field === "name" || field === "email" ? 180 : 250);
      if (!value || normalized(value) === normalized(contact?.[field])) continue;
      found.set(`${field}:${normalized(value)}`, {
        id: `${message.id}-${field}-${normalized(value)}`,
        field,
        value,
        label,
        sourceMessageId: String(message.id || ""),
        evidence: clean(message.body, 320),
      });
    }
  }
  return [...found.values()];
}
