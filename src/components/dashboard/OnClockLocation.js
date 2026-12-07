'use client';
import { useEffect } from 'react';
import { getClockLocation } from '@/lib/time/client-location';
export default function OnClockLocation({enabled}) {
  useEffect(()=>{
    if(!enabled)return;
    let cancelled=false,pending=false;
    async function sample(){
      if(cancelled||pending||document.visibilityState!=='visible')return;
      pending=true;
      try {
        const location=await getClockLocation();
        if(cancelled)return;
        const response=await fetch('/api/dashboard/time/location',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(location)});
        if(!response.ok)throw new Error('Location report could not be saved.');
      }catch{
        // Background location is best-effort; retry on the next sample silently.
      }finally{pending=false;}
    }
    void sample();const timer=setInterval(sample,60000);
    document.addEventListener('visibilitychange',sample);
    return()=>{cancelled=true;clearInterval(timer);document.removeEventListener('visibilitychange',sample);};
  },[enabled]);
  return null;
}
