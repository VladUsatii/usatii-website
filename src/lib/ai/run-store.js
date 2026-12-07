import "server-only";
import { randomUUID } from "node:crypto";
import { getAiRuntimeSql, getAiConversationForUser, getAiActionProposalForUser, markAiActionProposalExecuted, markAiActionProposalFailed, mapAiMessage, recordAiAuditEvent } from "@/lib/ai/store";
import { operationMetadata } from "@/lib/ai/capabilityGraph";
import { assertRunTransition } from "@/lib/ai/run-state";
import { applyRunApprovalReceipt } from "@/lib/ai/run-approval";
import { recoverLegacyEstimateRejection } from "@/lib/ai/run-recovery";
import { getBrowserSession, requestBrowserCancellation, setBrowserControlOwner } from "@/lib/ai/browser/store";
import { ensureQboSchema } from "@/lib/qbo/store";
import { findStaffUserById } from "@/lib/staff-users";

export async function reconcileApprovedQboAiRuns() {
  await ensureQboSchema();
  const sql=await getAiRuntimeSql();
  const rows=await sql`SELECT r.id AS run_id,r.actor_user_id,p.id AS proposal_id,
      p.confirmed_at,qa.status AS qbo_status,qa.updated_at AS qbo_updated_at,qa.result_payload_json AS qbo_result
    FROM ai_agent_runs r
    JOIN ai_action_proposals p ON p.id=r.checkpoint_json->>'pendingProposalId'
      AND p.conversation_id=r.conversation_id AND p.user_id=r.actor_user_id
    LEFT JOIN qbo_approval_actions qa ON qa.ai_proposal_id::text=p.id AND qa.org_id='usatii'
    WHERE r.status='waiting_for_approval' AND p.status='approved'
      AND p.entity_type='qbo_record' AND p.action_type='create' AND p.branch_pruned_at IS NULL
    ORDER BY p.confirmed_at LIMIT 20`;
  let reconciled=0;
  for(const row of rows){
    const user={id:String(row.actor_user_id)};
    if(row.qbo_status==='executed'&&row.qbo_result?.qboId){
      const proposal=await getAiActionProposalForUser({user,proposalId:row.proposal_id});
      if(proposal?.status==='approved'){
        const after={realmId:proposal.proposedPayload?.realmId,entityType:proposal.proposedPayload?.entityType,providerId:String(row.qbo_result.qboId),recovered:true};
        await markAiActionProposalExecuted({user,proposalId:row.proposal_id,afterPayload:after});
        reconciled++;
      }
      continue;
    }
    const staleExecution=row.qbo_status==='executing'&&row.qbo_updated_at&&Date.now()-new Date(row.qbo_updated_at).getTime()>15*60*1000;
    if(row.qbo_status==='failed'||(row.qbo_status==='executed'&&!row.qbo_result?.qboId)||staleExecution){
      await markAiActionProposalFailed({user,proposalId:row.proposal_id,code:'QBO_AI_EXECUTION_UNCERTAIN',message:'QuickBooks may have created this record, but the result could not be verified. Check QuickBooks before attempting another create.',executionUncertain:true});
      reconciled++;
      continue;
    }
    if(row.qbo_status==='executing'||(row.confirmed_at&&Date.now()-new Date(row.confirmed_at).getTime()<60*1000))continue;
  }
  return reconciled;
}

export async function resumeFinishedBrowserAiRuns() {
  const sql=await getAiRuntimeSql();
  const rows=await sql`SELECT id,revision,checkpoint_json FROM ai_agent_runs
    WHERE status='waiting_for_browser' AND checkpoint_json->>'pendingBrowserSessionId' IS NOT NULL
    ORDER BY created_at LIMIT 50`;
  let resumed=0;
  for(const row of rows){
    const session=await getBrowserSession(row.checkpoint_json.pendingBrowserSessionId);
    if(session&&!['COMPLETED','FAILED','CANCELLED','EXPIRED'].includes(session.status))continue;
    const changed=await sql`UPDATE ai_agent_runs SET status='queued',revision=revision+1,updated_at=NOW()
      WHERE id=${row.id} AND revision=${row.revision} AND status='waiting_for_browser' RETURNING id`;
    resumed+=changed.length;
  }
  return resumed;
}

export async function resumeDecidedAiRuns({ conversationId = null, proposalId = null } = {}) {
  const sql = await getAiRuntimeSql();
  const ready = await sql`SELECT r.id,r.revision,r.checkpoint_json,p.id AS proposal_id,p.status AS proposal_status,p.entity_id,p.proposed_payload_json
    FROM ai_agent_runs r JOIN ai_action_proposals p ON p.id=r.checkpoint_json->>'pendingProposalId'
      AND p.conversation_id=r.conversation_id AND p.user_id=r.actor_user_id
    WHERE r.status='waiting_for_approval' AND p.status IN ('executed','rejected','failed') AND p.branch_pruned_at IS NULL
      AND (${conversationId}::text IS NULL OR r.conversation_id=${conversationId})
      AND (${proposalId}::text IS NULL OR p.id=${proposalId})
    ORDER BY r.created_at LIMIT 50`;
  let resumed = 0;
  for (const row of ready) {
    const checkpoint = applyRunApprovalReceipt(row.checkpoint_json, { id: row.proposal_id, status: row.proposal_status, entity_id: row.entity_id, proposed_payload_json: row.proposed_payload_json });
    const changed = await sql`UPDATE ai_agent_runs SET status='queued',checkpoint_json=${JSON.stringify(checkpoint)}::jsonb,
      revision=revision+1,updated_at=NOW() WHERE id=${row.id} AND revision=${row.revision} AND status='waiting_for_approval' RETURNING id`;
    resumed += changed.length;
  }
  return resumed;
}

export async function listAiRuns({ user, conversationId }) {
  if (!await getAiConversationForUser({ user, conversationId })) throw Object.assign(new Error("Chat not found."), { status: 404 });
  const sql = await getAiRuntimeSql();
  // A shared transcript does not expose another actor's private task context.
  const rows = await sql`SELECT id,conversation_id,mode,objective,status,revision,created_at,updated_at,
      CASE WHEN status = 'waiting_for_user' AND checkpoint_json #>> '{review,decision}' = 'needs_input'
        THEN checkpoint_json->'finalCandidate' END AS response,checkpoint_json->'error' AS error,
      checkpoint_json->>'sourceMessageId' AS source_message_id,
      checkpoint_json->'pendingProposalId' AS pending_proposal_id
      ,checkpoint_json->>'pendingBrowserSessionId' AS browser_session_id
      ,checkpoint_json->'activity' AS activity
      ,COALESCE(checkpoint_json #>> '{pendingCalls,0,function,name}', '') AS pending_operation
      ,(checkpoint_json->>'finalCandidate' IS NOT NULL AND status IN ('queued','running')) AS checking_answer
      ,COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', step.step_key, 'operation', step.operation, 'status', step.status,
          'startedAt', step.created_at, 'finishedAt', CASE WHEN step.status <> 'started' THEN step.updated_at END,
          'source', CASE step.result_json #>> '{result,source}' WHEN 'monday_live' THEN 'Monday.com' WHEN 'work_flow' THEN 'Work Flow' END,
          'target', CASE WHEN step.result_json #>> '{result,source}' IN ('monday_live','work_flow')
            THEN LEFT(step.result_json #>> '{result,board,name}', 160) END,
          'records', CASE
            WHEN jsonb_typeof(step.result_json #> '{result,matchCount}') = 'number' THEN (step.result_json #>> '{result,matchCount}')::int
            WHEN jsonb_typeof(step.result_json #> '{result,items}') = 'array' THEN jsonb_array_length(step.result_json #> '{result,items}')
            WHEN jsonb_typeof(step.result_json #> '{result,boards}') = 'array' THEN jsonb_array_length(step.result_json #> '{result,boards}')
          END,
          'countOnly', jsonb_typeof(step.result_json #> '{result,matchCount}') = 'number'
        ) ORDER BY step.created_at, step.step_key)
        FROM ai_agent_run_steps step WHERE step.run_id = run.id
      ), '[]'::jsonb) AS tool_activity
      ,CASE WHEN status = 'running' THEN checkpoint_json->>'liveAnswer'
        WHEN status = 'completed' THEN checkpoint_json->>'finalCandidate' END AS answer_text
      ,checkpoint_json->'reconciliation' AS reconciliation
    FROM ai_agent_runs run WHERE conversation_id=${conversationId} AND actor_user_id=${String(user.id)} ORDER BY created_at DESC LIMIT 50`;
  return rows.map(run => ({
    ...run,
    pending_label: operationMetadata(run.pending_operation)?.label,
    tool_activity: (run.tool_activity || []).map(step => {
      const metadata = operationMetadata(step.operation);
      return { ...step, label: metadata?.label, action: metadata?.action };
    }),
  }));
}

export async function publishAiRunAnswer({ runId, leaseToken, text }) {
  const sql = await getAiRuntimeSql();
  await sql`UPDATE ai_agent_runs SET checkpoint_json=jsonb_set(checkpoint_json,'{liveAnswer}',to_jsonb(${text}::text),true)
    WHERE id=${runId} AND status='running' AND lease_token=${leaseToken} AND lease_until>NOW()`;
}

export async function listAiRunContextMessages({ user, conversationId, runId }) {
  const chat = await getAiConversationForUser({ user, conversationId });
  if (!chat || !["owner", "read_write"].includes(chat.access || "owner")) throw Object.assign(new Error("Chat is not writable."), { status: 403 });
  const sql = await getAiRuntimeSql();
  // Include predecessor receipts even if they were published after this task
  // was enqueued. Never feed successor objectives into the current task.
  const rows = await sql`SELECT * FROM (
    SELECT m.* FROM ai_messages m
    JOIN ai_agent_runs current_run ON current_run.id=${runId} AND current_run.conversation_id=m.conversation_id
      AND current_run.actor_user_id=${String(user.id)}
    LEFT JOIN ai_agent_runs origin ON origin.conversation_id=m.conversation_id
      AND m.id IN ('user-run-'||origin.id,'assistant-run-'||origin.id)
    WHERE m.conversation_id=${conversationId} AND m.role IN ('user','assistant')
      AND (COALESCE(current_run.checkpoint_json->>'workspaceScope','workspace')='workspace'
        OR origin.checkpoint_json->>'workspaceScope'=current_run.checkpoint_json->>'workspaceScope'
        OR m.id=current_run.checkpoint_json->>'sourceMessageId')
      AND ((origin.id IS NOT NULL AND (origin.created_at,origin.id)<=(current_run.created_at,current_run.id))
        OR (origin.id IS NULL AND m.created_at<=current_run.created_at))
    ORDER BY m.created_at DESC,m.id DESC LIMIT 120
  ) history ORDER BY created_at ASC,id ASC`;
  return rows.map(mapAiMessage);
}

export async function controlAiRun({ user, conversationId, runId, action, instruction }) {
  const chat = await getAiConversationForUser({ user, conversationId });
  if (!chat || !["owner", "read_write"].includes(chat.access || "owner")) throw Object.assign(new Error("Chat is not writable."), { status: 403 });
  const target = { pause: "paused", resume: "queued", respond: "queued", cancel: "cancelled" }[action];
  if (!target) throw Object.assign(new Error("Unknown run action."), { status: 400 });
  const sql = await getAiRuntimeSql();
  const existing = await sql`SELECT status,revision,checkpoint_json FROM ai_agent_runs WHERE id=${runId} AND conversation_id=${conversationId} AND actor_user_id=${String(user.id)}`;
  if (!existing[0]) throw Object.assign(new Error("Run not found."), { status: 404 });
  try { assertRunTransition(existing[0].status, target); }
  catch (error) { throw Object.assign(error, { status: 409 }); }
  let checkpoint = existing[0].checkpoint_json || {};
  if (checkpoint.pendingBrowserSessionId && ["pause","cancel"].includes(action)) {
    const browser=await getBrowserSession(checkpoint.pendingBrowserSessionId);
    if(browser && String(browser.actorUserId)===String(user.id) && String(browser.metadata?.aiConversationId||"")===String(conversationId)){
      if(action==="cancel")await requestBrowserCancellation(browser.id,user.id);
      else if(["QUEUED","STARTING","RUNNING"].includes(browser.status))await setBrowserControlOwner({sessionId:browser.id,owner:"PAUSED",actorUserId:user.id});
    }
  }
  if (action === "resume") {
    checkpoint = recoverLegacyEstimateRejection(checkpoint);
    checkpoint = { ...checkpoint, error: null, noToolReviewCount: 0, lastReviewToolCalls: null, modelRetryAttempts: 0, outputLimitRetries: 0, lastModelFailure: null, unavailableModels: [] };
  }
  if (["resume","respond"].includes(action)) checkpoint = { ...checkpoint, imageRetryAfter: null, modelRetryAfter: null };
  if (action === "respond") {
    const content = String(instruction || "").trim();
    if (!content || content.length > 100000) throw Object.assign(new Error("Provide a response of 1–100000 characters."), { status: 400 });
    if (existing[0].status !== "waiting_for_user") throw Object.assign(new Error("This run is not waiting for a reply."), { status: 409 });
    const messages = [...(checkpoint.messages || [])];
    const pendingCalls = [...(checkpoint.pendingCalls || [])];
    if (checkpoint.reconciliation) {
      const uncertain = checkpoint.reconciliation;
      for (const call of pendingCalls) {
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(call.id === uncertain.stepKey ? {
          code: "AI_TOOL_WRITE_UNCERTAIN",
          message: "The operation may have executed. Its result is unverified; do not automatically repeat it.",
          operation: uncertain.operation,
        } : {
          code: "AI_TOOL_BATCH_INTERRUPTED",
          message: "This operation was not started because an earlier write needs reconciliation. Replan after investigating.",
        }) });
      }
      pendingCalls.length = 0;
      messages.push({ role: "system", content: "The previous write has an uncertain outcome. Investigate the authoritative record before any equivalent write. The employee's reply is context, not proof that the write succeeded or failed. Report what remains unverified." });
    }
    messages.push({ role: "user", content });
    checkpoint = { ...checkpoint, messages, pendingCalls, reconciliation: null, finalCandidate: null };
  }
  const rows = await sql`UPDATE ai_agent_runs SET status=${target},lease_token=NULL,lease_until=NULL,revision=revision+1,updated_at=NOW()
      ,checkpoint_json=${JSON.stringify(checkpoint)}::jsonb
    WHERE id=${runId} AND actor_user_id=${String(user.id)} AND revision=${existing[0].revision} RETURNING id,status,revision`;
  if (!rows[0]) throw Object.assign(new Error("Run changed while applying the action. Refresh and retry."), { status: 409 });
  return rows[0];
}

export async function enqueueAiRun({ user, conversationId, objective, mode = "assistant", attachments = [], workspaceScope = "workspace" }) {
  const chat = await getAiConversationForUser({ user, conversationId });
  if (!chat || !["owner", "read_write"].includes(chat.access || "owner")) throw Object.assign(new Error("Chat is not writable."), { status: 403 });
  if (!String(objective || "").trim()) throw new Error("A run objective is required.");
  if (!["assistant", "sales_expert", "bid"].includes(mode)) throw new Error("Unknown workflow mode.");
  const sql = await getAiRuntimeSql();
  const id = randomUUID();
  const photos = attachments.filter((item) => item?.type === "sales_before_photo" && item?.id).slice(0, 4);
  const documents = attachments.filter((item) => item?.type === "prompt_document" && item?.id).slice(0, 4).map((item) => ({ ...item, messageId: `user-run-${id}` }));
  const checkpoint = { workspaceScope, imageIds: photos.map((item) => String(item.id)) };
  // timedSqlClient returns ordinary promises, which cannot be batched by
  // Neon's transaction API. One statement also prevents partially queued work.
  const rows = await sql`WITH created AS (
    INSERT INTO ai_agent_runs(id,conversation_id,actor_user_id,mode,objective,checkpoint_json)
      VALUES(${id},${conversationId},${String(user.id)},${mode},${objective},${JSON.stringify(checkpoint)}::jsonb) RETURNING *
  ), message AS (
    INSERT INTO ai_messages(id,conversation_id,user_id,role,content,attachments_json)
      SELECT 'user-run-'||id,conversation_id,actor_user_id,'user',objective,${JSON.stringify([...photos,...documents])}::jsonb FROM created RETURNING id
  ), touched AS (
    UPDATE ai_conversations SET last_message_at=NOW(),updated_at=NOW()
      WHERE id IN (SELECT conversation_id FROM created) RETURNING id
  ) SELECT created.* FROM created
    JOIN message ON message.id='user-run-'||created.id
    JOIN touched ON touched.id=created.conversation_id`;
  return rows[0];
}

export async function steerAiRun({user,conversationId,instruction,attachments=[],workspaceScope="workspace"}){
  const chat=await getAiConversationForUser({user,conversationId});
  if(!chat||!["owner","read_write"].includes(chat.access||"owner"))throw Object.assign(new Error("Chat is not writable."),{status:403});
  const content=String(instruction||"").trim();
  if(!content||content.length>100000)throw Object.assign(new Error("Provide an instruction of 1–100000 characters."),{status:400});
  const photos=attachments.filter((item)=>item?.type==="sales_before_photo"&&item?.id).slice(0,4);
  const messageId=`user-followup-${randomUUID()}`;
  const documents=attachments.filter((item)=>item?.type==="prompt_document"&&item?.id).slice(0,4).map((item)=>({...item,messageId}));
  const sql=await getAiRuntimeSql();
  const rows=await sql`WITH target AS (
      SELECT r.id,r.status,r.checkpoint_json FROM ai_agent_runs r WHERE r.conversation_id=${conversationId}
        AND r.actor_user_id=${String(user.id)}
        AND r.status IN ('queued','running','waiting_for_user','waiting_for_approval','waiting_for_auth','waiting_for_browser','paused')
      ORDER BY r.created_at,r.id LIMIT 1 FOR UPDATE
    ), message AS (
      INSERT INTO ai_messages(id,conversation_id,user_id,role,content,attachments_json,parent_message_id)
      SELECT ${messageId},${conversationId},${String(user.id)},'user',${content},${JSON.stringify([...photos,...documents])}::jsonb,'user-run-'||target.id
      FROM target WHERE COALESCE(target.checkpoint_json->>'workspaceScope','workspace')=${workspaceScope} RETURNING id
    ), superseded AS (
      UPDATE ai_action_proposals p SET status='superseded'
      FROM target t,message WHERE t.status='waiting_for_approval'
        AND p.id=t.checkpoint_json->>'pendingProposalId' AND p.user_id=${String(user.id)}
        AND p.conversation_id=${conversationId} AND p.status='pending' AND p.branch_pruned_at IS NULL
      RETURNING p.id
    ), changed AS (
      UPDATE ai_agent_runs r SET status=CASE WHEN r.status='waiting_for_approval' AND EXISTS(SELECT 1 FROM superseded) THEN 'queued'
        WHEN r.status='paused' THEN 'queued'
        WHEN r.status='waiting_for_user'
          AND r.checkpoint_json->>'reconciliation' IS NULL THEN 'queued' ELSE r.status END,
        checkpoint_json=CASE WHEN r.status='waiting_for_approval' AND EXISTS(SELECT 1 FROM superseded)
          THEN (r.checkpoint_json-'pendingProposalId'-'imageRetryAfter'-'modelRetryAfter')||jsonb_build_object('supersededProposalId',(SELECT id FROM superseded))
          ELSE r.checkpoint_json-'imageRetryAfter'-'modelRetryAfter' END,
        revision=r.revision+1,updated_at=NOW()
      FROM target,message WHERE r.id=target.id RETURNING r.id,r.status,r.revision,r.mode,r.objective
    ), touched AS (
      UPDATE ai_conversations c SET last_message_at=NOW(),updated_at=NOW()
      FROM changed WHERE c.id=${conversationId} RETURNING c.id
    ) SELECT changed.*,message.id AS follow_up_message_id,(SELECT id FROM superseded) AS superseded_proposal_id FROM changed,message,touched
    UNION ALL
    SELECT id,status,NULL,NULL,NULL,NULL,NULL FROM target
      WHERE COALESCE(checkpoint_json->>'workspaceScope','workspace')<>${workspaceScope}`;
  if(rows[0] && !rows[0].follow_up_message_id) {
    throw Object.assign(new Error("Finish or stop the current task before switching sections."), { status: 409 });
  }
  if(rows[0]?.superseded_proposal_id)await recordAiAuditEvent({user,conversationId,eventType:'action_superseded',entityType:'ai_action_proposal',entityId:rows[0].superseded_proposal_id,afterPayload:{reason:'new_user_instruction',messageId}}).catch(()=>null);
  return rows[0]||null;
}

export async function listAiRunFollowUps({runId,afterMessageId="",limit=10}){
  const sql=await getAiRuntimeSql();
  return sql`SELECT m.id,m.content,m.attachments_json, m.created_at FROM ai_messages m
    WHERE m.parent_message_id='user-run-'||${runId} AND m.role='user'
      AND (${afterMessageId}='' OR m.id<>${afterMessageId})
      AND (${afterMessageId}='' OR (m.created_at,m.id)>(
        SELECT c.created_at,c.id FROM ai_messages c WHERE c.id=${afterMessageId}
      ))
    ORDER BY m.created_at,m.id LIMIT ${Math.max(1,Math.min(10,Number(limit)||10))}`;
}

export async function hasStartedPendingAiRunStep({runId,stepKeys=[]}){
  if(!stepKeys.length)return false;
  const sql=await getAiRuntimeSql();
  const rows=await sql`SELECT 1 FROM ai_agent_run_steps WHERE run_id=${runId}
    AND step_key=ANY(${stepKeys}::text[]) LIMIT 1`;
  return Boolean(rows[0]);
}

export async function recordAiRunPhotoAnalysis({runId,leaseToken,analysis,messageId=null}){
  const sql=await getAiRuntimeSql();
  const rows=await sql`UPDATE ai_messages m SET attachments_json=(
      SELECT COALESCE(jsonb_agg(item),'[]'::jsonb) FROM jsonb_array_elements(m.attachments_json) item
      WHERE item->>'type'<>'sales_photo_analysis'
    ) || jsonb_build_array(jsonb_build_object('type','sales_photo_analysis','text',${analysis})),updated_at=NOW()
    FROM ai_agent_runs r WHERE r.id=${runId}
      AND m.id=COALESCE(${messageId}::text,'user-run-'||r.id)
      AND (m.id='user-run-'||r.id OR m.parent_message_id='user-run-'||r.id)
      AND r.status='running' AND r.lease_token=${leaseToken} AND r.lease_until>NOW() RETURNING m.id`;
  if(!rows[0])throw Object.assign(new Error("Run lease expired before photo inspection could be saved."),{code:"AI_RUN_LEASE_LOST"});
}

// Atomic SKIP LOCKED claiming and unique lease tokens fence stale workers.
export async function claimAiRun({ leaseSeconds = 60, conversationId = null, actorId = null } = {}) {
  const sql = await getAiRuntimeSql();
  const seconds = Math.max(15, Math.min(300, Number(leaseSeconds) || 60));
  const token = randomUUID();
  const rows = await sql`WITH candidate AS (
      SELECT r.id FROM ai_agent_runs r WHERE (r.status='queued' OR (r.status='running' AND r.lease_until<NOW()))
      AND (r.checkpoint_json->>'imageRetryAfter' IS NULL OR (r.checkpoint_json->>'imageRetryAfter')::timestamptz<=NOW())
      AND (r.checkpoint_json->>'modelRetryAfter' IS NULL OR (r.checkpoint_json->>'modelRetryAfter')::timestamptz<=NOW())
      AND (${conversationId}::text IS NULL OR r.conversation_id=${conversationId})
      AND (${actorId}::text IS NULL OR r.actor_user_id=${actorId})
      AND NOT EXISTS (SELECT 1 FROM ai_agent_runs other WHERE other.conversation_id=r.conversation_id AND other.id<>r.id
        AND ((other.status='running' AND other.lease_until>=NOW()) OR (other.status IN ('queued','running','waiting_for_user','waiting_for_approval','waiting_for_auth','waiting_for_browser','paused') AND (other.created_at,other.id)<(r.created_at,r.id))))
      ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1
    ) UPDATE ai_agent_runs r SET status='running',checkpoint_json=r.checkpoint_json-'workingText'-'liveAnswer',lease_token=${token},lease_until=NOW()+${seconds}*INTERVAL '1 second',
      revision=revision+1,updated_at=NOW() FROM candidate WHERE r.id=candidate.id RETURNING r.*`;
  return rows[0] || null;
}

export async function checkpointAiRun({ runId, leaseToken, checkpoint, status = "running" }) {
  if (status !== "running") assertRunTransition("running", status);
  const sql = await getAiRuntimeSql();
  const release = status !== "running";
  const rows = await sql`WITH changed AS (UPDATE ai_agent_runs SET checkpoint_json=${JSON.stringify(checkpoint)}::jsonb,status=${status},
      lease_token=CASE WHEN ${release} THEN NULL ELSE lease_token END,
      lease_until=CASE WHEN ${release} THEN NULL ELSE NOW()+INTERVAL '300 seconds' END,
      revision=revision+1,updated_at=NOW()
    WHERE id=${runId} AND status='running' AND lease_token=${leaseToken} AND lease_until>NOW() RETURNING *),
    published AS (INSERT INTO ai_messages(id,conversation_id,user_id,role,content)
      SELECT 'assistant-run-'||id,conversation_id,actor_user_id,'assistant',COALESCE(checkpoint_json->>'finalCandidate','')
      FROM changed WHERE status='completed' ON CONFLICT(id) DO NOTHING RETURNING id)
    SELECT * FROM changed`;
  if (!rows[0]) throw Object.assign(new Error("Run lease expired or was superseded."), { code: "AI_RUN_LEASE_LOST" });
  return rows[0];
}
