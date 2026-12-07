import "server-only";
import { after } from "next/server";
import { resumeDecidedAiRuns } from "@/lib/ai/run-store";
import { processAiRunBatch } from "@/lib/ai/run-worker";

export async function resumeAiAfterDecision({ conversationId, proposalId }) {
  let resumed=0;
  try { resumed=await resumeDecidedAiRuns({ conversationId, proposalId }); }
  catch(error){
    // The cron sweep can retry the persisted decision without replaying it.
    console.error("AI approval continuation failed", { code: error.code || "AI_CONTINUATION_FAILED" });
    return 0;
  }
  if(resumed)after(async()=>{
    try{await processAiRunBatch({conversationId});}
    catch(error){console.error("AI approval worker failed",{code:error.code||"AI_RUN_EXECUTION_FAILED"});}
  });
  return resumed;
}
