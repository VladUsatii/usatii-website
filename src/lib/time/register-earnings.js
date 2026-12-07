export function registerEarnings(detail,code,assigned,classification,claims,bonus,commission=0) {
  const group=assigned || ({employee:"BWKY",contractor:"BKWI"})[classification];
  const entries=[], issues=[];
  const add=(label,cents,hours=null,rate=null,reimbursement=false)=>{
    const entry=entries.find(e=>e.label===label && e.rate===rate && e.reimbursement===reimbursement);
    if(entry){entry.cents+=cents;if(hours!=null)entry.hours+=hours;}
    else entries.push({label,cents,hours,rate,reimbursement});
  };
  const applies=target=>target===code;
  const history=detail.policyHistory || [];
  for(const line of detail.pay.lines) {
    const target=line.governmentJobId?"WEEK":group;
    if(!target && code!=="WEEK"){issues.push("Set the pay group or worker classification.");break;}
    if(!applies(target))continue;
    const policy=history.find(p=>p.id===line.policyId);
    if(policy?.payType==="salary" && line.governmentJobId){issues.push("Review government project pay for the salaried worker.");continue;}
    if(line.estimatedGrossCents==null && policy?.payType!=="salary"){issues.push("Set the hourly rate.");continue;}
    if(policy?.payType==="salary" && !line.governmentJobId) {
      if(line.overtimeHours)issues.push("Review salaried overtime.");
      continue;
    }
    const ot=line.overtimeHours;
    const base=ot?Math.round(line.regularHours*line.rateCents):line.estimatedGrossCents;
    if(line.regularHours)add(line.timeType==="travel"?"Travel Pay":"Regular Pay",base,line.regularHours,line.rateCents);
    if(ot)add("Overtime Pay",line.estimatedGrossCents-base,ot,line.rateCents*(policy?.overtimeMultiplier??1.5));
  }
  if(applies(group)){
    for(const week of detail.pay.salaryWeeks||[]) {
      const hours=detail.pay.lines.filter(l=>l.week===week.week && !l.governmentJobId && history.find(p=>p.id===l.policyId)?.payType==="salary").reduce((n,l)=>n+l.hours,0);
      add("Salary",week.amountCents,hours||null);
    }
    if(bonus)add("Google review bonus",bonus);
    if(commission)add("Commission",commission);
  }
  if(!group && code!=="WEEK" && (bonus || commission || detail.pay.salaryWeeks?.length))issues.push("Set the pay group or worker classification.");
  for(const claim of claims) {
    const target=detail.shifts.find(s=>String(s.id)===claim.shift_id)?.governmentJobId?"WEEK":group;
    if(!target && code!=="WEEK")issues.push("Assign the reimbursement to a pay group.");
    if(applies(target))add(claim.category+" reimbursement",claim.items.reduce((sum,i)=>sum+i.cents,0),null,null,true);
  }
  if(detail.shifts.some(s=>s.open && applies(s.governmentJobId?"WEEK":group)))issues.push("Close the outstanding shift.");
  return {entries,issues:[...new Set(issues)]};
}
