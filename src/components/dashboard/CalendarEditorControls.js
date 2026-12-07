"use client";
import SuggestedInput from "@/components/ui/SuggestedInput";
import DateInput from "@/components/ui/DateTimeSelector";

import SiteSelect from "@/components/ui/Selector";

import { useEffect, useRef, useState } from 'react';

const control = 'mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3';
export function CalendarDateTime({ label, value='', onChange, error='', required }) {
  const [date,time='09:00'] = value.split('T');
  const times = Array.from({length:96},(_,i)=>`${String(Math.floor(i/4)).padStart(2,'0')}:${String(i%4*15).padStart(2,'0')}`);
  if (time && !times.includes(time)) times.push(time); // Preserve imported off-grid times until explicitly changed.
  times.sort();
  return <fieldset className="min-w-0 text-sm font-medium text-slate-700"><legend>{label}</legend><div className="grid grid-cols-[minmax(0,1fr)_110px] gap-2"><DateInput aria-label={label} type="date" required={required} value={date||''} aria-invalid={Boolean(error)} onChange={e=>onChange(`${e.target.value}T${time}`)} className={control}/><SiteSelect aria-label={`${label} time`} value={time} onChange={e=>onChange(`${date}T${e.target.value}`)} className={control}>{times.map(t=><option key={t}>{t}</option>)}</SiteSelect></div>{error?<p className="mt-1 text-xs text-rose-600">{error}</p>:null}</fieldset>;
}
export function DescriptionInput({ value, onChange }) {
  const recognition = useRef(null);
  const [listening,setListening] = useState(false),[message,setMessage]=useState('');
  useEffect(()=>()=>{recognition.current?.abort();},[]);
  function dictate() {
    if(listening){recognition.current?.stop();return;}
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if(!Speech){setMessage('Voice typing is unavailable in this browser. Use your device keyboard dictation or type below.');return;}
    const engine = new Speech(); recognition.current=engine; engine.continuous=true; engine.interimResults=false; engine.lang=navigator.language||'en-US';
    engine.onresult=e=>{let text='';for(let i=e.resultIndex;i<e.results.length;i++)if(e.results[i].isFinal)text+=e.results[i][0].transcript+' ';onChange(current=>`${current||''}${current?' ':''}${text.trim()}`);};
    engine.onend=()=>setListening(false);engine.onerror=e=>{setListening(false);setMessage(e.error==='not-allowed'?'Microphone access was denied. Allow access to dictate.':'Dictation stopped. Try again or type below.');};
    try {engine.start();setListening(true);setMessage('');}catch{setMessage('Could not start dictation. Try again.');}
  }
  return <div className="md:col-span-2"><div className="flex items-center justify-between gap-3"><label htmlFor="calendar-description" className="text-sm font-medium text-slate-700">Shared description</label><button type="button" aria-pressed={listening} onClick={dictate} className="rounded-lg border px-3 py-2 text-sm">{listening?'Stop dictation':'Speak description'}</button></div><textarea id="calendar-description" className="mt-1 min-h-28 w-full rounded-lg border border-slate-300 p-3" value={value} onChange={e=>onChange(e.target.value)}/><p role="status" className="text-xs text-slate-500">{message||(listening?'Listening…':'')}</p></div>;
}
export function CalendarLocation({ value, onChange, suggestions=[] }) {
  const [preview,setPreview]=useState(value);
  useEffect(()=>{const timer=setTimeout(()=>setPreview(value),600);return()=>clearTimeout(timer);},[value]);
  return <div className="md:col-span-2"><label className="text-sm font-medium text-slate-700">Location<SuggestedInput options={[...new Set(suggestions)].filter(Boolean)} value={value} onChange={e=>onChange(e.target.value)} placeholder="Enter an address or choose a recent location" className={control}/></label>{preview?.trim()?<div className="mt-2 overflow-hidden rounded-xl border"><iframe title="Event location map" className="h-44 w-full border-0" loading="lazy" referrerPolicy="no-referrer-when-downgrade" src={`https://maps.google.com/maps?q=${encodeURIComponent(preview)}&z=15&output=embed`}/><a className="block p-2 text-xs text-blue-700" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(preview)}`} target="_blank" rel="noreferrer">Verify location in Google Maps</a></div>:null}</div>;
}
