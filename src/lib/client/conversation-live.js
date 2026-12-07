// Private server events are the normal path. Disconnected clients use the subscriber’s recovery interval. Heartbeats never hit Vercel/DB.
export function startConversationLiveUpdates(refresh,{endpoint,roomId=null,recoveryInterval=300000,minRefreshInterval=0}={}){
 let stopped=false,connecting=false,ticket=null,streamAbort,timer,fallback,watchdog,refreshTimer;
 let lastRefresh=-Infinity;
 let failures=0,healthy=false,running=false,pending=null,needsRecovery=false;
 const available=()=>!document.hidden&&navigator.onLine!==false;
 async function changed(event){
  if(stopped)return;
  if(running){pending={type:'resync'};return;}
  const wait=minRefreshInterval-(Date.now()-lastRefresh);
  if(wait>0){
   if(!refreshTimer)refreshTimer=setTimeout(()=>{refreshTimer=null;void changed({type:'resync'});},wait);
   return;
  }
  clearTimeout(refreshTimer);refreshTimer=null;
  lastRefresh=Date.now();running=true;
  try{await refresh(event);needsRecovery=false;}catch{needsRecovery=true;if(!fallback)recovery();}
  finally{running=false;if(pending){const next=pending;pending=null;void changed(next);}}
 }
 function recovery(){
  clearTimeout(fallback);
  fallback=setTimeout(()=>{fallback=null;if(!stopped&&(!healthy||needsRecovery)&&available())void changed({type:'recovery'});if(!stopped&&(!healthy||needsRecovery))recovery();},recoveryInterval);
 }
 async function connect(){
  if(stopped||connecting||!available())return;
  connecting=true;
  streamAbort=new AbortController();
  try{
   if(!ticket||ticket.expiresAt<Date.now()+30000){
    const response=await fetch(endpoint+(endpoint.includes('?')?'&':'?')+'live=1',{cache:'no-store',signal:streamAbort.signal});
    if(!response.ok)throw Error('Subscription unavailable');
    ticket=await response.json();
   }
   const response=await fetch(ticket.url,{headers:{Authorization:'Bearer '+ticket.token},cache:'no-store',signal:streamAbort.signal});
   if(response.status===401)ticket=null;
   if(!response.ok||!response.body)throw Error('Live connection unavailable');
   healthy=true;failures=0;clearTimeout(fallback);fallback=null;
   const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
   const watch=()=>{clearTimeout(watchdog);watchdog=setTimeout(()=>streamAbort?.abort(),75000);};watch();
   while(!stopped){
    const {done,value}=await reader.read();if(done)break;watch();
    buffer+=decoder.decode(value,{stream:true}).replace(/\r\n/g,'\n');
    if(buffer.length>65536)throw Error('Invalid event frame');
    let split;
    while((split=buffer.indexOf('\n\n'))>=0){
     const frame=buffer.slice(0,split);buffer=buffer.slice(split+2);
     const data=frame.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trim()).join('\n');
     if(!data)continue;
     try{const event=JSON.parse(data);if(event.type==='ready'||event.type==='resync'||!roomId||event.roomId===roomId)void changed(event);}catch{/* Ignore malformed frames; history remains authoritative. */}
    }
   }
  }catch{/* Reconnect only the relay, without repeatedly reading the database. */}
  finally{
   connecting=false;healthy=false;clearTimeout(watchdog);
   if(!stopped&&available()){
    if(!fallback)recovery();
    timer=setTimeout(()=>void connect(),Math.min(30000,1000*2**Math.min(failures++,5))+Math.random()*500);
   }
  }
 }
 const resume=()=>{
  clearTimeout(timer);
  if(!available()){streamAbort?.abort();clearTimeout(fallback);fallback=null;return;}
  if(!connecting)void connect();
 };
 document.addEventListener('visibilitychange',resume);window.addEventListener('online',resume);window.addEventListener('offline',resume);window.addEventListener('focus',resume);
 void connect();
 const stop=()=>{stopped=true;streamAbort?.abort();clearTimeout(timer);clearTimeout(fallback);clearTimeout(watchdog);clearTimeout(refreshTimer);document.removeEventListener('visibilitychange',resume);window.removeEventListener('online',resume);window.removeEventListener('offline',resume);window.removeEventListener('focus',resume);};
 stop.refresh=changed;return stop;
}
export function mergeConversationReplies(current,incoming){
 return [...new Map([...(current||[]),...(incoming||[])].map(reply=>[reply.id,reply])).values()].sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt)||a.id.localeCompare(b.id));
}
