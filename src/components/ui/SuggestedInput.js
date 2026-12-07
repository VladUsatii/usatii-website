"use client";
import { useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useDismissibleLayer } from "@/components/dashboard/useDismissibleLayer";
import styles from "./Selector.module.css";
export default function SuggestedInput({options,value,onChange,...props}) {
 const [open,setOpen]=useState(false),input=useRef(null),reduce=useReducedMotion(),id=useId(),root=useDismissibleLayer(open,()=>setOpen(false));
 const visible=options.filter(option=>!value||option.toLowerCase().includes(String(value).toLowerCase()));
 const choose=next=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input.current,next);onChange?.({target:input.current,currentTarget:input.current,type:'change'});input.current?.focus();setOpen(false);};
 return <div ref={root} className={styles.root} style={{display:'block',width:'100%'}}><input {...props} ref={input} value={value} onChange={event=>{onChange(event);setOpen(true);}} onFocus={()=>setOpen(true)} role="combobox" aria-autocomplete="list" aria-controls={id} aria-expanded={open&&visible.length>0} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setOpen(false);}if(event.key==='ArrowDown'){event.preventDefault();root.current?.querySelector('[role="option"]')?.focus();}}}/><AnimatePresence>{open&&visible.length>0&&<motion.div id={id} role="listbox" className={styles.suggestions} initial={{opacity:0,y:reduce?0:-4}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduce?0:-3}} transition={{duration:reduce?0:.14}}>{visible.map(option=><button className={styles.option} type="button" role="option" aria-selected={option===value} key={option} onClick={()=>choose(option)} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();input.current?.focus();setOpen(false);}if(event.key==='ArrowDown'){event.preventDefault();event.currentTarget.nextElementSibling?.focus();}if(event.key==='ArrowUp'){event.preventDefault();(event.currentTarget.previousElementSibling||input.current)?.focus();}}}>{option}</button>)}</motion.div>}</AnimatePresence></div>;
}
