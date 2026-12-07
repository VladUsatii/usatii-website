import {parseSalesUiEnvelope} from "@/lib/ai/salesUiContract";

const FILLER=/^(?:okay|ok(?:ay)?|i understand|i(?:'|’)ve analyzed|here(?:'|’)s what i(?:'|’)ve gathered|here are the details(?: we have)?)[,.:!\s-]*/i;
const INTERNAL_ID=/\s*\((?:customer\s+)?id\s*[:#]?\s*[^)]+\)|\b(?:customer\s+)?id\s*[:#]?\s*[A-Za-z0-9_-]+/gi;
const UI_MARKER=/\[\[ui:(tool-\d+)\]\]/gi;
const META_DELIBERATION=/\b(?:we|i)\s+must\s+(?:output|return|include|reference|show|not\s+claim)|\b(?:developer|system)\s+instruction\b|\btool card\s+tool-\d+\b|\b(?:existing\s+)?fenced\s+sales-ui\b|\bso we should (?:state|write|say|output)\b|\bensure no other content\b|\bthe developer (?:said|asked|instructed)\b/i;
const IMPLEMENTATION_LEAK=/```(?:json|javascript|js|typescript|ts|jsx|tsx|python|py|bash|sh|sql|html|xml|yaml|yml)?(?:\s|$)|^\s*[\[{]\s*(?:\n\s*)?"[^"]+"\s*:|^\s*(?:system|developer|assistant|tool)(?:\s+prompt|\s+message|\s+instruction)?\s*:|^\s*(?:function|const|let|var|class|import|export)\s+\w+|^\s*<\/?(?:system|developer|assistant|tool|instructions?)\b/im;

function text(value,limit=20000){
  return String(value||"").trim().slice(0,limit);
}

function uniqueParagraphs(value=""){
  const seen=new Set(),tokenSets=[];
  return text(value).split(/\n{2,}/).filter((paragraph)=>{
    const key=paragraph.toLowerCase().replace(/\W+/g," ").trim();
    if(!key||seen.has(key))return false;
    const tokens=new Set(key.split(/\s+/).filter((token)=>token.length>2));
    const nearDuplicate=tokens.size>=8&&tokenSets.some((prior)=>{
      const shared=[...tokens].filter((token)=>prior.has(token)).length;
      return shared/Math.min(tokens.size,prior.size)>=0.78;
    });
    if(nearDuplicate)return false;
    seen.add(key);
    tokenSets.push(tokens);
    return true;
  }).join("\n\n");
}

function removeStandaloneJson(value=""){
  const source=String(value||"");
  let output="",cursor=0;
  for(let start=0;start<source.length;start+=1){
    if(!["{","["].includes(source[start])||!/(?:^|\n)\s*$/.test(source.slice(cursor,start)))continue;
    const stack=[],opening=source[start];
    let quoted=false,escaped=false,end=-1;
    for(let index=start;index<source.length;index+=1){
      const char=source[index];
      if(quoted){
        if(escaped)escaped=false;
        else if(char==="\\")escaped=true;
        else if(char==='"')quoted=false;
        continue;
      }
      if(char==='"'){quoted=true;continue;}
      if(char==="{"||char==="[")stack.push(char);
      else if(char==="}"||char==="]"){
        const expected=char==="}"?"{":"[";
        if(stack.pop()!==expected)break;
        if(!stack.length){end=index+1;break;}
      }
    }
    if(end<0)continue;
    const candidate=source.slice(start,end);
    try{
      JSON.parse(candidate);
      output+=source.slice(cursor,start);
      cursor=end;
      start=end-1;
    }catch{}
  }
  return output+source.slice(cursor);
}

export function sanitizeSalesProse(value=""){
  const parsed=parseSalesUiEnvelope(value);
  return uniqueParagraphs(removeStandaloneJson(parsed.text
    .replace(/```sales-ui\b[\s\S]*?(?:```|$)/gi,"")
    .replace(/```[^\n]*\n?[\s\S]*?(?:```|$)/g,"")
    .replace(/^(?:system(?: prompt)?|developer(?: prompt)?|tool|internal (?:instruction|prompt))\s*:\s*.*$/gim,"")
    .replace(FILLER,"")
    .replace(INTERNAL_ID,"")
    .replace(/[ \t]+\n/g,"\n")
    .trim())).split(/\n{2,}/).filter((paragraph)=>!META_DELIBERATION.test(paragraph)&&!IMPLEMENTATION_LEAK.test(paragraph)).join("\n\n").trim();
}

export function enforceSalesResponseValidation(value="",executions=[]){
  let clean=sanitizeSalesProse(value);
  const pending=(executions||[]).some((execution)=>execution?.result?.proposal?.status==="pending");
  clean=clean.split(/\n{2,}/).filter((paragraph)=>{
    if(/\b(?:already passed|has passed|is in the past)\b/i.test(paragraph))return false;
    const completionClaim=/\b(?:successfully\s+)?(?:created|scheduled|updated|deleted)\b/i.test(paragraph)||/\b(?:successfully\s+)?saved\b(?!\s+(?:customer|record|job|project|details|file))/i.test(paragraph);
    if(pending&&completionClaim&&!/\b(?:not|isn(?:'|’)t|wasn(?:'|’)t|will be|after approval|ready to)\b/i.test(paragraph))return false;
    if(structuredFactMatches(paragraph,executions).length>=2)return false;
    return true;
  }).join("\n\n").trim();
  return clean;
}

function proposalBlock(execution){
  const proposal=execution?.result?.proposal;
  return proposal?.id?{type:"proposal",ref:execution.ref,proposalId:String(proposal.id),data:proposal}:null;
}

function executionBlock(execution){
  const result=execution?.result||{},name=String(execution?.name||"");
  const proposal=proposalBlock(execution);
  if(proposal)return proposal;
  if(name==="read_sales_customer"&&result.customer){
    const customer=result.customer;
    return {type:"customer",ref:execution.ref,data:{
      id:text(customer.id,160),name:text(customer.name,180),jobName:text(customer.jobName,180),jobType:text(customer.jobType,80),
      email:text(customer.email,320),phone:text(customer.phone,80),address:text(customer.address,500),status:text(customer.status,80),
      assignee:text(customer.assignee,180),responsibleEmployee:customer.responsibleEmployee||null,
      recordHref:result.sources?.find((source)=>source.type==="customer")?.href||"",
    }};
  }
  if(name==="resolve_sales_customer"&&result.resolution?.status==="resolved"&&result.customer){
    const customer=result.customer;
    return {type:"customer",ref:execution.ref,data:{id:text(customer.id,160),name:text(customer.name,180),jobName:text(customer.jobName,180),jobType:text(customer.jobType,80),email:text(customer.email,320),phone:text(customer.phone,80),address:text(customer.address,500),status:text(customer.status,80),assignee:text(customer.assignee,180),responsibleEmployee:customer.responsibleEmployee||null,recordHref:result.sources?.find((source)=>source.type==="customer")?.href||""}};
  }
  if(name==="resolve_sales_customer"&&result.resolution?.status==="ambiguous"){
    return {type:"customer_choices",ref:execution.ref,data:(result.choices||[]).slice(0,10).map((customer,index)=>({index:index+1,id:text(customer.id,160),name:text(customer.name,180),jobName:text(customer.jobName,180),jobType:text(customer.jobType,80),address:text(customer.address,500),status:text(customer.status,80)}))};
  }
  if(name==="search_sales_customers"&&Array.isArray(result.customers)&&result.customers.length>1){
    return {type:"customer_choices",ref:execution.ref,data:result.customers.slice(0,10).map((customer,index)=>({
      index:index+1,id:text(customer.id,160),name:text(customer.name,180),jobName:text(customer.jobName,180),jobType:text(customer.jobType,80),address:text(customer.address,500),status:text(customer.status,80),
    }))};
  }
  if(name==="calculate_estimate_draft"&&result.estimate)return {type:"estimate",ref:execution.ref,data:result.estimate};
  if(name==="calculate_estimate_set_draft"&&Array.isArray(result.estimates))return {type:"estimate_set",ref:execution.ref,data:{packageSetId:result.packageSetId,estimates:result.estimates}};
  if(name==="get_customer_property_map"&&result.embedUrl)return {type:"map",ref:execution.ref,data:result};
  if(name==="get_customer_measure_link"&&result.universalLink)return {type:"mobile_action",ref:execution.ref,data:result};
  if(name==="search_measurements"&&Array.isArray(result.measurements)&&result.measurements.length){
    return {type:"measurement_choices",ref:execution.ref,data:result.measurements.slice(0,12)};
  }
  if(name==="read_measurement"&&result.measurement){
    return {type:"measurement",ref:execution.ref,data:result.measurement};
  }
  if(name==="configure_estimator_product"&&result.product){
    return {type:"configured_product",ref:execution.ref,data:result};
  }
  if(name==="assess_customer_inspection_needs"&&Array.isArray(result.items)){
    return {type:"inspection_needs",ref:execution.ref,data:result};
  }
  if(["navigate_estimator_catalog","list_estimator_categories","browse_estimator_category","search_estimator_catalog"].includes(name)){
    return null;
  }
  return null;
}

function inferredInput(parsedData,hasCustomerChoices){
  const outcome=parsedData?.outcome;
  if(!outcome||outcome.status!=="needs_input"||!outcome.prompt||hasCustomerChoices)return null;
  const kind=outcome.type==="appointment"?"appointment":"text";
  return {type:"input",kind,prompt:text(outcome.prompt,1000),label:text(outcome.label,240)};
}

const AUTO_APPEND_BLOCKS=new Set(["proposal","customer_choices","customer","measurement","estimate_set","estimate","map","mobile_action","configured_product","inspection_needs"]);
const BLOCK_PRIORITY={text:10,customer_choices:20,customer:30,measurement:40,configured_product:45,estimate_set:50,estimate:50,proposal:60,map:70,mobile_action:80,input:90};

function removePromptDuplicate(markdown="",prompt=""){
  const promptTokens=new Set(String(prompt).toLowerCase().match(/[a-z0-9]+/g)?.filter((token)=>token.length>3)||[]);
  if(!promptTokens.size)return markdown;
  return String(markdown).split(/\n{2,}/).filter((paragraph)=>{
    const tokens=new Set(paragraph.toLowerCase().match(/[a-z0-9]+/g)?.filter((token)=>token.length>3)||[]);
    if(!tokens.size)return true;
    const shared=[...promptTokens].filter((token)=>tokens.has(token)).length;
    return shared/Math.min(promptTokens.size,tokens.size)<0.6;
  }).join("\n\n").trim();
}

export function buildSalesResponseBlocks({rawContent="",executions=[],nextSalesStep=null}={}){
  const parsed=parseSalesUiEnvelope(rawContent),clean=enforceSalesResponseValidation(rawContent,executions);
  const byRef=new Map((executions||[]).map((execution)=>[execution.ref,executionBlock(execution)]).filter(([,block])=>block));
  const blocks=[],used=new Set();
  let cursor=0,match;
  UI_MARKER.lastIndex=0;
  while((match=UI_MARKER.exec(clean))){
    const prose=clean.slice(cursor,match.index).trim();
    if(prose)blocks.push({type:"text",markdown:prose});
    const block=byRef.get(match[1]);
    if(block){blocks.push(block);used.add(match[1]);}
    cursor=match.index+match[0].length;
  }
  const tail=clean.slice(cursor).trim();
  if(tail)blocks.push({type:"text",markdown:tail});
  if(!blocks.length&&clean)blocks.push({type:"text",markdown:clean});
  const unplaced=[...byRef].filter(([ref,block])=>!used.has(ref)&&AUTO_APPEND_BLOCKS.has(block.type));
  for(const [,block] of unplaced){
    blocks.push(block);
  }
  const input=inferredInput(parsed.data,blocks.some((block)=>block.type==="customer_choices"));
  if(input){
    for(const block of blocks)if(block.type==="text")block.markdown=removePromptDuplicate(block.markdown,input.prompt);
    blocks.push(input);
  }
  let renderedProposal=false;
  const oneProposal=blocks.filter((block)=>{
    if(block.type!=="proposal")return true;
    if(renderedProposal)return false;
    renderedProposal=true;
    return true;
  });
  const hasProposal=renderedProposal;
  const interactiveCompanions=new Set(["input","customer_choices","catalog_choices","product_options","measurement_choices","inspection_needs"]);
  const rendered=oneProposal.filter((block,index,all)=>{
    if(hasProposal&&interactiveCompanions.has(block.type))return false;
    if(block.type==="text"){
      block.markdown=String(block.markdown||"").replace(/\[\[ui:tool-\d+\]\]/gi,"").trim();
      if(!block.markdown)return false;
    }
    return !block.ref||all.findIndex((candidate)=>candidate.type===block.type&&candidate.ref===block.ref)===index;
  });
  if(!rendered.some((block)=>block.type==="text")&&nextSalesStep?.label){
    rendered.unshift({type:"text",markdown:`Next sales step: **${text(nextSalesStep.label,240)}**.`});
  }
  return /\[\[ui:tool-\d+\]\]/i.test(rawContent)?rendered:rendered.map((block,index)=>({block,index})).sort((a,b)=>(BLOCK_PRIORITY[a.block.type]||55)-(BLOCK_PRIORITY[b.block.type]||55)||a.index-b.index).map((item)=>item.block);
}

export function salesBlocksToModelContent(blocks=[]){
  return (blocks||[]).map((block)=>{
    if(block.type==="text")return block.markdown;
    if(block.type==="input")return `Input needed: ${block.prompt}`;
    if(block.ref)return `[[ui:${block.ref}]]`;
    return "";
  }).filter(Boolean).join("\n\n").trim();
}

function repeatedParagraphIssue(value=""){
  const paragraphs=text(value).split(/\n{2,}/).map((item)=>item.toLowerCase().replace(/\W+/g," ").trim()).filter((item)=>item.length>20);
  return new Set(paragraphs).size!==paragraphs.length;
}

function structuredFactMatches(prose,executions=[]){
  const candidates=[];
  for(const execution of executions){
    const result=execution?.result||{},customer=result.customer;
    if(customer)for(const value of [customer.name,customer.email,customer.phone,customer.jobName])if(String(value||"").trim().length>=5)candidates.push(String(value).trim());
    const estimate=result.estimate;
    if(estimate)for(const value of [estimate.title,estimate.total])if(String(value||"").trim().length>=3)candidates.push(String(value).trim());
  }
  const lower=prose.toLowerCase();
  return [...new Set(candidates)].filter((value)=>lower.includes(value.toLowerCase()));
}

function estimateDrafts(executions=[]){
  return executions.filter((execution)=>execution?.name==="calculate_estimate_draft"&&execution?.result?.estimate).map((execution)=>execution.result.estimate);
}

function hasArtifact(executions=[],artifact=""){
  const names=new Set(executions.map((execution)=>execution?.name));
  if(artifact==="estimate")return names.has("calculate_estimate_draft")||names.has("propose_customer_estimate")||names.has("propose_customer_estimate_set");
  if(artifact==="estimate_save")return names.has("propose_customer_estimate")||names.has("propose_customer_estimate_set");
  if(artifact==="proposal")return names.has("propose_customer_proposal");
  if(artifact==="agreement")return names.has("propose_customer_agreement");
  if(artifact==="inspection")return names.has("assess_customer_inspection_needs")||names.has("propose_customer_inspection");
  if(artifact==="inspection_export")return names.has("propose_customer_inspection");
  if(artifact==="appointment")return names.has("propose_customer_appointment")||names.has("propose_customer_appointment_update");
  if(artifact==="signature")return names.has("propose_customer_signature_request");
  return true;
}

function hasIdentityBlocker(salesState={}){
  return salesState?.customerResolutionStatus==="ambiguous"
    && !salesState?.selectedCustomer?.id
    && Array.isArray(salesState?.pendingCustomerChoices)
    && salesState.pendingCustomerChoices.length>1;
}

export function validateSalesResponse({rawContent="",executions=[],salesState={}}={}){
  const parsed=parseSalesUiEnvelope(rawContent),prose=parsed.text.trim(),issues=[],codes=[];
  const add=(code,message)=>{if(!codes.includes(code))codes.push(code);issues.push(message);};
  if(META_DELIBERATION.test(prose))add("reasoning_leak","Remove deliberation about instructions, formatting, tool references, validation, or what the response should say. Return only the user-facing result.");
  if(IMPLEMENTATION_LEAK.test(prose))add("implementation_leak","Remove all JSON, code fences, prompts, role labels, schemas, tool data, and system or developer instructions. Structured data must appear only through server-rendered cards.");
  if(FILLER.test(prose))issues.push("Remove filler opening and begin with the result or one necessary question.");
  if(INTERNAL_ID.test(prose)){issues.push("Remove internal record IDs from visible prose.");INTERNAL_ID.lastIndex=0;}
  if(repeatedParagraphIssue(prose))issues.push("Remove repeated paragraphs.");
  if(/\b(?:already passed|has passed|is in the past)\b/i.test(prose))issues.push("Do not declare a scheduling date past without an authoritative server validation result.");
  const proposed=(executions||[]).some((execution)=>execution?.result?.proposal?.status==="pending");
  const completionClaim=/\b(?:successfully\s+)?(?:created|scheduled|updated|deleted)\b/i.test(prose)||/\b(?:successfully\s+)?saved\b(?!\s+(?:customer|record|job|project|details|file))/i.test(prose);
  if(proposed&&completionClaim&&!/\b(?:not|isn(?:'|’)t|wasn(?:'|’)t|will be|after approval|ready to)\b/i.test(prose))issues.push("Do not claim a pending action already executed.");
  const repeatedFacts=structuredFactMatches(prose,executions);
  if(repeatedFacts.length>=2)issues.push(`Do not repeat structured card facts in prose: ${repeatedFacts.slice(0,4).join(", ")}.`);
  const outcome=parsed.data?.outcome;
  if(outcome?.status==="needs_input"&&outcome?.type==="estimate"&&/\b(?:confirm|approve)\b[\s\S]{0,120}\b(?:adjust|catalog|pricing|quantity|finaliz|creat|draft|calculat|prepar)/i.test(String(outcome.prompt||""))){
    add("premature_checkpoint","Do not ask permission to correct Catalog math or prepare a requested draft. Apply authoritative pricing, use a labeled allowance when needed, and continue.");
  }
  const intent=salesState?.salesIntent||{},requested=(Array.isArray(intent.requestedArtifacts)?intent.requestedArtifacts:[]).filter((artifact)=>!intent.fulfilledArtifacts?.[artifact]);
  const identityBlocked=hasIdentityBlocker(salesState);
  const confirmationBlocked=(executions||[]).some((execution)=>execution?.result?.proposal?.status==="pending");
  for(const artifact of requested){
    if(!hasArtifact(executions,artifact)&&!identityBlocked&&!confirmationBlocked){
      add("missing_artifact",`The requested ${artifact} has not been produced. Continue with the available tools until its structured draft, assessment, or confirmation card exists.`);
    }
  }
  const drafts=estimateDrafts(executions);
  if(intent.estimatePresentation==="good_better_best"&&!confirmationBlocked&&(requested.includes("estimate")||drafts.length)){
    const labeled=drafts.filter((draft)=>draft.packageSetId&&draft.packageLabel),setIds=new Set(labeled.map((draft)=>draft.packageSetId)),labels=new Set(labeled.map((draft)=>draft.packageLabel.toLowerCase()));
    if(labeled.length<3||setIds.size!==1||labels.size<3){
      add("incomplete_package_set","Produce three complete, distinctly labeled estimate alternatives in one package set before answering.");
    }else{
      const structurallyThin=labeled.slice(-3).some((draft)=>{
        const included=(draft.lineItems||[]).filter((line)=>line.optional!==true),groups=new Set(included.map((line)=>String(line.group||"").trim().toLowerCase()).filter(Boolean));
        return included.length<3||groups.size<2;
      });
      if(structurallyThin)add("incomplete_scope","Each estimate alternative must cover the whole requested project with multiple meaningful scope groups; do not substitute a few variants of one product.");
    }
  }
  if(intent.budget&&drafts.length){
    const outliers=drafts.filter((draft)=>Number.isFinite(Number(draft.total))&&(Number(draft.total)<intent.budget.minimum||Number(draft.total)>intent.budget.maximum));
    const explained=/\bbudget\b[\s\S]{0,100}\b(?:outside|exceed|cannot|could not|unavoidable)\b/i.test(prose);
    if(outliers.length&&!explained)add("budget_mismatch","Recalculate packages to honor the saved budget range, or plainly explain why a specific complete scope cannot fit it.");
  }
  if(intent.catalogPolicy==="catalog_only"&&drafts.length){
    const ungrounded=drafts.flatMap((draft)=>draft.lineItems||[]).filter((line)=>line.lineType==="catalog_material"&&!line.catalogProductId);
    if(ungrounded.length)add("catalog_grounding",`Replace non-Catalog estimate lines with actual configured Catalog products. The salesperson explicitly requested materials USATII offers; do not invent generic priced scope: ${ungrounded.slice(0,4).map((line)=>line.description||"Unnamed line").join(", ")}.`);
  }
  if(outcome?.status==="needs_input"&&!identityBlocked&&!["identity","safety","legal_access","external_action"].includes(outcome?.blockerKind)){
    add("unnecessary_clarification","This is not a genuine identity, safety, legal-access, or external-action blocker. Make a conservative labeled assumption and continue. Ordinary questions may be asked briefly in plaintext, but they cannot stop the requested work or be repeated if unanswered.");
  }
  return {valid:issues.length===0,issues,codes,prose:sanitizeSalesProse(rawContent)};
}

export function validateSalesExecution({plan={},state={},executions=[],estimateSet=null}={}){
  const issues=[];
  if(state.customer?.status==="ambiguous"&&!state.customer?.id&&state.customer?.pendingChoices?.length>1)issues.push({code:"identity_ambiguous",message:"A Customer choice is required."});
  const estimateRequested=plan.operations?.some((item)=>item.kind==="build_estimate_set");
  if(estimateRequested&&estimateSet){
    const estimates=Array.isArray(estimateSet.estimates)?estimateSet.estimates:[],labels=new Set(estimates.map((item)=>item.packageLabel));
    if(estimates.length!==3||!["Good","Better","Best"].every((label)=>labels.has(label)))issues.push({code:"incomplete_package_set",message:"Exactly one Good, Better, and Best package is required."});
    const required=(plan.project?.scopeGroups||[]).filter((group)=>group.required).map((group)=>group.key);
    for(const estimate of estimates)for(const group of required)if(!(estimate.scopeCoverage||[]).some((entry)=>entry.scopeGroup===group))issues.push({code:"incomplete_scope",message:`${estimate.packageLabel||"Package"} is missing ${group}.`});
    for(const estimate of estimates)for(const line of estimate.lineItems||[])if(line.lineType==="catalog_material"&&!line.catalogProductId)issues.push({code:"invalid_catalog_usage",message:`${line.description||"Catalog material"} has no Catalog product.`});
  }
  const pending=(executions||[]).filter((execution)=>execution?.result?.proposal?.status==="pending");
  if(pending.length>1)issues.push({code:"multiple_confirmations",message:"Only one pending confirmation may be created per response."});
  return {valid:issues.length===0,issues,codes:[...new Set(issues.map((issue)=>issue.code))]};
}

export function salesResponseRepairInstruction(issues=[]){
  return `Rewrite the final Sales Expert response now. Fix every validation issue below:
- ${issues.join("\n- ")}

Return only concise user-visible Markdown plus the existing fenced sales-ui contract when one is needed for a structured input prompt. Use [[ui:tool-N]] markers to place authoritative tool cards where they belong; never copy the card data into prose. Preserve every tool reference exactly. Do not call more tools, invent facts, expose IDs, or claim pending writes succeeded.`;
}
