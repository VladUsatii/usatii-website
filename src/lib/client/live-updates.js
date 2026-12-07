"use client";
import {startConversationLiveUpdates} from './conversation-live';
const hubs=new Map();
// One transport per authenticated browser context. UI consumers share it and
// only register their interest; feature components do not own polling loops.
export function subscribeLiveUpdates(refresh,{feature,roomId='',endpoint='/api/dashboard/realtime'}={}){
 let hub=hubs.get(endpoint);if(!hub){hub={listeners:new Map(),stop:null,timer:null,key:''};hubs.set(endpoint,hub);}
 const id=Symbol();hub.listeners.set(id,{refresh,feature,roomId,running:false,pending:false,active:true,dirty:false});
 function rebuild(){
  clearTimeout(hub.timer);hub.timer=setTimeout(()=>{
   if(!hub.listeners.size)return;
   const rooms=[...new Map([...hub.listeners.values()].filter(x=>x.roomId&&['ai','communications','permits'].includes(x.feature)).map(x=>[x.feature+':'+x.roomId,{feature:x.feature,id:x.roomId}])).values()].sort((a,b)=>(a.feature+a.id).localeCompare(b.feature+b.id));
   const key=JSON.stringify(rooms);if(hub.stop&&hub.key===key){void hub.stop.refresh?.({type:'ready'});return;}
   hub.stop?.();hub.key=key;
   const target=endpoint+(endpoint.includes('?')?'&':'?')+'rooms='+encodeURIComponent(key);
   hub.stop=startConversationLiveUpdates(async event=>{
    const all=['ready','resync','recovery'].includes(event.type);
    const feature=event.type==='communications.updated'&&event.roomId==='accounting'?'accounting'
      :event.type==='communications.updated'&&event.roomId==='permits'?'permits'
      :event.type==='communications.updated'&&event.roomId?.startsWith('permit-alerts-')?'permitAlerts'
      :event.type?.split('.')[0];
    const results=await Promise.allSettled([...hub.listeners.values()].filter(x=>all||x.dirty||(feature===x.feature&&(!x.roomId||!event.roomId||x.roomId===event.roomId))).map(async listener=>{
     if(listener.running){listener.pending=true;return;}listener.running=true;
     try{do{listener.pending=false;await listener.refresh(event);listener.dirty=false;}while(listener.pending&&listener.active);}
     catch(error){listener.dirty=true;throw error;}
     finally{listener.running=false;}
    }));
    const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
   },{endpoint:target,recoveryInterval:rooms.some(room=>room.feature==='ai')?3000:300000});
  },100);
 }
 rebuild();
 return()=>{const listener=hub.listeners.get(id);if(listener)listener.active=false;hub.listeners.delete(id);if(!hub.listeners.size){clearTimeout(hub.timer);hub.stop?.();hubs.delete(endpoint);}else rebuild();};
}
