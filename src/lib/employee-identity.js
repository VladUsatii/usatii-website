export function employeeDisplayName(name, email = "") {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return String(email || "Team member").split("@")[0] || "Team member";
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts.at(-1).charAt(0).toUpperCase()}.`;
}

export function employeeInitials(name, email = "") {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return String(email || "?").charAt(0).toUpperCase();
  return `${parts[0].charAt(0)}${parts.length > 1 ? parts.at(-1).charAt(0) : ""}`.toUpperCase();
}

export function employeePosition(person) {
  return String(person?.position || person?.application?.summaryTrade || person?.application?.sections?.experience?.primaryTrade || person?.department || (person?.role === "admin" ? "Administrator" : "Employee")).trim();
}
