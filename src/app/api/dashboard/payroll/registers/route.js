import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { approveRegister, closedPeriod, filedRegister, registerHistory, reviewRegister } from "@/lib/time/register-store";
export const maxDuration=300;
const path="/api/dashboard/payroll/registers";
function failure(e){return Response.json({error:e.status?e.message:"Payroll registers are temporarily unavailable."},{status:e.status||503});}
export const GET=withPageAcl(path,"GET",async request=>{
  try{
    const p=new URL(request.url).searchParams;
    if(!p.has("code"))return Response.json({registers:await registerHistory()});
    const period=closedPeriod(p.get("code"),p.get("start"));
    if(p.get("preview")==="1")return Response.json(await reviewRegister(period));
    const file=await filedRegister(period);
    return new Response(file,{headers:{"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","Content-Disposition":`attachment; filename="PR_PayrollRegister_${period.code}_${period.number}.xlsx"`}});
  }catch(e){return failure(e);}
});
export const POST=withPageAcl(path,"POST",async request=>{
  try{
    const {code,start,revision}=await request.json();
    return Response.json(await approveRegister(closedPeriod(code,start),revision,currentDashboardAcl().user.id));
  }catch(e){return failure(e);}
});
