import { useMemo } from "react";
import { zoneOptions } from "@/lib/calendar-time";
import zoneCountries from "@/lib/time/zone-countries.json";
import WorkSelect from "./WorkSelect";
import layout from "./TimecardLayout.module.css";

export const payrollZone = "America/Los_Angeles";
// Country codes come from IANA zone.tab, including historical zone aliases.
function countryFlag(zone) {
  const country = zoneCountries[zone];
  if (!country) return "🌐";
  return String.fromCodePoint(...Array.from(country, letter => 0x1f1e6 + letter.charCodeAt(0) - 65));
}

export default function TimecardZone({ value, onChange }) {
  const options = useMemo(() => zoneOptions(value).map(option => ({
    ...option,
    label: option.label.replace(/ \(America\/[^)]+\)/, ""),
    flag: countryFlag(option.value),
  })), [value]);
  return <div className={layout.zoneBar}>
    <span>Payroll periods use Pacific Time (PT)</span>
    <WorkSelect label="Time zone" value={value} options={options} onChange={onChange}/>
  </div>;
}
