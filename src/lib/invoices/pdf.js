import 'server-only';
import { PDFDocument,StandardFonts,rgb } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { invoiceLayout } from './layout';

export async function renderInvoicePdf(definition,options={}){
  const pdf=await PDFDocument.create();
  const regular=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = definition.template.showLogo
    ? await pdf.embedPng(await readFile(path.join(process.cwd(),"public/brand/usatii-media-orb-icon.png")))
    : null;
  const clean=value=>String(value).replaceAll('·',' | ').replace(/[\u2010-\u2015]/g,'-').replace(/[^\x20-\x7e\xa0-\xff]/g,'?');
  for(const commands of invoiceLayout(definition,options)){
    const page=pdf.addPage([612,792]);
    for(const c of commands){
      if(c.type==='image')page.drawImage(logo,{x:c.x,y:792-c.y-c.height,width:c.width,height:c.height});
      else if(c.type==='line')page.drawLine({start:{x:c.x,y:792-c.y},end:{x:c.end,y:792-c.y},thickness:.5,color:rgb(.82,.83,.85),...(c.dashed?{dashArray:[2,2]}:{})});
      else {const font=c.bold?bold:regular,value=clean(c.value),width=font.widthOfTextAtSize(value,c.size),hex=c.color.slice(1),color=rgb(...[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)/255));page.drawText(value,{x:c.align==='right'?c.x-width:c.x,y:792-c.y,size:c.size,font,color});}
    }
  }
  pdf.setTitle(options.future!==undefined||options.draftLabel===false?'Invoice':'Draft invoice');
  return Buffer.from(await pdf.save());
}
