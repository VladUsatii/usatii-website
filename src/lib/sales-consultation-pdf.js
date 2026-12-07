import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb } from "pdf-lib";
import { parseSalesUiEnvelope } from "@/lib/ai/salesUiContract";

const clean=value=>String(value??"").normalize("NFKD").replace(/[\u2010-\u2015]/g,"-").replace(/[^\x20-\x7E\n]/g,"");
export function parseLatestSalesUi(messages=[]){
  const state={measurements:[],verification:[],tiers:[],estimates:[],materials:[]};
  for(const message of messages){
    const parsed=parseSalesUiEnvelope(message?.content);
    if(parsed.data){
      for(const [key,value] of Object.entries(parsed.data)){
        if(Array.isArray(value))state[key]=value;
        else if(value&&typeof value==="object")state[key]={...(state[key]||{}),...value};
      }
    }
    for(const block of Array.isArray(message?.blocks)?message.blocks:[]){
      if(block.type==="customer"&&block.data){
        state.customer={...block.data,property:block.data.address||block.data.property||"",project:block.data.jobName||block.data.project||""};
      }else if(block.type==="measurement"&&block.data){
        const measurement=block.data,items=Array.isArray(measurement.items)?measurement.items:[];
        state.measurements.push({label:measurement.propertyLabel||measurement.jobTitle||"Measurement record",value:`${items.length} verified item${items.length===1?"":"s"}`,status:measurement.status||"saved"});
      }else if(block.type==="estimate"&&block.data){
        state.estimates.push(block.data);
      }else if(block.type==="configured_product"&&block.data?.product){
        const selectionText=(block.data.selections||[]).map((selection)=>`${selection.group}: ${selection.value}`).join(", ");
        state.materials.push({surface:block.data.product.category||"Catalog selection",proposed:block.data.product.name,color:selectionText,verified:true});
      }
    }
  }
  for(const key of ["measurements","verification","tiers","estimates","materials"])state[key]=[...new Map((state[key]||[]).map((item,index)=>[JSON.stringify(item)||String(index),item])).values()];
  return state;
}

function transcriptContent(message={}){
  if(Array.isArray(message.blocks)&&message.blocks.length){
    return message.blocks.map((block)=>{
      if(block.type==="text")return block.markdown;
      if(block.type==="input")return `Input needed: ${block.prompt||block.label||"Additional detail"}`;
      if(block.type==="customer")return `Customer card: ${block.data?.name||"Customer"} - ${block.data?.jobName||"project"}`;
      if(block.type==="measurement")return `Measurement card: ${block.data?.propertyLabel||block.data?.jobTitle||"saved measurement"}`;
      if(block.type==="estimate")return `Estimate card: ${block.data?.title||"calculated estimate"}`;
      if(block.type==="configured_product")return `Configured product card: ${block.data?.product?.name||"Catalog product"}`;
      if(block.type==="proposal")return `Confirmation card: ${block.data?.entityType||"proposed action"} (${block.data?.status||"pending"})`;
      return "";
    }).filter(Boolean).join("\n\n");
  }
  return String(message.content||"").replace(/```sales-ui[\s\S]*?```/gi,"").replace(/\[\[ui:tool-\d+\]\]/gi,"").trim();
}

export async function buildSalesConsultationPdf({conversation,messages=[],fact={},salesperson={}}={}){
  const pdf=await PDFDocument.create();pdf.registerFontkit(fontkit);const root=process.cwd();
  const [rb,bb,lb]=await Promise.all([readFile(path.join(root,"public/fonts/OpenSans-Regular.ttf")),readFile(path.join(root,"public/fonts/OpenSans-Bold.ttf")),readFile(path.join(root,"public/images/brand/estimate-logo.jpg"))]);
  const [regular,bold,logo]=await Promise.all([pdf.embedFont(new Uint8Array(rb),{subset:true}),pdf.embedFont(new Uint8Array(bb),{subset:true}),pdf.embedJpg(new Uint8Array(lb))]);
  const ink=rgb(.16,.18,.2),muted=rgb(.38,.4,.43),gold=rgb(.82,.69,.39),rule=rgb(.76,.77,.79);let page,y,pageNo=0;
  const draw=(value,x,atY,size=8,font=regular,color=ink)=>page.drawText(clean(value).replace(/\n/g," "),{x,y:atY,size,font,color});
  const wrap=(value,size,width,font=regular)=>{const words=clean(value).replace(/\s+/g," ").trim().split(" ").filter(Boolean),out=[];let line="";for(const word of words){const next=line?`${line} ${word}`:word;if(line&&font.widthOfTextAtSize(next,size)>width){out.push(line);line=word;}else line=next;}if(line)out.push(line);return out;};
  const header=()=>{page.drawImage(logo,{x:30,y:744,width:105,height:20});draw("Sales Consultation Record",160,750,13,bold);draw(conversation?.title||"Sales Expert consultation",160,736,7,regular,muted);page.drawLine({start:{x:30,y:727},end:{x:582,y:727},color:gold,thickness:2});y=710;};
  const newPage=()=>{page=pdf.addPage([612,792]);pageNo++;header();};
  const ensure=height=>{if(y-height<35)newPage();};
  const section=title=>{ensure(32);y-=8;draw(title,30,y,10,bold);y-=8;page.drawLine({start:{x:30,y},end:{x:582,y},color:rule,thickness:.5});y-=14;};
  const paragraph=(value,{size=7,width=552,indent=0,font=regular,color=ink}={})=>{const lines=wrap(value,size,width-indent,font);ensure(lines.length*10+5);for(const line of lines){draw(line,30+indent,y,size,font,color);y-=10;}y-=3;};
  const rows=(items,formatter)=>{for(const item of items||[]){paragraph(formatter(item),{size:7,indent:8});}};
  newPage();
  const customer=fact.customer||{};draw("Completed",30,y,6.5,bold,muted);draw(new Date(fact.completedAt||Date.now()).toLocaleString(),30,y-13,8);draw("Salesperson",215,y,6.5,bold,muted);draw(salesperson.name||salesperson.email||"USATII salesperson",215,y-13,8);draw("Conversation ID",420,y,6.5,bold,muted);draw(conversation?.id||"",420,y-13,7);y-=42;
  section("Homeowner and project");paragraph([customer.name,customer.property,customer.project,customer.timing].filter(Boolean).join(" | ")||"Customer information was not captured in the structured consultation.");
  section("Verified consultation facts");
  rows(fact.measurements,item=>`${item.label||"Measurement"}: ${item.value||"Not recorded"} [${item.status||"unverified"}${item.confidence?`, ${item.confidence} confidence`:""}]`);
  rows(fact.materials,item=>`${item.surface||"Material"}: ${item.proposed||"Not selected"}${item.color?` / ${item.color}`:""}${item.existing?` (existing: ${item.existing})`:""} [${item.verified?"verified":"needs confirmation"}]`);
  if(!fact.measurements?.length&&!fact.materials?.length)paragraph("No structured measurements or material selections were recorded.",{color:muted});
  section("Verification and open items");rows(fact.verification,item=>`${item.status==="confirmed"?"CONFIRMED":"OPEN"}: ${item.label||"Verification item"}`);if(!fact.verification?.length)paragraph("No verification checklist was emitted.",{color:muted});
  section("Same-chat sale progress");rows(fact.tasks,item=>`${String(item.status||"not started").replace(/_/g," ").toUpperCase()}: ${item.label||"Sales step"}${item.detail?` - ${item.detail}`:""}`);if(fact.nextStep?.label)paragraph(`NEXT: ${fact.nextStep.label}${fact.nextStep.reason?` - ${fact.nextStep.reason}`:""}`,{font:bold});if(!fact.tasks?.length&&!fact.nextStep?.label)paragraph("No structured sale-progress checklist was emitted.",{color:muted});
  section("Options and recommended direction");rows(fact.tiers,item=>`${item.featured?"RECOMMENDED - ":""}${item.name||"Package"}: ${Number(item.total||0).toLocaleString("en-US",{style:"currency",currency:"USD"})}${item.summary?` - ${item.summary}`:""}`);if(!fact.tiers?.length)paragraph("No structured package options were emitted.",{color:muted});
  section("Consultation transcript");
  for(const message of messages.filter(item=>["user","assistant"].includes(item.role))){const label=message.role==="assistant"?"SALES AGENT AI":"SALESPERSON / HOMEOWNER";ensure(32);draw(label,30,y,6.5,bold,message.role==="assistant"?rgb(.48,.36,.12):muted);y-=11;const content=transcriptContent(message);paragraph(content||"[No visible text]",{size:6.8,indent:8});}
  const count=pdf.getPageCount();pdf.getPages().forEach((p,index)=>{p.drawLine({start:{x:30,y:25},end:{x:582,y:25},color:rule,thickness:.35});p.drawText("Rebuildit | Sales Consultation Record",{x:30,y:11,size:5.5,font:regular,color:muted});p.drawText(`Page ${index+1} of ${count}`,{x:530,y:11,size:5.5,font:regular,color:muted});});
  return Buffer.from(await pdf.save());
}
