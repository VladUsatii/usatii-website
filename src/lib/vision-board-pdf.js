import {readFile} from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {PDFDocument,StandardFonts} from 'pdf-lib';

// Coordinates in points from the top left of the 1440 × 810 reference sheet.
const fiveProductSlots=[
  {x:49,top:238,w:255,h:255,center:168,labelWidth:165},
  {x:377,top:237,w:327,h:186,center:541,labelWidth:218},
  {x:767,top:213,w:265,h:265,center:914,labelWidth:185},
  {x:1094,top:61,w:302,h:177,center:1238,labelWidth:225},
  {x:1136,top:348,w:236,h:288,center:1260,labelWidth:237},
];

export async function renderVisionBoard({project,materials:products,workflow}) {
  if(products.length>60){
    const combined=await PDFDocument.create();
    combined.setAuthor('USATII');
    combined.setTitle(project+' - Vision Board');
    for(let start=0;start<products.length;start+=60){
      const sheet=await PDFDocument.load(await renderVisionBoard({project,materials:products.slice(start,start+60),workflow:start===0?workflow:null}));
      const [page]=await combined.copyPages(sheet,[0]);
      combined.addPage(page);
    }
    return Buffer.from(await combined.save());
  }
  const pdf=await PDFDocument.create(), font=await pdf.embedFont(StandardFonts.Helvetica);
  const logo=await pdf.embedPng(await readFile(path.join(process.cwd(),'public','templates','usatii-agreement','logo.png')));
  pdf.setAuthor('USATII');
  pdf.setTitle(project+' - Vision Board');
  const characters=new Set(font.getCharacterSet());
  const clean=value=>Array.from(String(value)).map(c=>characters.has(c.codePointAt(0))?c:'-').join('');
  const page=pdf.addPage([1440,810]);
  const draw=(value,x,y,size)=>page.drawText(clean(value),{font,size,x,y});
  const brand=logo.scaleToFit(316,87);
  page.drawImage(logo,{x:49,y:810-31-brand.height,width:brand.width,height:brand.height});
  const title=clean('Project Name: '+project);
  const titleWidth=workflow?640:products.length===5?1030:products.length===4?950:1330;
  draw(title,34,644,Math.min(25,titleWidth/font.widthOfTextAtSize(title,1)));
  if(workflow){
    try {
      const source=sharp(workflow,{limitInputPixels:40000000});
      if(!['jpeg','png','webp'].includes((await source.metadata()).format))throw new Error();
      const image=await pdf.embedJpg(await source.rotate().flatten({background:'#ffffff'})
        .resize({width:2160,height:2430,fit:'inside',withoutEnlargement:true})
        .jpeg({quality:95,chromaSubsampling:'4:4:4'}).toBuffer());
      const fit=image.scaleToFit(670,730);
      page.drawImage(image,{x:1080-fit.width/2,y:405-fit.height/2,...fit});
    } catch {
      throw Object.assign(new Error('Choose a readable PNG, JPG or WebP workflow image up to 40 megapixels.'),{code:'VALIDATION'});
    }
  }
  const dense=products.length>6 || (workflow && products.length>2);
  const columns=workflow ? Math.max(1,Math.ceil(Math.sqrt(products.length))) : dense?Math.ceil(Math.sqrt(products.length*1.8)):Math.min(products.length,products.length>4?4:3);
  const colWidth=(workflow?630:1340)/Math.max(1,columns);
  for (const [index,product] of products.entries()) {

    const slot=!workflow && products.length===5?fiveProductSlots[index]:null;
    let img;
    try {
      const bytes=product.bytes;
      if(bytes){
        const photo=sharp(bytes,{limitInputPixels:40000000}).rotate();
        img=await pdf.embedJpg(await photo.resize({width:800,height:650,fit:'inside',withoutEnlargement:true}).flatten({background:'#ffffff'}).jpeg({quality:91}).toBuffer());
      }
    } catch {
      // Keep the caption even when an individual download or decoder fails.
      console.warn('Vision board photo unavailable',{index});
    }
    if(dense){
      const rowHeight=520/Math.ceil(products.length/columns);
      const center=50+(index%columns+0.5)*colWidth;
      const top=610-Math.floor(index/columns)*rowHeight;
      const width=colWidth-16;
      let size=Math.min(20,rowHeight/6);
      const caption=clean(product.caption).trim();
      let lines;
      do {
        lines=[''];
        for(const word of caption.split(/\s+/)){
          const combined=[lines.at(-1),word].filter(Boolean).join(' ');
          if(lines.at(-1) && font.widthOfTextAtSize(combined,size)>width)lines.push(word);
          else lines[lines.length-1]=combined;
        }
        if(lines.length*size*1.2<=rowHeight*0.47 && lines.every(line=>font.widthOfTextAtSize(line,size)<=width))break;
        size*=0.85;
      } while(size>0.1);
      const imageHeight=rowHeight-lines.length*size*1.2-14;
      if(img){
        const fit=img.scaleToFit(width,imageHeight);
        page.drawImage(img,{x:center-fit.width/2,y:top-imageHeight+(imageHeight-fit.height)/2,width:fit.width,height:fit.height});
      }
      const baseline=img?top-imageHeight-size-3:top-rowHeight/2+lines.length*size*0.6;
      lines.forEach((line,i)=>draw(line,center-font.widthOfTextAtSize(line,size)/2,baseline-i*size*1.2,size));
      continue;
    }
    const stacked=index>=columns-1 && products.length>columns;
    const col=stacked?columns-1:index;
    const stackIndex=stacked?index-columns+1:0;
    const stackCount=stacked?products.length-columns+1:1;
    const h=stackCount===1?275:Math.min(180,505/stackCount-55);
    const top=slot ? 810-slot.top : stacked?735-stackIndex*(610/stackCount):540;
    const fit=img?.scaleToFit(slot?.w ?? colWidth-40,slot?.h ?? h) ?? {height:0},center=slot?.center ?? 50+(col+0.5)*colWidth;
    if(img)page.drawImage(img,{x:(slot ? slot.x+slot.w/2 : center)-fit.width/2,y:top-fit.height,width:fit.width,height:fit.height});
    let line='',y=top-fit.height-30;
    const captionSize=21;
    const label=value=>{draw(value,center-font.widthOfTextAtSize(value,captionSize)/2,y,captionSize);y-=27.5;};
    for(const word of clean(product.caption).match(/\d+(?:\.\d+)?\s*[x×]\s*\d+(?:\.\d+)?|\S+/gi) || []){
      const next=[line,word].filter(Boolean).join(' ');
      if(line && font.widthOfTextAtSize(next,captionSize)>(slot?.labelWidth ?? colWidth-36)){label(line);line=word;}else line=next;
    }
    if(line)label(line);
  }
  draw('Signature: ______________',49,81,24);
  draw('Date: ________________',49,41,24);
  return Buffer.from(await pdf.save());
}
