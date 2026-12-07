function cleanText(value,limit=500){
  return String(value||"").trim().slice(0,limit);
}

export function compactSalesTodo(customer={}){
  const progress=customer?.salesProgress&&typeof customer.salesProgress==="object"?customer.salesProgress:{};
  const steps=(Array.isArray(progress.steps)?progress.steps:[]).slice(0,30).map((step)=>({
    key:cleanText(step?.key,120),
    label:cleanText(step?.label,240),
    status:["complete","current","blocked","not_started","not_applicable"].includes(step?.status)?step.status:"not_started",
    evidence:cleanText(step?.evidence,1000),
  })).filter((step)=>step.key&&step.label);
  const current=steps.find((step)=>step.status==="current"||step.status==="blocked")||null;
  return {
    customerId:cleanText(customer?.id,160),
    customerName:cleanText(customer?.name,180),
    jobName:cleanText(customer?.jobName,180),
    steps,
    current,
    complete:Boolean(progress.complete),
    facts:progress.facts&&typeof progress.facts==="object"?progress.facts:{},
    refreshedAt:new Date().toISOString(),
  };
}

export function withSalesTodo(rootState={},customer={}){
  const todo=compactSalesTodo(customer);
  return {...(rootState||{}),salesTodo:todo};
}

export function normalizeSalesPipelineState(existingState={}){
  const root=existingState&&typeof existingState==="object"&&!Array.isArray(existingState)?existingState:{};
  const prior=root.salesPipeline&&typeof root.salesPipeline==="object"?root.salesPipeline:{};
  const selected=prior.customer?.id?prior.customer:root.selectedCustomer;
  const choices=Array.isArray(prior.customer?.pendingChoices)?prior.customer.pendingChoices:Array.isArray(root.pendingCustomerChoices)?root.pendingCustomerChoices:[];
  const requested=Array.isArray(root.salesIntent?.requestedArtifacts)?root.salesIntent.requestedArtifacts:[];
  const fulfilled=root.salesIntent?.fulfilledArtifacts||{};
  const preview=fulfilled.estimate?"prepared":"not_started";
  const save=requested.includes("estimate_save")?(fulfilled.estimate_save?"executed":"not_requested"):"not_requested";
  return {
    version:2,
    requestId:cleanText(prior.requestId,160),
    status:["active","waiting_for_customer_choice","waiting_for_confirmation","continuing","completed","cancel_requested","cancelled","failed"].includes(prior.status)?prior.status:"active",
    plan:prior.plan||null,
    planHash:cleanText(prior.planHash,160),
    sourceMessageId:cleanText(prior.sourceMessageId,160),
    sourceRequest:cleanText(prior.sourceRequest,10000),
    createdAt:prior.createdAt||null,revisedAt:prior.revisedAt||null,
    customer:{
      status:["unknown","resolved","ambiguous","not_found"].includes(prior.customer?.status)?prior.customer.status:(selected?.id?"resolved":choices.length>1?"ambiguous":"unknown"),
      id:cleanText(selected?.id,160),resolutionBasis:prior.customer?.resolutionBasis||"",
      pendingChoices:choices.slice(0,10),
    },
    artifacts:{
      estimatePreview:prior.artifacts?.estimatePreview||preview,
      estimateSave:prior.artifacts?.estimateSave||save,
      customerCreate:prior.artifacts?.customerCreate||"not_started",
    },
    completedOperationKeys:Array.isArray(prior.completedOperationKeys)?prior.completedOperationKeys:[],
    pendingConfirmation:prior.pendingConfirmation||null,
    execution:{
      toolFingerprints:Array.isArray(prior.execution?.toolFingerprints)?prior.execution.toolFingerprints:[],
      lastPhase:prior.execution?.lastPhase||"planned",lastError:prior.execution?.lastError||null,
      modelCallCount:Number(prior.execution?.modelCallCount||0),toolOperationCount:Number(prior.execution?.toolOperationCount||0),duplicateOperationBlockCount:Number(prior.execution?.duplicateOperationBlockCount||0),
    },
  };
}

export function withSalesPipelineState(rootState={},pipeline={}){
  const state={...(rootState||{}),salesPipeline:pipeline};
  state.selectedCustomer=pipeline.customer?.id?{...(rootState.selectedCustomer||{}),id:pipeline.customer.id}:null;
  state.pendingCustomerChoices=pipeline.customer?.pendingChoices||[];
  state.customerResolutionStatus=pipeline.customer?.status||"unknown";
  if(pipeline.plan){
    const requested=[];
    if(pipeline.plan.operations?.some((item)=>item.kind==="build_estimate_set"))requested.push("estimate");
    if(pipeline.plan.saveRequested||pipeline.plan.operations?.some((item)=>item.kind==="save_estimate_set"))requested.push("estimate_save");
    const fulfilledArtifacts={...(rootState.salesIntent?.fulfilledArtifacts||{})};
    if(["prepared","pending_confirmation","executed"].includes(pipeline.artifacts?.estimatePreview))fulfilledArtifacts.estimate=pipeline.revisedAt||new Date().toISOString();
    if(pipeline.artifacts?.estimateSave==="executed")fulfilledArtifacts.estimate_save=pipeline.revisedAt||new Date().toISOString();else delete fulfilledArtifacts.estimate_save;
    state.salesIntent={...(rootState.salesIntent||{}),requestedArtifacts:requested,fulfilledArtifacts,estimatePresentation:requested.includes("estimate")?"good_better_best":rootState.salesIntent?.estimatePresentation,budget:pipeline.plan.project?.budget||rootState.salesIntent?.budget,assumptionPolicy:"continue_with_labeled_assumptions",updatedAt:pipeline.revisedAt||new Date().toISOString()};
  }
  return state;
}

function selectedIndex(value=""){
  const text=cleanText(value,200);
  const numeric=/^(?:option\s*)?(\d{1,2})(?:\s*[.)\-:]|\s|$)/i.exec(text);
  if(numeric)return Math.max(0,Number(numeric[1])-1);
  const ordinal=/^(first|second|third|fourth|fifth)(?:\s+(?:one|option|choice))?/i.exec(text);
  return ordinal?({first:0,second:1,third:2,fourth:3,fifth:4}[ordinal[1].toLowerCase()]??-1):-1;
}

const ARTIFACT_PATTERNS=[
  ["estimate_save",/\b(?:save|add|attach|file|record)\b[^.!?\n]{0,60}\bestimates?\b|\bestimates?\b[^.!?\n]{0,60}\b(?:save|add|attach|file|customer\s+record)\b|\bcreate\b[^.!?\n]{0,40}\bestimate\s+record\b/i],
  ["estimate",/\b(?:estimates?|quotes?|pricing|price\s+out)\b/i],
  ["proposal",/\bproposal\b/i],
  ["agreement",/\b(?:agreement|contract)\b/i],
  ["inspection_export",/\b(?:export|save|add|create)\b[^.!?\n]{0,50}\binspection\b/i],
  ["inspection",/\binspection(?:s)?\b/i],
  ["appointment",/\b(?:appointment|schedule|consultation|meeting)\b/i],
  ["signature",/\b(?:signature|signing|signed\s+copy)\b/i],
];

function requestedArtifacts(value=""){
  const found=ARTIFACT_PATTERNS.filter(([,pattern])=>String(value).split(/(?<=[.!?])\s+|\n+/).some((segment)=>{
    const match=pattern.exec(segment);
    if(!match)return false;
    return !/\b(?:no|not|without|skip|don['’]?t|do not)\b[^.!?]{0,30}$/i.test(segment.slice(0,match.index));
  })).map(([artifact])=>artifact);
  return found.filter((artifact)=>!(artifact==="estimate"&&found.includes("estimate_save"))&&!(artifact==="inspection"&&found.includes("inspection_export")));
}

function parseBudget(value=""){
  const match=/\$\s*([\d,.]+)\s*(k)?\s*(?:-|–|—|to)\s*\$?\s*([\d,.]+)\s*(k)?/i.exec(value);
  if(!match)return null;
  const amount=(raw,k)=>Number(String(raw).replaceAll(",",""))*(k?1000:1);
  const minimum=amount(match[1],match[2]),maximum=amount(match[3],match[4]);
  if(!Number.isFinite(minimum)||!Number.isFinite(maximum)||minimum<0||maximum<minimum)return null;
  return {minimum,maximum};
}

export function updateSalesConversationIntent(state={},latestUserMessage=""){
  const current=state&&typeof state==="object"&&!Array.isArray(state)?state:{};
  const message=cleanText(latestUserMessage,10000),existing=current.salesIntent&&typeof current.salesIntent==="object"?current.salesIntent:{};
  let artifacts=requestedArtifacts(message);
  const budget=parseBudget(message);
  const estimateRequested=artifacts.includes("estimate")||artifacts.includes("estimate_save");
  const tiered=estimateRequested||/\b(?:good\s*(?:\/|,|\bor\b)\s*better\s*(?:\/|,|\bor\b)\s*best|(?:three|3)[ -]?tier)\b/i.test(message);
  const autonomous=/\b(?:use (?:your|best) judgment|do your best|no (?:more )?(?:clarifying )?questions|don't ask|do not ask)\b/i.test(message);
  const catalogOnly=/\b(?:materials?|products?|brands?)\s+(?:that\s+)?(?:we|you)\s+(?:offer|carry|sell)|\b(?:our|your)\s+(?:catalog|materials?|products?)\b/i.test(message);
  if(!artifacts.length&&!budget&&!tiered&&!autonomous&&!catalogOnly)return current;
  const fulfilledArtifacts={...(existing.fulfilledArtifacts||{})};
  for(const artifact of artifacts)delete fulfilledArtifacts[artifact];
  return {
    ...current,
    salesIntent:{
      ...existing,
      requestedArtifacts:[...new Set([...(existing.requestedArtifacts||[]),...artifacts])],
      fulfilledArtifacts,
      ...(budget?{budget}:{}),
      ...(tiered?{estimatePresentation:"good_better_best"}:{}),
      ...(estimateRequested||autonomous?{assumptionPolicy:"continue_with_labeled_assumptions"}:{}),
      ...(catalogOnly?{catalogPolicy:"catalog_only"}:{}),
      updatedAt:new Date().toISOString(),
    },
  };
}

export function resolveSalesConversationSelection(state={},latestUserMessage=""){
  const current=state&&typeof state==="object"&&!Array.isArray(state)?state:{};
  const choices=Array.isArray(current.pendingCustomerChoices)?current.pendingCustomerChoices:[];
  if(!choices.length)return current;
  const index=selectedIndex(latestUserMessage);
  if(index<0||!choices[index])return current;
  const selected=choices[index];
  return {
    ...current,
    selectedCustomer:{id:cleanText(selected.id,160),name:cleanText(selected.name,180),jobName:cleanText(selected.jobName,180),selectedAt:new Date().toISOString()},
    pendingCustomerChoices:[],
    resolvedChoice:{index:index+1,label:cleanText(selected.name||selected.jobName,180)},
  };
}

export function updateSalesConversationStateFromTool(state={},toolName="",result={}){
  const current=state&&typeof state==="object"&&!Array.isArray(state)?state:{};
  if(toolName==="search_sales_customers"){
    const customers=Array.isArray(result?.customers)?result.customers:[];
    if(customers.length>1){
      return {...current,pendingCustomerChoices:customers.slice(0,10).map((customer)=>({
        id:cleanText(customer.id,160),
        name:cleanText(customer.name,180),
        jobName:cleanText(customer.jobName,180),
        jobType:cleanText(customer.jobType,80),
        address:cleanText(customer.address,300),
        status:cleanText(customer.status,80),
      }))};
    }
    return {...current,selectedCustomer:null,pendingCustomerChoices:[],customerResolutionStatus:customers.length===1?"resolved":"not_found"};
  }
  if(toolName==="resolve_sales_customer"){
    const resolution=result?.resolution||{},customer=result?.customer;
    if(resolution.status==="resolved"&&customer?.id)return {...current,selectedCustomer:{id:cleanText(customer.id,160),name:cleanText(customer.name,180),jobName:cleanText(customer.jobName,180)},pendingCustomerChoices:[],customerResolutionStatus:"resolved"};
    if(resolution.status==="ambiguous")return {...current,selectedCustomer:null,pendingCustomerChoices:Array.isArray(result.choices)?result.choices.slice(0,10):[],customerResolutionStatus:"ambiguous"};
    return {...current,selectedCustomer:null,pendingCustomerChoices:[],customerResolutionStatus:"not_found"};
  }
  if(toolName==="read_sales_customer"&&result?.customer?.id){
    const customer=result.customer;
    return {
      ...current,
      salesTodo:compactSalesTodo(customer),
      selectedCustomer:{
        id:cleanText(customer.id,160),
        name:cleanText(customer.name,180),
        jobName:cleanText(customer.jobName,180),
        jobType:cleanText(customer.jobType,80),
        email:cleanText(customer.email,320),
        phone:cleanText(customer.phone,80),
        selectedAt:new Date().toISOString(),
      },
      pendingCustomerChoices:[],
      resolvedChoice:null,
    };
  }
  const artifactByTool={
    calculate_estimate_draft:"estimate",
    propose_customer_estimate:"estimate_save",
    propose_customer_estimate_set:"estimate_save",
    propose_customer_proposal:"proposal",
    propose_customer_agreement:"agreement",
    assess_customer_inspection_needs:"inspection",
    propose_customer_inspection:"inspection",
    propose_customer_appointment:"appointment",
    propose_customer_appointment_update:"appointment",
    propose_customer_signature_request:"signature",
  };
  const artifact=artifactByTool[toolName];
  if(artifact){
    const intent=current.salesIntent&&typeof current.salesIntent==="object"?current.salesIntent:{};
    const fulfilledArtifacts={...(intent.fulfilledArtifacts||{}),[artifact]:new Date().toISOString()};
    if(["propose_customer_estimate","propose_customer_estimate_set"].includes(toolName))fulfilledArtifacts.estimate=fulfilledArtifacts[artifact];
    if(toolName==="propose_customer_inspection")fulfilledArtifacts.inspection_export=fulfilledArtifacts[artifact];
    return {...current,salesIntent:{...intent,fulfilledArtifacts}};
  }
  return current;
}

export function salesConversationStateContext(state={}){
  const selected=state?.selectedCustomer;
  const choices=Array.isArray(state?.pendingCustomerChoices)?state.pendingCustomerChoices:[];
  const parts=[];
  if(selected?.id)parts.push(`Authoritative selected Customer: ${selected.name||"Customer"} (${selected.jobName||"job"}). Internal record id for tool calls only: ${selected.id}. Do not expose the id in prose.`);
  if(choices.length)parts.push(`Pending Customer choices:\n${choices.map((choice,index)=>`${index+1}. ${choice.name} — ${choice.jobName||choice.jobType||choice.address||"saved Customer"}`).join("\n")}`);
  if(state?.resolvedChoice)parts.push(`The user's latest numbered reply already resolved choice ${state.resolvedChoice.index}: ${state.resolvedChoice.label}. Read and use that Customer now; never ask for the selection again.`);
  const intent=state?.salesIntent;
  if(intent?.requestedArtifacts?.length){
    const pending=intent.requestedArtifacts.filter((artifact)=>!intent.fulfilledArtifacts?.[artifact]);
    const details=[pending.length?`Requested deliverables still governing this conversation: ${pending.join(", ")}.`:`Previously requested deliverables are fulfilled: ${intent.requestedArtifacts.join(", ")}.`];
    if(intent.estimatePresentation==="good_better_best")details.push("Estimate presentation: three complete comparable packages.");
    if(intent.budget)details.push(`Stated budget range: ${intent.budget.minimum} to ${intent.budget.maximum}.`);
    if(intent.assumptionPolicy==="continue_with_labeled_assumptions")details.push("The salesperson authorized conservative labeled assumptions instead of ordinary clarification questions.");
    if(intent.catalogPolicy==="catalog_only")details.push("Use configured Estimator Catalog products for every priced estimate line because the salesperson requested materials USATII offers. Do not substitute invented generic pricing.");
    parts.push(details.join(" "));
  }
  const todo=state?.salesTodo;
  if(todo?.customerId){
    const lines=(todo.steps||[]).map((step)=>`${step.status==="complete"?"✓":step.status==="not_applicable"?"—":step.status==="current"?"→":"○"} ${step.label}${step.evidence?` — ${step.evidence}`:""}`);
    parts.push([
      `Authoritative sales-cycle TODO for ${todo.customerName||"the selected Customer"}${todo.jobName?` (${todo.jobName})`:""}:`,
      ...lines,
      todo.current?`Current step: ${todo.current.label}.`:"The recorded sales cycle is complete.",
    ].join("\n"));
  }
  return parts.join("\n\n");
}
