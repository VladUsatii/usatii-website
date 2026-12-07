"use client";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { easternDay, nearbyPaypalPeriods, overlapsRange } from "@/lib/time/paypal-periods";
import {isWithinDismissibleLayer} from "./useDismissibleLayer";
import WorkSelect from "./WorkSelect";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import styles from "./TimecardLayout.module.css";

const dayKey = (date) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
const day = (key) => new Date(`${key}T12:00:00`);
const label = (key) => day(key).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"});
export function TimecardDateRange({ fromDay, setFromDay, throughDay, setThroughDay, blockedRanges = [], invoice = false, accounting = false, iconLabel, savedPeriods, onSelectPeriod, onPickPayPeriod, periodPresets, allowFuture = false }) {
  const [open,setOpen]=useState(false),[month,setMonth]=useState(new Date()),[start,setStart]=useState(""),[end,setEnd]=useState("");
  const [offsetLeft,setOffsetLeft]=useState(0);
  const reduceMotion = useReducedMotion();
  const root=useRef(null), today=easternDay(new Date());
  useEffect(()=>{
    if(!open)return;
    const close=(event)=>{if(!isWithinDismissibleLayer(event.target,[root.current]))setOpen(false);};
    const escape=(event)=>{if(event.key==="Escape"&&!event.defaultPrevented){setOpen(false);root.current?.querySelector("button")?.focus();}};
    document.addEventListener("pointerdown",close);document.addEventListener("keydown",escape);
    return()=>{document.removeEventListener("pointerdown",close);document.removeEventListener("keydown",escape);};
  },[open]);
  function apply(first,last){setFromDay(first);setThroughDay(last);setOpen(false);root.current?.querySelector("button")?.focus();}
  function preset(kind){
    const now=new Date(),first=new Date(now),last=new Date(now);
    if(kind==="week")first.setDate(now.getDate()-((now.getDay()+6)%7));
    if(kind==="lastWeek"){first.setDate(now.getDate()-((now.getDay()+6)%7)-7);last.setTime(first.getTime());last.setDate(first.getDate()+6);}
    if(kind==="month")first.setDate(1);
    if(kind==="lastMonth"){first.setMonth(now.getMonth()-1,1);last.setDate(0);}
    if(kind==="30")first.setDate(now.getDate()-29);
    apply(dayKey(first),dayKey(last));
  }
  const periods = periodPresets ?? (accounting ? [] : nearbyPaypalPeriods());
  const blocked = (first, last) => overlapsRange(blockedRanges, first, last);
  function unavailableDay(key) {
    return (!accounting && !allowFuture && !onPickPayPeriod && key > today) || blocked(key, key);
  }
  const tooLong = !accounting && Date.parse(end) - Date.parse(start) > (invoice ? 364 : 365) * 86400000;
  const offset=(new Date(month.getFullYear(),month.getMonth(),1).getDay()+6)%7;
  const count=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
  function choose(key){if(onPickPayPeriod){onPickPayPeriod(key);setOpen(false);return;}if(savedPeriods){const match=savedPeriods.find(period=>period.startDay<=key && period.endDay>=key);if(match){onSelectPeriod(match.id);setOpen(false);}return;}if(!start||end){setStart(key);setEnd("");}else if(key<start){setEnd(start);setStart(key);}else setEnd(key);}
  return <div ref={root} className={styles.range}>
    <button type="button" aria-label={iconLabel} title={iconLabel} className={styles.rangeButton} aria-haspopup="dialog" aria-expanded={open} onClick={()=>{if(iconLabel){const left=root.current.getBoundingClientRect().left;const width=window.innerWidth<=560?Math.min(352,window.innerWidth-28):Math.min(502,window.innerWidth-52);setOffsetLeft(Math.min(0,window.innerWidth-14-width-left));}setStart(invoice ? "" : fromDay);setEnd(invoice ? "" : throughDay);if(fromDay)setMonth(day(fromDay));setOpen(!open);}}><CalendarDays size={15}/>{!iconLabel && <>{invoice && "Custom date range · "}{fromDay&&throughDay?`${label(fromDay)} – ${label(throughDay)}`:accounting?"All dates":"Last 30 days"}<motion.span className={styles.rangeChevron} aria-hidden="true" animate={{ rotate: open ? 180 : 0 }} transition={{ duration: reduceMotion ? 0 : .16 }}><ChevronDown size={14}/></motion.span></>}</button>
    <AnimatePresence>{open?<motion.div initial={{opacity:0,y:reduceMotion?0:-6}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduceMotion?0:-4}} transition={{duration:reduceMotion?0:0.16}} style={iconLabel?{left:offsetLeft}:undefined} className={styles.popover} role="dialog" aria-label={accounting?"Choose accounting date range":"Choose timecard date range"}>
      <div className={styles.presets}>{savedPeriods?.map(period=><button type="button" key={period.id} aria-pressed={period.selected} onClick={()=>{onSelectPeriod(period.id);setOpen(false);}}>{period.label}</button>)}{accounting && !savedPeriods && <button type="button" onClick={()=>apply("","")}>All dates</button>}{periods.map(period => <button type="button" key={period.startDay}
        disabled={blocked(period.startDay,period.endDay)}
        onClick={()=>onPickPayPeriod ? choose(period.startDay) : apply(period.startDay,period.endDay)}>
        {label(period.startDay)} – {label(period.endDay)}{period.payday && ` · Pay ${label(period.payday)}`}
      </button>)}{!invoice && !savedPeriods && !onPickPayPeriod && [["today","Today"],["week","This week"],["lastWeek","Last week"],["month","This month"],["lastMonth","Last month"],["30","Last 30 days"]].map(([id,title])=><button type="button" key={id} onClick={()=>preset(id)}>{title}</button>)}</div>
      <div className={styles.calendar}>{invoice ? <p className="mb-1 text-sm font-medium">Custom range</p> : null}<div className={styles.month}><button type="button" aria-label="Previous month" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><ChevronLeft size={16}/></button><WorkSelect label="Date range month" value={String(month.getMonth())} onChange={value=>setMonth(new Date(month.getFullYear(),Number(value),1))} options={Array.from({length:12},(_,i)=>({value:String(i),label:new Date(month.getFullYear(),i,1).toLocaleDateString(undefined,{month:"long",year:"numeric"})}))}/><button type="button" aria-label="Next month" disabled={!allowFuture && !onPickPayPeriod && !accounting && month.getFullYear()===new Date().getFullYear()&&month.getMonth()===new Date().getMonth()} onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><ChevronRight size={16}/></button></div>
      <div className={styles.days}>{["M","T","W","T","F","S","S"].map((name,index)=><span key={index}>{name}</span>)}{Array.from({length:offset},(_,index)=><span key={`blank-${index}`}/>)}{Array.from({length:count},(_,index)=>{const date=new Date(month.getFullYear(),month.getMonth(),index+1),key=dayKey(date);return <button type="button" key={key} disabled={unavailableDay(key) || (savedPeriods && !savedPeriods.some(period=>period.startDay<=key && period.endDay>=key))} aria-label={label(key)} aria-pressed={key===start||key===end} className={blocked(key,key)?"":key===start||key===end?styles.endpoint:start&&end&&key>start&&key<end?styles.inRange:""} onClick={()=>choose(key)}>{index+1}</button>;})}</div>
      {!savedPeriods && !onPickPayPeriod && <div className={styles.rangeFooter}><span>{start && end && blocked(start,end) ? "Range includes unavailable days" : start?(end?"Range selected":"Choose end date"):"Choose start date"}</span><button type="button" className={styles.apply} disabled={!start||!end||blocked(start,end)||tooLong} onClick={()=>apply(start,end)}>Apply</button></div>}</div>
    </motion.div>:null}</AnimatePresence>
  </div>;
}
