export const DASHBOARD_PRESENCE_ROOM = "usatii-dashboard-presence";

const PRESENCE_COLORS = ["#0EA5E9", "#A855F7", "#F97316", "#10B981", "#EC4899", "#6366F1", "#EAB308", "#14B8A6"];

export function collaborationColor(userId = "") {
  let hash = 0;
  for (const character of String(userId)) hash = ((hash << 5) - hash + character.charCodeAt(0)) | 0;
  return PRESENCE_COLORS[Math.abs(hash) % PRESENCE_COLORS.length];
}

export function userInitials(name = "", email = "") {
  const source = String(name || "").trim() || String(email || "").split("@")[0] || "?";
  const parts = source.split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? `${parts[0][0]}${parts.at(-1)[0]}` : source.slice(0, 2)).toUpperCase();
}

