import { problem } from './definition';
export function scheduleSlot(trigger, now = new Date()) {
  if (trigger?.type !== 'schedule') return null;
  const timezone = trigger.timezone || 'America/New_York';
  let parts;
  try { parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',weekday:'short'}).formatToParts(now).map(part => [part.type,part.value])); }
  catch { throw problem('Choose a valid time zone.'); }
  if (!/^\d{2}:\d{2}$/.test(trigger.time || '')) throw problem('Choose a schedule time.');
  if (`${parts.hour}:${parts.minute}` < trigger.time) return null;
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  if (trigger.date) return trigger.date === day ? day : null;
  if ((trigger.weekdays || ['Mon','Tue','Wed','Thu','Fri']).includes(parts.weekday)) return `${parts.year}-${parts.month}-${parts.day}`;
  return null;
}
