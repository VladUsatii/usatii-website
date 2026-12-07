const CONTRACT_KEYS=new Set(["customer","map","mobileAction","tasks","nextStep","measurements","verification","tiers","estimates","estimate","materials","outcome"]);

function locatedContract(text=""){
  const value=String(text||"");
  const canonical=/```sales-ui\s*([\s\S]*?)```/i.exec(value);
  if(canonical)return {match:canonical[0],json:canonical[1],index:canonical.index};
  const labeled=/(?:^|\n)[ \t]*sales[ -]?ui[ \t]*:?[ \t]*\r?\n[ \t]*```(?:json)?\s*([\s\S]*?)```/i.exec(value);
  if(labeled)return {match:labeled[0],json:labeled[1],index:labeled.index};
  const genericFences=[...value.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for(const generic of genericFences){
    if(decodedContract(generic[1]))return {match:generic[0],json:generic[1],index:generic.index};
  }
  const objectStarts=[];
  if(value.trimStart().startsWith("{"))objectStarts.push(value.indexOf("{"));
  for(let index=value.lastIndexOf("\n{");index>=0;index=value.lastIndexOf("\n{",index-1))objectStarts.push(index+1);
  for(const index of objectStarts){
    const candidate=value.slice(index).trim();
    if(decodedContract(candidate))return {match:value.slice(index),json:candidate,index};
  }
  return null;
}

function decodedContract(json){
  try{
    const data=JSON.parse(String(json||"").trim());
    if(!data||typeof data!=="object"||Array.isArray(data)||!Object.keys(data).some((key)=>CONTRACT_KEYS.has(key)))return null;
    return data;
  }catch{return null;}
}

export function parseSalesUiEnvelope(text=""){
  const value=String(text||""),located=locatedContract(value);
  if(!located)return {text:value,data:null,found:false};
  const data=decodedContract(located.json);
  return {text:`${value.slice(0,located.index)}${value.slice(located.index+located.match.length)}`.trim(),data,found:true};
}

export function normalizeSalesUiEnvelope(text=""){
  const value=String(text||""),parsed=parseSalesUiEnvelope(value);
  if(!parsed.found)return value;
  if(!parsed.data)return parsed.text;
  return `${parsed.text}${parsed.text?"\n\n":""}\`\`\`sales-ui\n${JSON.stringify(parsed.data)}\n\`\`\``;
}

export function ensureSalesOutcomeEnvelope(text=""){
  const normalized=normalizeSalesUiEnvelope(text),parsed=parseSalesUiEnvelope(normalized);
  const firstEstimate=Array.isArray(parsed.data?.estimates)?parsed.data.estimates.find((item)=>item&&typeof item==="object"):parsed.data?.estimate;
  const fallback=firstEstimate?{type:"estimate",status:"proposed",label:String(firstEstimate.title||firstEstimate.name||"Estimate ready for review"),customerId:String(parsed.data?.customer?.id||"")}:parsed.data?.customer?.id?{type:"customer",status:"existing",label:String(parsed.data.customer.name||"Customer selected"),objectId:String(parsed.data.customer.id),customerId:String(parsed.data.customer.id)}:{type:"customer_action",status:"needs_input",label:"Continue Customer work",prompt:String(parsed.data?.nextStep?.label||"Choose the Customer record and the next Customer object to create or update.")};
  if(!parsed.data)return `${parsed.text||normalized}\n\n\`\`\`sales-ui\n${JSON.stringify({outcome:fallback})}\n\`\`\``.trim();
  const outcome=parsed.data.outcome&&typeof parsed.data.outcome==="object"&&!Array.isArray(parsed.data.outcome)?parsed.data.outcome:fallback;
  return `${parsed.text}${parsed.text?"\n\n":""}\`\`\`sales-ui\n${JSON.stringify({...parsed.data,outcome})}\n\`\`\``;
}
