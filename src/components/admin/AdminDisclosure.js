'use client';
import { Children, useId, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AdminIcon } from './AdminIcon';

export function AdminDisclosure({children,className='',open:initialOpen=false}) {
  const [open,setOpen]=useState(initialOpen);
  const id=useId(),reduce=useReducedMotion();
  const [summary,...content]=Children.toArray(children);
  const {children:label,className:summaryClass='',...props}=summary.props;
  const duration=reduce?0:.14;
  return <div className={className} data-open={open}>
    <button {...props} type="button" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(value=>!value)} className={`admin-disclosure-toggle ${summaryClass}`}>
      <span className="admin-disclosure-label">{label}</span>
      <motion.span animate={{rotate:open?180:0}} transition={{duration}} className="inline-flex shrink-0 text-neutral-400"><AdminIcon name="chevron" size={14}/></motion.span>
    </button>
    <AnimatePresence initial={false}>{open&&<motion.div key="body" id={id} initial={{height:0,opacity:0}} animate={{height:'auto',opacity:1}} exit={{height:0,opacity:0}} transition={{duration,ease:'easeInOut'}} style={{overflow:'hidden'}}>{content}</motion.div>}</AnimatePresence>
  </div>;
}
