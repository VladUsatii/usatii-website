import "server-only";

import {validateCitationIds} from "@/lib/ai/internet/store";

const MARKER=/\[\[cite:([0-9a-f-]{36})\]\]/gi;
export function citationIdsFromText(value=""){return[...new Set([...String(value).matchAll(MARKER)].map((match)=>match[1]))];}
export function internetCitationIssues(value="",availableIds=[]){
  const allowed=new Set(availableIds),issues=[];
  for(const id of citationIdsFromText(value))if(!allowed.has(id))issues.push(`Unknown citation id: ${id}`);
  const factual=String(value).split(/(?<=[.!?])\s+|\n+/).map((item)=>item.trim()).filter((item)=>item.length>=35&&!/^#{1,6}\s|^[-*]\s/.test(item));
  for(const sentence of factual){if(/\b(?:could not|cannot|unable to|unverified|uncertain|I (?:searched|checked|found))\b/i.test(sentence))continue;if(!MARKER.test(sentence))issues.push(`Uncited internet claim: ${sentence.slice(0,180)}`);MARKER.lastIndex=0;}
  return issues.slice(0,20);
}
export function removeUncitedInternetClaims(value=""){
  const kept=String(value).split(/(?<=[.!?])\s+|\n+/).map((item)=>item.trim()).filter((sentence)=>sentence&&(!sentence.match(/\b(?:is|are|was|were|has|have|costs?|requires?|allows?|provides?|states?|according|current|latest|percent|\$|\d{4})\b/i)||MARKER.test(sentence)||/\b(?:could not|cannot|unable to|unverified|uncertain)\b/i.test(sentence)));
  return `${kept.join(" ").trim()}${kept.length?"\n\n":""}Some requested details could not be presented because current source support was insufficient.`;
}
export async function resolveInternetCitations({content,user,runIds=[]}){const requested=citationIdsFromText(content);if(!requested.length)return{content:String(content),citations:[],invalidIds:[]};const valid=await validateCitationIds({ids:requested,userId:user?.id,runIds}),byId=new Map(valid.map((item)=>[item.id,item])),used=[];let index=0;const rendered=String(content).replace(MARKER,(_marker,id)=>{const citation=byId.get(id);if(!citation)return" [citation unavailable]";let ordinal=used.findIndex((item)=>item.id===id)+1;if(!ordinal){used.push(citation);ordinal=++index;}return` [${ordinal}](${citation.url})`;});return{content:rendered,citations:used,invalidIds:requested.filter((id)=>!byId.has(id))};}
export function internetCitationInstruction(executions=[]){const ids=executions.flatMap((item)=>item?.result?.citations||[]).map((item)=>item.id);if(!ids.length)return"";return`Internet evidence was retrieved. Every material current or web-derived factual claim must end with one or more exact citation markers in the form [[cite:<id>]]. Use only these citation ids: ${ids.join(", ")}. If the evidence does not support a claim, state that it could not be verified. Never invent a citation id or URL.`;}
