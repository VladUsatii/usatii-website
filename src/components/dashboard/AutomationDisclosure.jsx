'use client';
import {Children,cloneElement,isValidElement,useState} from 'react';
import {motion,useReducedMotion} from 'framer-motion';
import Tooltip from './AutomationTooltip';
import {ChevronDown} from 'lucide-react';
export default function AutomationDisclosure({children,onToggle,...props}){
 const [expanded,setExpanded]=useState(Boolean(props.open)),reduced=useReducedMotion();
 return <details {...props} onToggle={event=>{if(event.target===event.currentTarget)setExpanded(event.currentTarget.open);onToggle?.(event);}}>{Children.map(children,child=>{
  if(!isValidElement(child)||child.type!=='summary')return child;
  const summary=cloneElement(child,{style:{display:'flex',alignItems:'center',gap:6,listStyle:'none',...child.props.style}},<>{child.props.children}<motion.span aria-hidden="true" style={{display:'inline-flex',flexShrink:0,color:'#728091'}} animate={{rotate:expanded?180:0}} transition={{duration:reduced?0:.16}}><ChevronDown size={14}/></motion.span></>);
  return !child.props.children&&child.props['aria-label']?<Tooltip label={child.props['aria-label']}>{summary}</Tooltip>:summary;
 })}</details>;
}
