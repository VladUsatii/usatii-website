'use client';
import {cloneElement,useEffect,useId,useState} from 'react';
import {createPortal} from 'react-dom';
import {AnimatePresence,motion,useReducedMotion} from 'framer-motion';
export default function AutomationTooltip({label,children}){
 const [position,setPosition]=useState(null),id=useId(),reduced=useReducedMotion();
 function show(event){const rect=event.currentTarget.getBoundingClientRect(),width=Math.min(280,label.length*7+20);setPosition({container:event.currentTarget.closest('dialog') || document.body,left:Math.max(width/2+8,Math.min(window.innerWidth-width/2-8,rect.left+rect.width/2)),top:rect.bottom+40<window.innerHeight?rect.bottom+6:Math.max(8,rect.top-36)});}
 useEffect(()=>{if(!position)return;const hide=()=>setPosition(null);window.addEventListener('scroll',hide,true);window.addEventListener('resize',hide);return()=>{window.removeEventListener('scroll',hide,true);window.removeEventListener('resize',hide);};},[position]);
 const props=children.props;
 return <>{cloneElement(children,{title:undefined,'aria-describedby':position?id:props['aria-describedby'],onPointerEnter:event=>{props.onPointerEnter?.(event);show(event);},onPointerLeave:event=>{props.onPointerLeave?.(event);setPosition(null);},onFocus:event=>{props.onFocus?.(event);show(event);},onBlur:event=>{props.onBlur?.(event);setPosition(null);},onKeyDown:event=>{props.onKeyDown?.(event);if(event.key==='Escape')setPosition(null);}})}{typeof document!=='undefined'&&createPortal(<AnimatePresence>{position&&<motion.div id={id} role="tooltip" initial={{opacity:0,y:reduced?0:2}} animate={{opacity:1,y:0}} exit={{opacity:0}} transition={{duration:reduced?0:.12}} style={{position:'fixed',zIndex:12000,left:position.left,top:position.top,x:'-50%',whiteSpace:'pre-line',overflowWrap:'anywhere',maxWidth:'min(280px, calc(100vw - 16px))',width:'max-content',pointerEvents:'none',borderRadius:6,padding:'6px 9px',background:'#323338',color:'white',fontSize:12,lineHeight:'18px',fontFamily:'var(--font-sans),sans-serif',boxShadow:'0 3px 10px #0002'}}>{label}</motion.div>}</AnimatePresence>,position?.container || document.body)}</>;
}
