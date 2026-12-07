import { shiftDateKey, zonedDateTime } from "../calendar-time";

export const registerGroups = [
  {code:"BKWI", label:"1099 contractors", title:"1099-USATII", anchor:"2026-11-02", days:14},
  {code:"BWKY", label:"W-2 employees", title:"W2-USATII", anchor:"2026-11-02", days:14},
  {code:"WEEK", label:"Government project employees", title:"Weekly - USATII", anchor:"2026-11-15", days:7},
];
export const payrollZone="America/Los_Angeles";
export const payrollToday=()=>zonedDateTime(new Date(),payrollZone).slice(0,10);
export function periodFor(code, day) {
  const group=registerGroups.find(g=>g.code===code);
  if(!group || !/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) || shiftDateKey(day,0)!==day)return null;
  const offset=Math.floor((Date.parse(day)-Date.parse(group.anchor))/(86400000*group.days));
  const start=shiftDateKey(group.anchor,offset*group.days), end=shiftDateKey(start,group.days-1);
  const payday=shiftDateKey(end,group.days===7?6:5);
  const year=payday.slice(0,4), index=Math.floor((Date.parse(payday)-Date.parse(year+"-01-01"))/(86400000*group.days))+1;
  return {code,start,end,payday,number:year+"-"+String(index).padStart(2,"0")};
}
export const periodLabel=p=>p.start+" – "+p.end;
