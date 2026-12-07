export function isPortalOwner(actor) {
  const email = String(process.env.PORTAL_OWNER_EMAIL || '').trim().toLowerCase();
  return Boolean(email && actor?.role === 'admin' && String(actor.email || '').trim().toLowerCase() === email);
}
