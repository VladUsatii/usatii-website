"use client";
import { useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { useDismissibleLayer } from "@/components/dashboard/useDismissibleLayer";
import styles from "./Selector.module.css";
export default function FilterPopover({icon:Icon,label,children,className,menuClassName,iconOnly=false}) {
 const [open,setOpen]=useState(false),trigger=useRef(null),reduce=useReducedMotion(),root=useDismissibleLayer(open,()=>setOpen(false));
 return <div ref={root} className={className}><button ref={trigger} type="button" className={styles.trigger} aria-label={label} title={iconOnly?label:undefined} aria-expanded={open} aria-haspopup="dialog" onClick={()=>setOpen(!open)}>{Icon&&<Icon size={14}/>}{!iconOnly&&label}<motion.span animate={{rotate:open?180:0}} transition={{duration:reduce?0:.16}}><ChevronDown size={13}/></motion.span></button><AnimatePresence>{open&&<motion.div role="dialog" aria-label={`${label} filters`} className={`${styles.actionMenu} ${menuClassName || ""}`} initial={{opacity:0,y:reduce?0:-4}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduce?0:-3}} transition={{duration:reduce?0:.14}}>{typeof children==="function" ? children(()=>setOpen(false)) : children}</motion.div>}</AnimatePresence></div>;
}
