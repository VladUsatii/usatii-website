import { fromZonedDateTime } from "@/lib/calendar-time";

function unfold(text) {
  return String(text || "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
}

function unescapeText(value = "") {
  return value.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\");
}

function parseDate(value, timeZone = "") {
  const raw = String(value || "").trim();
  if (/^\d{8}T\d{6}Z$/.test(raw)) return new Date(`${raw.slice(0,4)}-${raw.slice(4,6)}-${raw.slice(6,8)}T${raw.slice(9,11)}:${raw.slice(11,13)}:${raw.slice(13,15)}Z`);
  if (/^\d{8}T\d{6}$/.test(raw)) { const wall=`${raw.slice(0,4)}-${raw.slice(4,6)}-${raw.slice(6,8)}T${raw.slice(9,11)}:${raw.slice(11,13)}`; return new Date(timeZone?fromZonedDateTime(wall,timeZone):`${wall}:${raw.slice(13,15)}`); }
  if (/^\d{8}$/.test(raw)) {
    const wall = `${raw.slice(0,4)}-${raw.slice(4,6)}-${raw.slice(6,8)}T00:00`;
    return new Date(timeZone ? fromZonedDateTime(wall, timeZone) : wall);
  }
  return new Date(raw);
}

export function parseIcsEvents(text, defaultTimeZone = "") {
  const events = [];
  let current = null;
  for (const line of unfold(text)) {
    if (line === "BEGIN:VEVENT") { current = {}; continue; }
    if (line === "END:VEVENT") {
      if (current?.DTSTART) {
        const startsAt = parseDate(current.DTSTART.value,current.DTSTART.timeZone || defaultTimeZone);
        const endsAt = current.DTEND ? parseDate(current.DTEND.value,current.DTEND.timeZone||current.DTSTART.timeZone||defaultTimeZone) : new Date(startsAt.getTime() + (/^\d{8}$/.test(current.DTSTART.value) ? 24 : 1) * 60 * 60 * 1000);
        const rule=current.RRULE?.value||"",frequency=rule.match(/(?:^|;)FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(?:;|$)/)?.[1]?.toLowerCase()||"none",until=rule.match(/(?:^|;)UNTIL=(\d{4})(\d{2})(\d{2})/)||[];
        if (!Number.isNaN(startsAt.getTime()) && !Number.isNaN(endsAt.getTime())) events.push({
          title: unescapeText(current.SUMMARY?.value || "Imported calendar event"),
          body: unescapeText(current.DESCRIPTION?.value || ""),
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          location: unescapeText(current.LOCATION?.value || ""),
          timezone: current.DTSTART.timeZone || defaultTimeZone,
          allDay: /^\d{8}$/.test(current.DTSTART.value),
          recurrence: frequency,
          recurrenceEnd: until.length?`${until[1]}-${until[2]}-${until[3]}`:"",
          uid: String(current.UID?.value||"").trim(),
        });
      }
      current = null; continue;
    }
    if (!current) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const [name,...params]=line.slice(0,colon).split(";"),timeZone=params.find((item)=>item.toUpperCase().startsWith("TZID="))?.slice(5)||"";
    current[name.toUpperCase()]={value:line.slice(colon+1),timeZone};
  }
  return events;
}
