export function getBusinessTimeZone() {
  const configured = String(process.env.AI_BUSINESS_TIMEZONE || "").trim();
  if (configured) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: configured }).format(new Date());
      return configured;
    } catch {}
  }
  return "America/Los_Angeles";
}

export function businessDayKey(value, timeZone = getBusinessTimeZone()) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date);
}
