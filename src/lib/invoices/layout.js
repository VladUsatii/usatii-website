import { invoiceSubtotal, lineAmount, money } from './model';

// Letter-size coordinates measured from the live QBO invoice PDF (39915).
// The SVG editor preview and PDF renderer consume the same drawing instructions.
export function invoiceLayout(draft, {number, balance, payment=0, schedule, future, settled=false, tax=0, total:confirmedTotal, termName='', draftLabel=true}={}) {
  const t=draft.template, pages=[];
  const wrap=(value,width,size)=>String(value||'').split('\n').flatMap(paragraph=>{
    const words=paragraph.split(/\s+/), lines=[];let line='';
    for(const word of words){if(line.length+word.length>width/(size*.52)&&line){lines.push(line);line=word;}else line=[line,word].filter(Boolean).join(' ');}return [...lines,line];
  });
  let commands=[],y=0;
  const text=(value,x,y,size=9,bold=false,align='left',color=t.accent)=>commands.push({type:'text',value:String(value||''),x,y,size,bold,align,color});
  const rule=(y,x=45,end=567,dashed=false)=>commands.push({type:'line',x,end,y,dashed});
  const start=()=>{commands=[];pages.push(commands);
    text(t.title,32,40,13,true); text(t.companyName,32,53,8,true);
    t.companyAddress.split('\n').forEach((v,i)=>text(v,32,65+i*11,8));
    [t.companyEmail,t.companyPhone,t.license].filter(Boolean).forEach((v,i)=>text(v,174,52+i*12,8));
    if(t.showLogo)commands.push({type:'image',x:476,y:22,width:91,height:91});
    text(draft.projectName,32,151,11);
    text(t.billToLabel,32,164,8,true);text(draft.billToName,32,178,9);
    draft.billingAddress.split('\n').slice(0,5).forEach((v,i)=>text(v,32,192+i*13,9));
    rule(242,32,575,true); text(t.detailsLabel,32,274,9,true);
    const date=v=>v?`${v.slice(5,7)}/${v.slice(8,10)}/${v.slice(0,4)}`:'';
    const invoiceNumber=number ?? (draft.invoiceNumber || (draftLabel && future===undefined?'DRAFT':''));
    [invoiceNumber && `Invoice no.: ${invoiceNumber}`,`Terms: ${termName|| (t.termDays?`Net ${t.termDays}`:'Due on receipt')}`,`Invoice date: ${date(draft.invoiceDate)}`,draft.dueDate && `Due date: ${date(draft.dueDate)}`].filter(Boolean).forEach((v,i)=>text(v,32,289+i*14,9));
    text('#',27,379,8);text(t.productLabel,45,379,9);text(t.descriptionLabel,207,379,9);text('Qty',436,379,9,false,'right');text('Rate',504,379,9,false,'right');text('Amount',566,379,9,false,'right');rule(391); y=407;
  };
  start();
  draft.lines.forEach((line,index)=>{
    const description=wrap(line.description,190,8),name=wrap(line.itemName||'Product / service',155,8);
    let offset=0;const count=Math.max(description.length,name.length);
    while(offset<count){
      if(y+28>650)start();
      const capacity=Math.max(1,Math.floor((650-y-14)/11)),take=Math.min(count-offset,capacity);
      text(offset?`${index+1}. (cont.)`:`${index+1}.`,offset?10:27,y,offset?6:8);
      name.slice(offset,offset+take).forEach((v,i)=>text(v,45,y+i*11,8,true));description.slice(offset,offset+take).forEach((v,i)=>text(v,207,y+i*11,8));
      if(!offset){text(line.quantity,436,y,8,false,'right');text(money(line.rate),504,y,8,false,'right');text(money(lineAmount(line)),566,y,8,false,'right');}
      y+=Math.max(28,take*11+14);rule(y-13);offset+=take;if(offset<count)start();
    }
  });
  if(schedule?.length){
    if(y+45+schedule.length*20+105>745)start();
    text("Payment schedule",45,y,10,true);y+=20;
    for(const [label,x] of [["Payment",45],["Status",171],["Date received",249],["Scheduled",401],["Received",482],["Remaining",566]])text(label,x,y,8,true,x>=401?"right":"left");
    y+=19;
    for(const row of schedule){
      text(row.label,45,y,8);text(row.status,171,y,8);text(row.date,249,y,8);
      text(money(row.scheduled),401,y,8,false,"right");text(money(row.received),482,y,8,false,"right");text(money(row.remaining),566,y,8,false,"right");y+=20;
    }
    rule(y-9);y+=7;
  }else if(y>600){start();}
  const total=confirmedTotal??invoiceSubtotal(draft)+tax;
  const adjustments=Math.round((total-invoiceSubtotal(draft)-tax)*100)/100;
  if(adjustments){text('QuickBooks adjustments',372,y,8);text(money(adjustments),567,y,9,false,'right');y+=25;}
  if(tax){text('Sales tax (QuickBooks)',372,y,8);text(money(tax),567,y,9,false,'right');y+=25;}
  text('Total',372,y,9,true);text(money(total),567,y,13,true,'right');rule(y+13,372);y+=29;
  if(payment){text('Payment',372,y,8);text(money(-payment),567,y,8,false,'right');rule(y+13,372);y+=29;}
  if(!schedule && future>0){text('Future installments',372,y,8);text(money(-future),567,y,8,false,'right');rule(y+13,372);y+=29;}
  text(settled || future!==undefined?'Balance due':draftLabel?'Draft total':'Balance due',372,y,9,true);text(money(balance??total),567,y,13,true,'right');rule(y+13,372);
  if((settled||!draftLabel)&&balance===0){text('Paid in Full',567,y+34,12,true,'right','#209c18');y+=22;}
  const oldStageMemo=future!==undefined && /^Payment stage: .+\. Remaining contract balance after this installment: .+\.$/.test(draft.memo||'');
  const footer=[oldStageMemo?'':draft.memo,t.footer,draftLabel && future===undefined?'DRAFT · Not posted to QuickBooks. Tax and final totals are confirmed by QuickBooks.':''].filter(Boolean).join('\n');
  let footerY=Math.max(y+42,560);
  for(const line of wrap(footer,530,8)){if(footerY>746){start();footerY=550;}text(line,32,footerY,8);footerY+=11;}
  return pages;
}
