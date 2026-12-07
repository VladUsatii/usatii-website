import "server-only";
import { createHash } from "node:crypto";
import { getWorkFlowSql } from "@/lib/workflow-platform/db";
import { ensureTimeManagementSchema } from "./management-store";
import { getEmployeeTimeDetail } from "@/lib/employee-time/store";
import { quickBooksWorkerClassification } from "./worker-classification";
import { listClaims } from "@/lib/reimbursements/store";
import { earnedReviewBonusCents } from "@/lib/review-bonuses/store";
import { fromZonedDateTime, shiftDateKey } from "@/lib/calendar-time";
import { periodFor, payrollZone, payrollToday, registerGroups } from "./register-periods";
import { registerEarnings } from "./register-earnings";
import { registerWorkbook } from "./register-workbook";

export const problem=(message,status=400)=>Object.assign(new Error(message),{status});
async function database(){
  const sql=getWorkFlowSql();
  await sql`CREATE TABLE IF NOT EXISTS timecard_group_registers (
    code text NOT NULL, start_day date NOT NULL, approved_at timestamptz NOT NULL DEFAULT now(),
    approved_by bigint NOT NULL, document bytea NOT NULL, PRIMARY KEY(code,start_day))`;
  return sql;
}
export function closedPeriod(code,start){
  const period=periodFor(code,start);
  if(!period || period.start!==start || period.end>=payrollToday())throw problem("Choose a completed period for this pay group.");
  return period;
}
export async function registerHistory(){
  const sql=await database();
  return sql`SELECT code,start_day::text AS start FROM timecard_group_registers ORDER BY start_day DESC`;
}
export async function filedRegister(period){
  const sql=await database();
  const [row]=await sql`SELECT encode(document,'base64') AS data FROM timecard_group_registers WHERE code=${period.code} AND start_day=${period.start}`;
  if(!row)throw problem("This register has not been approved.",404);
  return Buffer.from(row.data,"base64");
}
export async function reviewRegister(period){
  await ensureTimeManagementSchema();
  const sql=getWorkFlowSql();
  const from=fromZonedDateTime(period.start+"T00:00",payrollZone),to=fromZonedDateTime(shiftDateKey(period.end,1)+"T00:00",payrollZone);
  const [roster,claims]=await Promise.all([
    sql`WITH workers AS (SELECT id,email AS name,'employee' AS kind FROM portal_users WHERE role='admin' AND is_active)
      SELECT w.id::text,w.name,w.kind,g.code FROM workers w LEFT JOIN timecard_pay_group_members g ON g.kind=w.kind AND g.person_id=w.id ORDER BY w.kind,w.id`,
    listClaims(),
  ]);
  const [tables]=await sql`SELECT to_regclass('commission_reviews') IS NOT NULL AS commissions, to_regclass('adp_time_mappings') IS NOT NULL AS mappings`;
  const mappings=tables.mappings ? await sql`SELECT kind,person_id::text,associate_oid,position_id FROM adp_time_mappings` : [];
  const identities=new Map(mappings.map(m=>[m.kind+":"+m.person_id,m]));
  const commissions=tables.commissions ? await sql`SELECT lines FROM commission_reviews WHERE COALESCE(NULLIF(evidence->>'date',''),period_end)=${period.payday} ORDER BY job,stage` : [];
  const names=new Map(), amounts=new Map();
  for(const worker of roster){const key=worker.name.trim().toLowerCase();names.set(key,(names.get(key)||0)+1);}
  for(const {lines} of commissions)for(const line of lines){const name=line.name.trim().toLowerCase();amounts.set(name,(amounts.get(name)||0)+line.amount);}
  const people=[],issues=[];
  for(const name of amounts.keys())if(names.get(name)!==1)issues.push("Commission payee needs a unique worker match: "+name);
  let index=0;
  async function collect(){
    while(index<roster.length){
      const worker=roster[index++];
      const detail=await getEmployeeTimeDetail(worker.id,{from,to,includeAdmin:true});
      const bonus=await earnedReviewBonusCents(worker.kind+":"+worker.id,from,to);
      const commission=amounts.get(worker.name.trim().toLowerCase())||0;
      const workerClaims=claims.filter(c=>c.worker_kind===worker.kind && c.worker_id===worker.id && ["Approved","Paid"].includes(c.status) &&
        detail.shifts.some(s=>String(s.id)===c.shift_id));
      if(!detail.pay.lines.length && !detail.pay.salaryWeeks?.length && !bonus && !commission && !workerClaims.length && !detail.shifts.some(s=>s.open))continue;
      let classification=detail.policy?.workerClassification;
      if(!worker.code && !["employee","contractor"].includes(classification))classification=await quickBooksWorkerClassification(worker.kind,worker.id);
      if(worker.code && !registerGroups.some(g=>g.code===worker.code)){issues.push(worker.name+" · Unrecognized pay group "+worker.code);continue;}
      const result=registerEarnings(detail,period.code,worker.code,classification,workerClaims,bonus,commission);
      issues.push(...result.issues.map(issue=>worker.name+" · "+issue));
      if(result.entries.length){
        const id=worker.kind+":"+worker.id, identity=identities.get(id);
        const workerClass=period.code==="BKWI"?"Contractor (1099)":period.code==="BWKY"?"W-2 employee":
          ({employee:"W-2 employee",contractor:"Contractor (1099)"})[classification];
        people.push({id,name:worker.name,department:detail.employee.department||"",workerClass:workerClass||"",
          associateId:identity?.associate_oid||"",positionId:identity?.position_id||"",entries:result.entries});
      }
    }
  }
  await Promise.all([collect(),collect(),collect(),collect()]);
  people.sort((a,b)=>a.department.localeCompare(b.department)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));issues.sort();
  const revision=createHash("sha256").update(JSON.stringify([period,people,issues])).digest("hex");
  return {period,people,issues,revision};
}
export async function approveRegister(period,revision,userId){
  const draft=await reviewRegister(period);
  if(draft.revision!==revision)throw problem("Payroll changed. Review this period again.",409);
  if(!draft.people.length || draft.issues.length)throw problem("Resolve outstanding payroll details before approval.",409);
  const sql=await database(), bytes=await registerWorkbook(period,draft.people,new Date());
  const saved=await sql`INSERT INTO timecard_group_registers(code,start_day,approved_by,document)
    VALUES(${period.code},${period.start},${userId},decode(${bytes.toString("base64")},'base64')) ON CONFLICT DO NOTHING RETURNING code`;
  return {approved:true,alreadyApproved:!saved.length};
}
