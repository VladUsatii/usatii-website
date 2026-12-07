import "server-only";

function openRouterHeaders(){
  const key=String(process.env.OPENROUTER_API_KEY||"").trim();
  if(!key)throw new Error("OPENROUTER_API_KEY is not configured.");
  return {Authorization:`Bearer ${key}`,"Content-Type":"application/json","HTTP-Referer":process.env.OPENROUTER_SITE_URL||"https://www.usatii.com","X-OpenRouter-Title":process.env.OPENROUTER_APP_TITLE||"USATII Calls"};
}

export function normalizeTranscriptionSegments(payload = {}) {
  const text = String(payload?.text || "").trim();
  const raw = [payload?.utterances, payload?.speaker_segments, payload?.segments].find(Array.isArray) || [];
  const source = raw.length ? raw : (text ? [{ id: "segment-1", start: 0, end: Number(payload?.duration || 0), text }] : []);
  const speakerIds = new Map();
  return source.map((item, index) => {
    const rawSpeaker = String(item?.speaker_id ?? item?.speaker ?? item?.channel ?? "speaker-1").trim() || "speaker-1";
    if (!speakerIds.has(rawSpeaker)) speakerIds.set(rawSpeaker, `speaker-${speakerIds.size + 1}`);
    const speakerId = speakerIds.get(rawSpeaker);
    const providedName = String(item?.speaker_name ?? item?.speaker_label ?? item?.speaker ?? "").trim();
    return {
      id: String(item?.id ?? item?.segment_id ?? `segment-${index + 1}`),
      speakerId,
      speakerName: providedName && !/^speaker[-_ ]?\d*$/i.test(providedName) ? providedName : `Speaker ${speakerId.split("-").pop()}`,
      startSeconds: Math.max(0, Number(item?.start ?? item?.start_time ?? item?.start_seconds ?? 0)),
      endSeconds: Math.max(Number(item?.start ?? item?.start_time ?? item?.start_seconds ?? 0), Number(item?.end ?? item?.end_time ?? item?.end_seconds ?? 0)),
      text: String(item?.text ?? item?.transcript ?? "").trim(),
    };
  }).filter((item) => item.text);
}

export async function transcribeCallAudioDetailed(buffer,format="wav"){
  const model=String(process.env.OPENROUTER_TRANSCRIPTION_MODEL||"openai/whisper-large-v3").trim();
  const baseUrl=String(process.env.OPENROUTER_BASE_URL||"https://openrouter.ai/api/v1").replace(/\/+$/,"");
  const timeoutMs=Math.max(30_000,Number(process.env.OPENROUTER_TRANSCRIPTION_TIMEOUT_MS||180_000));
  const response=await fetch(`${baseUrl}/audio/transcriptions`,{method:"POST",headers:openRouterHeaders(),signal:AbortSignal.timeout(timeoutMs),body:JSON.stringify({model,temperature:0,language:process.env.OPENROUTER_TRANSCRIPTION_LANGUAGE||"en",response_format:"verbose_json",timestamp_granularities:["segment"],input_audio:{data:buffer.toString("base64"),format}})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok||!String(payload?.text||"").trim())throw new Error(payload?.error?.message||payload?.error||`OpenRouter transcription failed (${response.status}).`);
  const text=String(payload.text).trim();
  const segments=normalizeTranscriptionSegments(payload);
  return {text,segments};
}

export async function transcribeCallAudio(buffer,format="wav"){
  return (await transcribeCallAudioDetailed(buffer,format)).text;
}

export async function attributeTranscriptSpeakers(segments = []) {
  const source = Array.isArray(segments) ? segments.filter((item) => String(item?.text || "").trim()).slice(0, 4000) : [];
  if (source.length < 2 || new Set(source.map((item) => item.speakerId)).size > 1) return source;
  const model=String(process.env.OPENROUTER_CALL_SUMMARY_MODEL||process.env.OPENROUTER_DEFAULT_MODEL||"google/gemini-2.5-flash-lite").trim();
  const baseUrl=String(process.env.OPENROUTER_BASE_URL||"https://openrouter.ai/api/v1").replace(/\/+$/,"" );
  const response=await fetch(`${baseUrl}/chat/completions`,{method:"POST",headers:openRouterHeaders(),signal:AbortSignal.timeout(Math.max(15_000,Number(process.env.OPENROUTER_CALL_SUMMARY_TIMEOUT_MS||60_000))),body:JSON.stringify({model,temperature:0,max_tokens:Math.min(8000,Math.max(500,source.length*12)),response_format:{type:"json_object"},messages:[{role:"system",content:"Attribute each timestamped phone-call transcript segment to caller or team. Return strict JSON {assignments:[{id,role}]} with one entry per supplied id, in order. role must be caller or team. Use conversational turn-taking, questions, answers, company language, and adjacent context. Never rewrite transcript text and never omit an id."},{role:"user",content:JSON.stringify(source.map((item)=>({id:item.id,startSeconds:item.startSeconds,text:item.text}))).slice(0,40000)}]})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.error?.message||`Speaker attribution failed (${response.status}).`);
  let parsed;
  try{parsed=JSON.parse(payload?.choices?.[0]?.message?.content||"{}");}catch{throw new Error("Speaker attribution returned invalid JSON.");}
  const roles=new Map((Array.isArray(parsed?.assignments)?parsed.assignments:[]).map((item)=>[String(item?.id||""),item?.role==="team"?"team":"caller"]));
  if(source.some((item)=>!roles.has(String(item.id))))throw new Error("Speaker attribution omitted transcript segments.");
  return source.map((item)=>{const role=roles.get(String(item.id));return {...item,speakerId:role,speakerName:role==="team"?"Team member":"Caller"};});
}

export async function summarizeCallTranscript(transcript,{tagDefinitions=[]}={}){
  const text=String(transcript||"").trim();
  if(!text)return {summaryBullets:[],nextSteps:[],salesGuidance:[],missingInformation:[],sentiment:"neutral",outcome:"",objections:[],topics:[],coachingMarkers:[],tags:[]};
  const model=String(process.env.OPENROUTER_CALL_SUMMARY_MODEL||process.env.OPENROUTER_DEFAULT_MODEL||"google/gemini-2.5-flash-lite").trim();
  const baseUrl=String(process.env.OPENROUTER_BASE_URL||"https://openrouter.ai/api/v1").replace(/\/+$/,"");
  const timeoutMs=Math.max(15_000,Number(process.env.OPENROUTER_CALL_SUMMARY_TIMEOUT_MS||60_000));
  const tagInstructions=(Array.isArray(tagDefinitions)?tagDefinitions:[]).slice(0,40).map((tag)=>`- ${String(tag.name||"").trim()}: ${String(tag.detectionPrompt||tag.description||"").trim()}`).filter((line)=>line!=="- : ").join("\n");
  const response=await fetch(`${baseUrl}/chat/completions`,{method:"POST",headers:openRouterHeaders(),signal:AbortSignal.timeout(timeoutMs),body:JSON.stringify({model,temperature:0.1,max_tokens:1100,response_format:{type:"json_object"},messages:[{role:"system",content:`You summarize phone calls for USATII, a construction and remodeling contractor. Return strict JSON with exactly these keys:
- summaryBullets: 3-6 concise factual strings covering who called, why, property/project context, scope, timing, budget, decision status, and blockers when mentioned.
- nextSteps: 2-6 specific ordered actions that move the call toward qualification, sale, scheduling, execution, or closeout.
- salesGuidance: 0-3 short coaching tips when this is a lead or sales call.
- missingInformation: 0-5 concrete facts the team still needs before quoting, scheduling, or performing work.
- sentiment: exactly one of positive, neutral, mixed, or negative.
- outcome: a concise factual call outcome, or an empty string.
- objections: 0-10 concise objections raised by the caller.
- topics: 1-12 concise topics actually discussed.
- coachingMarkers: 0-10 objects with label and note strings for moments worth reviewing.
- tags: 1-8 short operational labels suitable for filtering calls.
${tagInstructions?`Only choose tags from this configured list when their rule matches:\n${tagInstructions}`:"Choose concise operational tags grounded in the call."}
Never invent facts. Clearly distinguish caller statements from recommendations. Avoid generic filler.`},{role:"user",content:text.slice(0,40000)}]})});
  const payload=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(payload?.error?.message||`OpenRouter summary failed (${response.status}).`);
  const content=payload?.choices?.[0]?.message?.content||"{}";
  let parsed;
  try{parsed=JSON.parse(content);}catch{throw new Error("OpenRouter returned an invalid call-summary response.");}
  const result={
    summaryBullets:(Array.isArray(parsed.summaryBullets)?parsed.summaryBullets:[]).slice(0,6).map(String).map((item)=>item.trim()).filter(Boolean),
    nextSteps:(Array.isArray(parsed.nextSteps)?parsed.nextSteps:[]).slice(0,6).map(String).map((item)=>item.trim()).filter(Boolean),
    salesGuidance:(Array.isArray(parsed.salesGuidance)?parsed.salesGuidance:[]).slice(0,3).map(String).map((item)=>item.trim()).filter(Boolean),
    missingInformation:(Array.isArray(parsed.missingInformation)?parsed.missingInformation:[]).slice(0,5).map(String).map((item)=>item.trim()).filter(Boolean),
  };
  if(Object.hasOwn(parsed,"sentiment"))result.sentiment=["positive","neutral","mixed","negative"].includes(String(parsed.sentiment||"").toLowerCase())?String(parsed.sentiment).toLowerCase():"neutral";
  if(Object.hasOwn(parsed,"outcome"))result.outcome=String(parsed.outcome||"").trim().slice(0,120);
  if(Object.hasOwn(parsed,"objections"))result.objections=(Array.isArray(parsed.objections)?parsed.objections:[]).slice(0,10).map(String).map((item)=>item.trim()).filter(Boolean);
  if(Object.hasOwn(parsed,"topics"))result.topics=(Array.isArray(parsed.topics)?parsed.topics:[]).slice(0,12).map(String).map((item)=>item.trim()).filter(Boolean);
  if(Object.hasOwn(parsed,"coachingMarkers"))result.coachingMarkers=(Array.isArray(parsed.coachingMarkers)?parsed.coachingMarkers:[]).slice(0,10).map((item)=>({label:String(item?.label||"").trim().slice(0,120),note:String(item?.note||"").trim().slice(0,500)})).filter((item)=>item.label);
  if(Object.hasOwn(parsed,"tags"))result.tags=(Array.isArray(parsed.tags)?parsed.tags:[]).slice(0,8).map(String).map((item)=>item.trim().slice(0,80)).filter(Boolean);
  if(!result.summaryBullets.length)throw new Error("OpenRouter returned a call summary without factual summary bullets.");
  if(!result.nextSteps.length)throw new Error("OpenRouter returned a call summary without required next steps.");
  return result;
}

export function serializeCallSummary(summary={}){
  return {
    summaryText:[...(summary.summaryBullets||[]),...(summary.salesGuidance||[]).map((item)=>`Sales guidance: ${item}`),...(summary.missingInformation||[]).map((item)=>`Missing information: ${item}`)].join("\n"),
    nextSteps:Array.isArray(summary.nextSteps)?summary.nextSteps:[],
    intelligence:{sentiment:summary.sentiment||"neutral",outcome:summary.outcome||"",objections:summary.objections||[],topics:summary.topics||[],coachingMarkers:summary.coachingMarkers||[]},
    tags:Array.isArray(summary.tags)?summary.tags:[],
  };
}
