import JSZip from "jszip";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { registerGroups } from "./register-periods";

const escape=value=>String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const money=cents=>cents/100;
const detailStyles = {
  WEEK: [43,44,45,45,46,46,44,46,47,48,47,48,46,44,46],
  BKWI: [41,42,43,44,45,45,43,46,43,46,43,46,45,43,46],
  BWKY: [42,43,44,44,45,45,43,45,43,45,46,47,45,43,45],
};
const totalStyles = {
  WEEK: [72,44,45,60,44,60,73,73,60,60,44,46],
  BKWI: [74,42,59,63,75,75,75,75,63,63,75,76],
  BWKY: [77,43,44,61,43,61,43,61,61,61,43,45],
};
function row(number,values,height=22,styles=[]) {
  const cells=Array.from({length:Math.max(styles.length,values.length)},(_,i)=>{
    const value=values[i];

    const ref=String.fromCharCode(65+i)+number;
    const style=styles[i] ?? (typeof value==="number"?8:9);
    if(value==null)return `<c r="${ref}" s="${style}"/>`;
    return typeof value==="number" ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` :
      `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
  });
  return `<row r="${number}" ht="${height}" customHeight="1">${cells.join("")}</row>`;
}
function registerRows(people,group) {
  const rows=[];
  let department;

  for(const p of people) {
    if(p.department && p.department!==department)rows.push(row(rows.length+4,["Department - "+p.department]));
    department=p.department;
    const personnel=[p.name,p.associateId && "Associate ID: "+p.associateId,p.workerClass && "Worker Class: "+p.workerClass,
      p.positionId && "Position ID: "+p.positionId,"Tax Freq: "+(group.days===7?"Weekly":"Biweekly")].filter(Boolean);
    const gross=p.entries.reduce((sum,e)=>sum+(e.reimbursement?0:e.cents),0);
    p.entries.forEach((entry,index)=>rows.push(row(rows.length+4,[
      index===0?personnel.join("\n"):null,entry.label,entry.rate==null?null:money(entry.rate),entry.hours,
      money(entry.cents),index===0?money(gross):null,
    ],index===0?personnel.length*19:22,detailStyles[group.code])));
  }
  return rows.join("");
}
function totalRows(people,group) {
  const totals=new Map();
  for(const person of people)for(const entry of person.entries) {
    const total=totals.get(entry.label)||{hours:null,cents:0};
    if(entry.hours!=null)total.hours=(total.hours||0)+entry.hours;
    total.cents+=entry.cents;totals.set(entry.label,total);
  }
  const rows=[...totals].map(([label,t],i)=>row(i+3,[i===0?group.code+" - "+group.title:null,label,t.hours==null?null:Number(t.hours.toFixed(4)),money(t.cents)],22,totalStyles[group.code]));
  rows.push(row(rows.length+3,["No of Employees",people.length]));
  return rows.join("");
}
export async function registerWorkbook(period,people,approvedAt) {
  const group=registerGroups.find(g=>g.code===period.code);
  const zip=await JSZip.loadAsync(await readFile(path.join(process.cwd(),"data/payroll-registers",group.code+".xlsx")));
  const fmt=s=>s.slice(5,7)+"/"+s.slice(8)+"/"+s.slice(0,4);
  const header=`Pay Group : ${group.code} - ${group.title}          Payroll # : ${period.number}          Pay Date : ${fmt(period.payday)}          Period Start Date : ${fmt(period.start)}          Period End Date : ${fmt(period.end)}          Run Time/Date : ${new Date(approvedAt).toLocaleString("en-US",{timeZone:"America/Los_Angeles",timeZoneName:"short"})}`;
  for(const [i,rows] of [registerRows(people,group),totalRows(people,group)].entries()){
    const file=`xl/worksheets/sheet${i+1}.xml`;
    const xml=await zip.file(file).async("string");
    zip.file(file,xml.replace("REGISTER_PERIOD",()=>escape(header)).replace("</sheetData>",()=>rows+"</sheetData>"));
  }
  return zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
}
