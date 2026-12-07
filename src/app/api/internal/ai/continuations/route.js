import {inspectAiWorkerReadiness} from "@/lib/ai/worker-readiness";
import {NextResponse} from "next/server";
import {processAiRunBatch} from "@/lib/ai/run-worker";
import {reconcileApprovedQboAiRuns,resumeDecidedAiRuns,resumeFinishedBrowserAiRuns} from "@/lib/ai/run-store";

export const dynamic="force-dynamic";
export const runtime="nodejs";
export const maxDuration=300;

export async function GET(request){
  const expected=String(process.env.CRON_SECRET||"").trim();
  if(!expected||request.headers.get("authorization")!==`Bearer ${expected}`){
    return NextResponse.json({error:"Unauthorized."},{status:401});
  }
  const ready = await inspectAiWorkerReadiness();
  const skipped = {skipped:true};
  // Run the durable worker independently. A broken legacy continuation or
  // provider recovery must not prevent unrelated queued agent work from starting.
  const lanes = await Promise.allSettled([
    ready.runs ? processAiRunBatch() : skipped,
    ready.approvals ? reconcileApprovedQboAiRuns() : skipped,
    ready.approvals ? resumeDecidedAiRuns() : skipped,
    ready.browser ? resumeFinishedBrowserAiRuns() : skipped,
  ]);
  const names=["runs","qboRecovery","approvals","browser"];
  const result={};
  const errors={};
  for(let index=0;index<lanes.length;index++){
    const lane=lanes[index];
    const name=names[index];
    if(lane.status==="fulfilled")result[name]=lane.value;
    else{
      errors[name]=String(lane.reason?.message||"AI continuation lane failed.");
      console.error("AI continuation lane failed",{lane:name,code:lane.reason?.code||"AI_CONTINUATION_FAILED"});
    }
  }
  if(Object.keys(errors).length)return NextResponse.json({ok:false,...result,errors},{status:500});
  return NextResponse.json({ok:true,...result});
}
