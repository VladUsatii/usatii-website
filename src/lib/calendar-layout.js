export function calendarEventLayout(items) {
  const result=new Map();
  const sorted=items.map(item=>{
    const start=new Date(item.startsAt),end=new Date(item.endsAt||item.startsAt);
    return {key:item.occurrenceId||item.id,top:Math.max(0,Math.min(555,(start.getHours()-8)*60+start.getMinutes())),height:Math.max(48,Math.min(180,(end-start)/60000))};
  }).sort((a,b)=>a.top-b.top);
  let group=[],lanes=[],groupEnd=0;
  function flush(){for(const item of group)result.set(item.key,{...item,columns:lanes.length});group=[];lanes=[];}
  for(const item of sorted){
    if(item.top>=groupEnd)flush();
    let lane=lanes.findIndex(end=>end<=item.top);
    if(lane<0)lane=lanes.length;
    lanes[lane]=item.top+item.height;
    group.push({...item,lane});groupEnd=Math.max(...lanes);
  }
  flush();return result;
}
