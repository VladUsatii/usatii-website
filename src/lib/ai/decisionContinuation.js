const PROPOSAL_ARTIFACTS={
  customer_estimate:"estimate_save",
  customer_estimate_set:"estimate_save",
  customer_proposal:"proposal",
  customer_agreement:"agreement",
  customer_inspection:"inspection_export",
  customer_appointment:"appointment",
  customer_signature_request:"signature",
};

function completedSalesStepKeys(todo={}){
  return new Set((Array.isArray(todo?.steps)?todo.steps:[])
    .filter((step)=>["complete","not_applicable"].includes(step?.status))
    .map((step)=>String(step?.key||""))
    .filter(Boolean));
}

export function reconcileApprovedSalesTodo(state={},proposal={},customer={}){
  const progress=customer?.salesProgress;
  if(!customer?.id||!progress||typeof progress!=="object")return state;
  const previous=state?.salesTodo||{},before=completedSalesStepKeys(previous);
  const steps=(Array.isArray(progress.steps)?progress.steps:[]).map((step)=>({
    key:String(step?.key||"").slice(0,120),
    label:String(step?.label||"").slice(0,240),
    status:["complete","current","blocked","not_started","not_applicable"].includes(step?.status)?step.status:"not_started",
    evidence:String(step?.evidence||"").slice(0,1000),
  })).filter((step)=>step.key&&step.label);
  const newlyCompleted=steps.filter((step)=>["complete","not_applicable"].includes(step.status)&&!before.has(step.key));
  const current=steps.find((step)=>["current","blocked"].includes(step.status))||null;
  const refreshedAt=new Date().toISOString();
  const receipt=newlyCompleted.length?{
    proposalId:String(proposal?.id||""),
    actionType:String(proposal?.actionType||""),
    entityType:String(proposal?.entityType||""),
    customerId:String(customer.id),
    completedStepKeys:newlyCompleted.map((step)=>step.key),
    completedAt:refreshedAt,
  }:null;
  return {
    ...state,
    selectedCustomer:{...(state?.selectedCustomer||{}),id:String(customer.id),name:String(customer.name||state?.selectedCustomer?.name||""),jobName:String(customer.jobName||state?.selectedCustomer?.jobName||"")},
    salesTodo:{
      customerId:String(customer.id),
      customerName:String(customer.name||"").slice(0,180),
      jobName:String(customer.jobName||"").slice(0,180),
      steps,
      current,
      complete:Boolean(progress.complete),
      facts:progress.facts&&typeof progress.facts==="object"?progress.facts:{},
      refreshedAt,
    },
    salesAtomicWriteHistory:receipt
      ?[...(Array.isArray(state?.salesAtomicWriteHistory)?state.salesAtomicWriteHistory:[]),receipt].slice(-100)
      :state?.salesAtomicWriteHistory||[],
  };
}

export function proposalArtifact(proposal={}){
  return PROPOSAL_ARTIFACTS[String(proposal.entityType||"")]||"";
}

export function pendingSalesDeliverables(state={}){
  if(state?.salesTodo?.customerId&&state.salesTodo.complete!==true)return ["sales_cycle"];
  const pipeline=state?.salesPipeline;
  if(pipeline?.plan){
    const pending=[];
    if(pipeline.artifacts?.customerCreate==="executed"&&pipeline.plan.operations?.some((item)=>item.kind==="build_estimate_set")&&pipeline.artifacts?.estimatePreview!=="prepared")pending.push("estimate");
    if(pipeline.plan.saveRequested&&pipeline.artifacts?.estimateSave!=="executed")pending.push("estimate_save");
    for(const operation of pipeline.plan.operations||[]){
      if(["resolve_customer","create_customer","build_estimate_set","save_estimate_set"].includes(operation.kind))continue;
      if(!(pipeline.completedOperationKeys||[]).includes(operation.key))pending.push(operation.key);
    }
    if(!pending.length&&pipeline.customer?.id&&state?.salesTodo?.customerId!==pipeline.customer.id)pending.push("sales_cycle");
    return [...new Set(pending)];
  }
  const intent=state?.salesIntent||{},requested=Array.isArray(intent.requestedArtifacts)?intent.requestedArtifacts:[];
  const pending=requested.filter((artifact)=>!intent.fulfilledArtifacts?.[artifact]);
  return pending;
}

export function applyApprovedSalesExecution(state={},proposal={},result={}){
  const pipeline=state?.salesPipeline;
  if(!pipeline)return state;
  const approvedPendingProposal=Boolean(
    pipeline.pendingConfirmation?.proposalId
    && String(pipeline.pendingConfirmation.proposalId)===String(proposal?.id||"")
  );
  const next={...pipeline,customer:{...pipeline.customer},artifacts:{...pipeline.artifacts},execution:{...pipeline.execution},pendingConfirmation:approvedPendingProposal?null:pipeline.pendingConfirmation,status:approvedPendingProposal?"continuing":pipeline.status};
  if(approvedPendingProposal&&pipeline.pendingConfirmation?.operationKey)next.completedOperationKeys=[...new Set([...(next.completedOperationKeys||[]),pipeline.pendingConfirmation.operationKey])];
  const entityType=String(proposal?.entityType||"");
  const customerId=String(result?.customerId||result?.customer?.id||proposal?.proposedPayload?.customerId||"");
  if(entityType==="customer"&&approvedPendingProposal){
    next.customer={status:"resolved",id:customerId,resolutionBasis:["approved_customer_create"],pendingChoices:[]};
    next.artifacts.customerCreate="executed";
    next.completedOperationKeys=[...new Set([...(next.completedOperationKeys||[]),"customer.create"])];
  }
  if(entityType==="customer_estimate_set"&&approvedPendingProposal){
    next.artifacts.estimateSave="executed";next.completedOperationKeys=[...new Set([...(next.completedOperationKeys||[]),"estimate.save"])];next.status="completed";
  }
  return {...state,salesPipeline:next,selectedCustomer:next.customer.id?{...(state.selectedCustomer||{}),id:next.customer.id}:state.selectedCustomer,pendingCustomerChoices:[],customerResolutionStatus:next.customer.status};
}

export function salesStateAfterProposalDecision(state={},proposal={},decision="approved"){
  if(decision!=="rejected")return state;
  if(state?.salesPipeline){
    const pipeline={...state.salesPipeline,artifacts:{...state.salesPipeline.artifacts},pendingConfirmation:null,status:"active"};
    if(proposal.entityType==="customer")pipeline.artifacts.customerCreate="rejected";
    if(proposal.entityType==="customer_estimate_set")pipeline.artifacts.estimateSave="rejected";
    return {...state,salesPipeline:pipeline};
  }
  const artifact=proposalArtifact(proposal);
  if(!artifact)return state;
  const intent=state?.salesIntent||{},fulfilledArtifacts={...(intent.fulfilledArtifacts||{})};
  delete fulfilledArtifacts[artifact];
  if(artifact==="estimate_save")delete fulfilledArtifacts.estimate;
  return {...state,salesIntent:{...intent,fulfilledArtifacts}};
}

export function buildDecisionContinuation({decision,proposal,customerId="",pendingDeliverables=[],note=""}={}){
  const approved=decision==="approved";
  return [
    "Resume the existing Sales Expert workflow after exactly one CRU(A)D decision.",
    `Decision: ${approved?"approved and executed":"rejected without execution"}.`,
    `Operation: ${String(proposal?.actionType||"change")} ${String(proposal?.entityType||"object")}.`,
    customerId?`Affected Customer record for tool calls: ${customerId}.`:"",
    note?`Decision note: ${String(note).slice(0,1000)}.`:"",
    `Pending requested deliverables: ${pendingDeliverables.join(", ")||"none"}.`,
    "The conversation context contains the authoritative checklist refreshed after this successful write. Use its first incomplete item as the current sales step. Read the affected Customer once when fresh record details are needed, then perform only that earliest pending item.",
    approved
      ?"Treat the executed atomic operation and every checklist item that its saved Customer artifact proves as complete. Never propose it again, repeat its discovery, or skip past the first incomplete checklist item."
      :"Do not repeat the rejected proposal unchanged. Revise the same pending atomic task only when the decision note or existing facts support a concrete alternative; otherwise report the rejection concisely and stop.",
    "Produce at most one atomic sales result or one CRU(A)D write. Do not create a synthetic user message, restart the sale, explore unrelated capabilities, or ask for information already supplied.",
  ].filter(Boolean).join("\n");
}
