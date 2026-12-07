// Translation never executes source code or treats an unknown app as a built-in.
export function translateZapierStep(step, ids,triggerId) {
  const app=String(step.app || step.app_id || '').split('@')[0];
  const action=String(step.action || step.action_id || step.event || '');
  const params=step.params || step.inputs || step.config || {};
  const issues=[];
  function mapped(value) {
    if(Array.isArray(value))return value.map(mapped);
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!['__proto__','constructor','prototype'].includes(key)).map(([key,item])=>[key,mapped(item)]));
    if(typeof value!=='string'||!value.includes('{{'))return value;
    const match=value.match(/^\{\{([^{}]+)\}\}$/);
    let parts=match?.[1].split('__');
    if(value.startsWith('{{=output')&&value.endsWith('}}')) {
      const expression=value.slice(9,-2),tokens=[...expression.matchAll(/\[("(?:\\.|[^"\\])*"|\d+)\]/g)];
      if(tokens.length&&tokens.map(token=>token[0]).join('')===expression)parts=tokens.map(token=>String(JSON.parse(token[1])));
    }
    const source=parts&&ids.get(parts[0]);
    if(!source||parts.length<2||parts.slice(1).some(part=>!part||/[.\[\]]/.test(part)||['__proto__','prototype','constructor'].includes(part))) {
      issues.push('A source field mapping needs review.');return value;
    }
    return {$ref:`${source===triggerId?'input':`steps.${source}`}.${parts.slice(1).join('.')}`};
  }
  const language=action==='01929fad-d3dd-62c2-52ed-7868d5fcc691'?'javascript':action;
  if(['CodeCLIAPI','CodeAPI'].includes(app)&&['javascript','python'].includes(language)&&typeof params.code==='string') {
    const input=mapped(params.input || params.input_data || {});
    // The isolated runtime deliberately has no Zapier SDK, network or host APIs.
    // Keep the imported source editable, but require explicit runtime review.
    return {type:'code',status:'behavioral_difference',config:{language,source:params.code,input,fanOut:'auto',concurrency:1,dependencies:[],timeoutSeconds:5,memoryMB:64},message:[...new Set([...issues,'Review code runtime, dependencies, and array output before publishing.'])].join(' ')};
  }
  if(app==='ZapierFormatterCLIAPI'&&action==='text_line_item') {
    const operation={'string.trim_space':'trim','string.lower_case':'lowercase','string.upper_case':'uppercase','string.replace':'replace','string.split':'split'}[params.transform];
    if(!operation)return null;
    const special=value=>typeof value==='string'?value.replace(/\[:(space|tab|newline|return):\]/g,(_,token)=>({space:' ',tab:'\t',newline:'\n',return:'\r'}[token])):value;
    const config={operation,value:mapped(params.inputs),outputField:'output',eachItem:true};
    if(operation==='replace'){config.find=mapped(special(params.old));config.replacement=mapped(special(params.new));if(params.old===undefined||params.old==='')issues.push('Choose the original text to replace.');}
    if(operation==='split') {
      config.separator=mapped(special(params.separator));
      config.splitResult={fields:'fields',first:'first',last:'last',all:'list'}[params.index] || 'list';
      if(!['fields','first','last','all'].includes(params.index)||params.separator===undefined)issues.push('Confirm the original split separator and result shape.');
    }
    return {type:'transform',status:issues.length?'needs_configuration':'ready',config,message:issues.length?'Review the source text settings and field mappings.':undefined};
  }
  if(app==='BranchingAPI'&&action==='branch')return {type:'paths',status:'ready',config:{cases:[]}};
  if(app==='ZapierLoopingCLIAPI'&&action==='loop_values_line_items') {
    const maxIterations=Number(params.iteration_limit ?? 500),iterationStart=Number(params.iteration_start ?? 1);
    return {type:'loop',status:'behavioral_difference',config:{mode:'fields',lineItemFields:mapped(params.loop_values || {}),trimWhitespace:params.trim_whitespace===true||params.trim_whitespace==='True',iterationStart,maxIterations,concurrency:20},message:'Confirm shared list lengths, item-failure handling, and the parallel-item limit.'};
  }
  if(['BranchingAPI','FilterAPI','FilterCLIAPI'].includes(app)&&action==='filter') {
    const groups=new Map(),criteria=params.filter_criteria;
    if(!Array.isArray(criteria)||!criteria.length)return {type:'filter',status:'needs_configuration',config:{condition:{left:false,right:true}}};
    for(const criterion of criteria) {
      const op={iexact:'ieq',icontains:'icontains'}[criterion.match];
      if(!op||criterion.action!=='continue'){issues.push('A source condition needs review.');continue;}
      const key=String(criterion.group ?? 'all');if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push({left:mapped(criterion.key),op,right:mapped(criterion.value)});
    }
    const condition={lineItems:'zapier',any:[...groups.values()].map(all=>({all}))};
    return {type:'filter',status:issues.length?'needs_configuration':'ready',config:{condition},message:issues.length?'Review the source conditions and field mappings.':undefined};
  }
  if(['DelayAPI','DelayCLIAPI'].includes(app)&&action==='delay_for') {
    const multiplier={seconds:1,minutes:60,hours:3600,days:86400,weeks:604800}[params.unit];
    const value=typeof params.value==='number'?params.value:typeof params.value==='string'&&params.value.trim()!==''?Number(params.value):NaN;
    const seconds=value*multiplier;
    if(Number.isFinite(seconds)&&seconds>=0&&seconds<=31536000)return {type:'delay',status:'ready',config:{mode:'duration',seconds}};
    return {type:'delay',status:'needs_configuration',config:{mode:'duration',seconds:0},message:'Choose the original delay duration.'};
  }
  if(['DelayAPI','DelayCLIAPI'].includes(app)&&action==='delay_until') {
    const value=mapped(params.datetime || params.date);
    return {type:'delay',status:'needs_configuration',config:{mode:'date',value:value ?? '',timezone:params.timezone || 'UTC'},message:[...new Set([...issues,'Confirm the original date format, time zone, and past-date behavior.'])].join(' ')};
  }
  return null;
}
