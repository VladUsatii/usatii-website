import {readFile} from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import {PDFDocument,rgb} from "pdf-lib";
import sharp from "sharp";

const ink = rgb(.09,.08,.16), purple = rgb(.36,.04,.75), gray = rgb(.34,.33,.42);
const rule = rgb(.86,.84,.91), tint = rgb(.97,.96,1);
const clean = value => String(value || "").replace(/\s+/g," ").trim();

async function picture(pdf,bytes,workflow=false) {
  if (!bytes) return null;
  try {
    const source = sharp(bytes,{limitInputPixels:40000000});
    const {format} = await source.metadata();
    if (!["jpeg","png","webp","gif"].includes(format) || (workflow && format==="gif")) throw new Error();
    const size = workflow ? 2200 : 960;
    return await pdf.embedJpg(await source.rotate().flatten({background:"white"})
      .resize(size,size,{fit:"inside",withoutEnlargement:true}).jpeg({quality:92, chromaSubsampling:"4:4:4"}).toBuffer());
  } catch {
    if (workflow) throw Object.assign(new Error("Choose a readable PNG, JPG or WebP workflow image up to 40 megapixels."),{code:"VALIDATION"});
    return null;
  }
}

export async function renderVisionBoard({project,operator,materials,workflow}) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(clean(project)+" — Vision Board");
  pdf.setAuthor("USATII");
  const assets = path.join(process.cwd(),"public");
  const [regular,bold,logo] = await Promise.all([
    ...["Regular","Bold"].map(async weight=>pdf.embedFont(await readFile(path.join(assets,"fonts",`OpenSans-${weight}.ttf`)),{subset:true})),
    pdf.embedPng(await readFile(path.join(assets,"templates/usatii-agreement/logo.png"))),
  ]);
  const flow = await picture(pdf,workflow,true);
  const sheets = [];
  for (let i=0; i<materials.length || !sheets.length;) {
    const hasFlow = flow && !sheets.length;
    const rows = materials.slice(i,i+(hasFlow?2:4));
    sheets.push({rows,hasFlow,offset:i});
    i+=rows.length;
  }
  for (const [index,{rows,hasFlow,offset}] of sheets.entries()) {
    const page=pdf.addPage([612,792]);
    function text(value,x,top,size,font=regular,color=ink,max=540) {
      let str=clean(value);
      if (!str) return;
      if (font.widthOfTextAtSize(str,size)>max) {
        let end=str.length;
        while(end && font.widthOfTextAtSize(str.slice(0,end)+"…",size)>max) end--;
        str=str.slice(0,end)+"…";
      }
      page.drawText(str,{x,y:792-top,size,font,color});
    }
    function box(x,top,width,height,color) {
      page.drawRectangle({x,y:792-top-height,width,height,color,borderColor:rule,borderWidth:.65});
    }
    function contain(image,x,top,width,height) {
      const fit=image.scaleToFit(width,height);
      page.drawImage(image,{x:x+(width-fit.width)/2,y:792-top-(height+fit.height)/2,...fit});
    }
    contain(logo,32,18,115,36);
    text("VISION BOARD",456,43,11,bold,purple);
    page.drawLine({start:{x:36,y:728},end:{x:576,y:728},thickness:2,color:purple});
    text(project,36,94,20,bold);
    if (project!==operator) text(operator,36,113,10,regular,gray);
    const columns = rows.length===1 ? 1 : 2;
    const height = hasFlow ? 228 : rows.length>2 ? 299 : 604;
    const width = columns===1 ? 540 : 262;
    for (const [i,material] of rows.entries()) {
      const x=36+(i%columns)*278, top=130+Math.floor(i/columns)*(height+14);
      const image=await picture(pdf,material.bytes);
      box(x,top,width,height,image?rgb(1,1,1):tint);
      const captionHeight=72;
      if (image) contain(image,x+10,top+10,width-20,height-captionHeight-20);
      else text(material.category || "Project component",x+16,top+(height-captionHeight)/2,13,bold,purple,width-32);
      box(x,top+height-captionHeight,width,captionHeight,tint);
      text(String(offset+i+1).padStart(2,"0")+"   /   "+(material.category || "Included"),x+12,top+height-51,9,bold,purple,width-24);
      const words=clean(material.caption).split(" ");
      let first=words.shift();
      while(words.length && bold.widthOfTextAtSize(first+" "+words[0],12)<=width-24) first+=" "+words.shift();
      text(first,x+12,top+height-32,12,bold,ink,width-24);
      text(words.join(" "),x+12,top+height-16,12,bold,ink,width-24);
    }
    if (hasFlow) {
      text("WORKFLOW",36,rows.length ? 385 : 150,10,bold,purple);
      const top=rows.length ? 396 : 164;
      box(36,top,540,354,rgb(1,1,1));
      contain(flow,44,top+8,524,338);
    }
    text("USATII   /   vlad@usatii.com",36,774,9,regular,gray);
    text(`${index+1} / ${sheets.length}`,535,774,9,bold,purple);
  }
  return Buffer.from(await pdf.save());
}
