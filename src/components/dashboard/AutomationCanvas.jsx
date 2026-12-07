'use client';
import {useCallback,useEffect,useImperativeHandle,useMemo,useRef,useState} from 'react';
import {Zap,SlidersHorizontal,Filter,GitBranch,Repeat2,Merge,Clock3,ClipboardCheck,Database,Workflow,Plug,Users,Code2,MessageSquare,HelpCircle,StickyNote,ZoomIn,ZoomOut,Scan,Hand,MousePointer2,ChevronRight,ChevronDown,CheckCircle2,AlertCircle} from 'lucide-react';
import {BLOCKS,mappingLoopScopes} from '@/lib/automations/definition';
import {arrangeBlocks} from '@/lib/automations/editor';
import {NATIVE_ACTIONS} from '@/lib/automations/native-actions';
import styles from './AutomationsTab.module.css';
import Tooltip from './AutomationTooltip';
import {StepProgress,stepActivity} from './AutomationRunProgress';

import {annotationKinds, annotationWidth, boardAnnotations} from '@/lib/automations/annotations';
import {AutomationAnnotation, AnnotationEditor} from './AutomationAnnotation';

export const blockIcons={trigger:Zap,transform:SlidersHorizontal,filter:Filter,branch:GitBranch,switch:GitBranch,paths:GitBranch,loop:Repeat2,join:Merge,delay:Clock3,approval:ClipboardCheck,state:Database,subworkflow:Workflow,request:Plug,native:Users,code:Code2,ai:MessageSquare,unsupported:HelpCircle};
const clamp=value=>Math.max(.08,Math.min(2,value));
function routes(node){if(node.type==='branch')return ['true','false'];if(node.type==='filter')return ['true'];if(node.type==='loop')return ['body','done'];if(['paths','switch'].includes(node.type))return [...(node.config.cases || []).map(path=>path.id),'default'];return [undefined];}
function routeLabel(node,route){return ({true:'Yes',false:'No',body:'Each',done:'Done',default:'Otherwise',error:'Error'})[route] || node.config.cases?.find(path=>path.id===route)?.name || route || '';}
function IconButton({label,Icon,...props}){return <Tooltip label={label}><button type="button" className={styles.iconButton} aria-label={label} {...props}><Icon size={16} strokeWidth={1.6} aria-hidden="true" /></button></Tooltip>;}

export function AutomationCanvas({canvasRef,definition,canEdit,selection,search='',history=[],run,actions=[],onSelect,onPreview,onCommitDrag,onChange,onConnect,onContextMenu,onShortcut,renderSubworkflow}) {
  const fallback=useMemo(()=>arrangeBlocks(definition).layout,[definition]),board=useRef(null),drag=useRef(null),pan=useRef(null),wireRef=useRef(null),localRef=useRef(null);
  const controls=canvasRef || localRef;
  const [view,setView]=useState({x:0,y:0,zoom:1}),[hand,setHand]=useState(false),[space,setSpace]=useState(false),[wire,setWire]=useState(null);
  const annotations=useMemo(()=>boardAnnotations(definition).filter(item=>Object.hasOwn(annotationKinds,item?.kind)),[definition]);
  const [editing,setEditing]=useState(null);
  function addAnnotation(kind='note', point) {
    if (!canEdit) return;
    const center=point || {x:((board.current?.clientWidth || 800)/2-view.x)/view.zoom-annotationWidth/2,y:((board.current?.clientHeight || 560)/2-view.y)/view.zoom};
    setEditing({id:crypto.randomUUID(),kind,color:'sand',text:'',...center});
  }
  function saveAnnotation(item) {
    if (!canEdit) return;
    const updated=annotations.some(a=>a.id===item.id)?annotations.map(a=>a.id===item.id?item:a):[...annotations,item];
    onChange({...definition,annotations:updated});
    setEditing(null);
  }
  const position=useCallback(id=>definition.layout?.[id] || fallback[id] || {x:80,y:80},[definition.layout,fallback]);
  const scopes=new Map(definition.nodes.map(node=>[node.id,mappingLoopScopes(definition,node.id)]));
  const collapsed=new Set(definition.nodes.filter(node=>node.type==='loop'&&definition.layout?.[node.id]?.collapsed).map(node=>node.id));
  const visible=definition.nodes.filter(node=>!scopes.get(node.id).some(id=>collapsed.has(id))),visibleIds=new Set(visible.map(node=>node.id));
  const matches=visible.filter(node=>String(node.name || BLOCKS[node.type]?.label || node.id).toLowerCase().includes(search.toLowerCase())),focusId=search&&matches.length===1?matches[0].id:null;
  const focus=useCallback(value=>{const point=typeof value==='string'?position(value):value;setView(current=>({...current,x:(board.current?.clientWidth || 800)/2-(point.x+95)*current.zoom,y:(board.current?.clientHeight || 560)/2-(point.y+36)*current.zoom}));},[position]);
  const fit=useCallback(()=>{const nodes=definition.nodes.filter(node=>!mappingLoopScopes(definition,node.id).some(id=>definition.layout?.[id]?.collapsed));if(!nodes.length)return;const points=[...nodes.map(node=>({...position(node.id),w:190,h:72})),...annotations.map(a=>({...a,w:annotationWidth,h:annotationKinds[a.kind].height}))],left=Math.min(...points.map(point=>point.x)),top=Math.min(...points.map(point=>point.y)),width=Math.max(...points.map(point=>point.x+point.w))-left,height=Math.max(...points.map(point=>point.y+point.h))-top,bw=board.current?.clientWidth || 800,bh=board.current?.clientHeight || 560,zoom=clamp(Math.min(1,(bw-96)/Math.max(190,width),(bh-96)/Math.max(72,height)));setView({zoom,x:(bw-width*zoom)/2-left*zoom,y:(bh-height*zoom)/2-top*zoom});},[definition,position,annotations]);
  useImperativeHandle(controls,()=>({focusNode:focus,fit,addAnnotation}));
  useEffect(()=>{const timer=setTimeout(()=>controls.current?.fit(),0);return()=>clearTimeout(timer);},[controls]);
  useEffect(()=>{if(!focusId)return;const timer=setTimeout(()=>controls.current?.focusNode(focusId),0);return()=>clearTimeout(timer);},[focusId,controls]);
  useEffect(()=>{const element=board.current;if(!element)return;const wheel=event=>{event.preventDefault();const bounds=element.getBoundingClientRect();setView(current=>{if(event.ctrlKey||event.metaKey){const zoom=clamp(current.zoom*Math.exp(-event.deltaY*.005)),x=event.clientX-bounds.left,y=event.clientY-bounds.top;return {zoom,x:x-(x-current.x)*zoom/current.zoom,y:y-(y-current.y)*zoom/current.zoom};}return {...current,x:current.x-event.deltaX,y:current.y-event.deltaY};});};element.addEventListener('wheel',wheel,{passive:false});return()=>element.removeEventListener('wheel',wheel);},[]);
  function world(event){const bounds=board.current.getBoundingClientRect();return {x:(event.clientX-bounds.left-view.x)/view.zoom,y:(event.clientY-bounds.top-view.y)/view.zoom};}
  function zoomBy(factor){const x=(board.current?.clientWidth || 800)/2,y=(board.current?.clientHeight || 560)/2;setView(current=>{const zoom=clamp(current.zoom*factor);return {zoom,x:x-(x-current.x)*zoom/current.zoom,y:y-(y-current.y)*zoom/current.zoom};});}
  function port(id,input=false,index=0,count=1){
    const point=position(id),edges=definition.edges.filter(edge=>input?edge.target===id:edge.source===id),other=edges.map(edge=>position(input?edge.source:edge.target));
    const horizontal=other.length&&Math.abs(other.reduce((sum,p)=>sum+p.x-point.x,0)/other.length)>Math.abs(other.reduce((sum,p)=>sum+p.y-point.y,0)/other.length);
    const fraction=(index+1)/(count+1);
    return horizontal?{x:point.x+(input?0:190),y:point.y+72*fraction,dx:input?-1:1,dy:0,style:{left:input?'0%':'100%',top:`${100*fraction}%`,transform:'translate(-50%,-50%)'}}:{x:point.x+190*fraction,y:point.y+(input?0:72),dx:0,dy:input?-1:1,style:{left:`${100*fraction}%`,top:input?'0%':'100%',transform:'translate(-50%,-50%)'}};
  }
  function curve(a,b){const bend=Math.max(48,Math.min(180,Math.hypot(b.x-a.x,b.y-a.y)/2));return `M${a.x},${a.y} C${a.x+a.dx*bend},${a.y+a.dy*bend} ${b.x+b.dx*bend},${b.y+b.dy*bend} ${b.x},${b.y}`;}
  function endDrag(){const current=drag.current;drag.current=null;if(current?.moved)onCommitDrag(current.before);}
  function connect(target){const current=wireRef.current;wireRef.current=null;setWire(null);if(current&&current.source!==target)onConnect({source:current.source,target,...(current.route!==undefined?{route:current.route}:{})});}
  function beginWire(event,node,route,index,count){event.stopPropagation();event.preventDefault();if(!canEdit)return;const start=port(node.id,false,index,count),current={source:node.id,route,start,point:{...start}};wireRef.current=current;setWire(current);board.current?.setPointerCapture?.(event.pointerId);}
  function context(event,edge){event.preventDefault();event.stopPropagation();onContextMenu(event,world(event),Boolean(event.target.closest?.('[data-automation-node]')),edge);}
  return <div className={styles.canvasFrame}>
    <div ref={board} data-automation-context-menu className={styles.board} aria-label="Workflow board" tabIndex={0} data-pan={hand||space} onContextMenu={event=>context(event)}
      onKeyDown={event=>{if(['INPUT','TEXTAREA','SELECT','BUTTON'].includes(event.target.tagName))return;if(event.key==='Escape'){wireRef.current=null;setWire(null);setHand(false);}else if(event.key===' '){event.preventDefault();setSpace(true);}else if(event.key==='+'||event.key==='='){event.preventDefault();zoomBy(1.2);}else if(event.key==='-'){event.preventDefault();zoomBy(1/1.2);}else if(event.key==='0'){event.preventDefault();fit();}else onShortcut(event);}}
      onKeyUp={event=>{if(event.key===' ')setSpace(false);}} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setSpace(false);}}
      onPointerDown={event=>{if((hand||space||event.button===1)&&!event.target.closest('button,input,select,textarea')){event.preventDefault();pan.current={x:event.clientX,y:event.clientY,before:view};board.current.setPointerCapture?.(event.pointerId);}}}
      onPointerMove={event=>{if(pan.current){const current=pan.current;setView({...current.before,x:current.before.x+event.clientX-current.x,y:current.before.y+event.clientY-current.y});}else if(wireRef.current){const next={...wireRef.current,point:world(event)};wireRef.current=next;setWire(next);}}}
      onPointerUp={event=>{pan.current=null;if(wireRef.current){const target=document.elementFromPoint?.(event.clientX,event.clientY)?.closest('[data-automation-node]')?.dataset.automationNode;if(target&&target!==wireRef.current.source)connect(target);}}} onPointerCancel={()=>{pan.current=null;endDrag();wireRef.current=null;setWire(null);}}>
      <div className={styles.surface} style={{width:Math.max(1100,...visible.map(node=>position(node.id).x+850)),height:Math.max(1200,...visible.map(node=>position(node.id).y+600)),transform:`translate(${view.x}px,${view.y}px) scale(${view.zoom})`}}>
        {definition.nodes.filter(node=>node.type==='loop'&&!collapsed.has(node.id)).map(loop=>{const points=visible.filter(node=>scopes.get(node.id).includes(loop.id)).map(node=>position(node.id));if(!points.length)return null;const x=Math.min(...points.map(point=>point.x))-20,y=Math.min(...points.map(point=>point.y))-20;return <div key={loop.id} aria-hidden="true" className={styles.loopRegion} style={{left:x,top:y,width:Math.max(...points.map(point=>point.x))+210-x,height:Math.max(...points.map(point=>point.y))+92-y}} />;})}
        <svg className={styles.wires} width="100%" height="100%" aria-hidden="true"><defs><marker id="automation-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="none" stroke="#a3a3a3" /></marker></defs>
          {definition.edges.filter(edge=>visibleIds.has(edge.source)&&visibleIds.has(edge.target)).map((edge,index)=>{const source=definition.nodes.find(node=>node.id===edge.source),outputs=routes(source),portIndex=Math.max(0,outputs.indexOf(edge.route)),a=port(edge.source,false,portIndex,outputs.length),b=port(edge.target,true),x=a.x,y=a.y,tx=b.x,ty=b.y,path=curve(a,b),label=routeLabel(source,edge.route),last=history.filter(entry=>entry.nodeId===edge.source).at(-1),active=last?.status==='succeeded'&&(last.route==null||Array.isArray(last.route)?last?.route==null||last.route.includes(edge.route):last.route===edge.route);return <g key={`${edge.source}:${edge.target}:${edge.route}:${index}`}><path d={path} stroke="transparent" strokeWidth="16" fill="none" style={{pointerEvents:'stroke',cursor:'context-menu'}} onContextMenu={event=>context(event,edge)} /><path d={path} fill="none" stroke={active?'#75917a':'#b8b8b8'} strokeWidth={active?2:1.4} markerEnd="url(#automation-arrow)" />{label&&<g transform={`translate(${(x+tx)/2},${(y+ty)/2})`}><rect x={-Math.min(170,label.length*6+16)/2} y="-9" width={Math.min(170,label.length*6+16)} height="18" rx="8" fill="#fafafa" stroke="#e5e5e5" /><text textAnchor="middle" dominantBaseline="central" fill="#737373" fontSize="10">{label.slice(0,25)}</text></g>}</g>;})}
          {wire&&<path d={curve(wire.start,{...wire.point,dx:-wire.start.dx,dy:-wire.start.dy})} fill="none" stroke="#737373" strokeDasharray="4 4" strokeWidth="1.5" />}
        </svg>
        {annotations.map(item=><AutomationAnnotation key={item.id} item={item} editable={canEdit&&!hand&&!space} zoom={view.zoom} onMove={saveAnnotation} onEdit={setEditing} />)}
        {visible.map(node=>{const point=position(node.id),Icon=blockIcons[node.type] || HelpCircle,activity=run?stepActivity(run,node):null,status=activity?.status || history.filter(entry=>entry.nodeId===node.id).at(-1)?.status,needsSetup=node.compatibility&&node.compatibility!=='ready',name=node.type==='native'&&node.name===BLOCKS.native.label?NATIVE_ACTIONS[node.config.action]?.label || node.name:node.type==='request'&&node.name===BLOCKS.request.label?actions.find(action=>action.id===node.config.actionId&&action.version===node.config.actionVersion)?.name || node.name:node.name,outputs=routes(node);return <div key={node.id} data-automation-node={node.id} className={styles.node} role="button" tabIndex={0} aria-label={name} aria-pressed={selection.has(node.id)} data-result={status} data-search={search&&!matches.some(match=>match.id===node.id)?'dim':undefined} style={{left:point.x,top:point.y}}
          onKeyDown={event=>{if(event.key==='Enter'&&event.target===event.currentTarget){event.stopPropagation();onSelect(node.id,new Set(event.shiftKey?[...selection,node.id]:[node.id]));}}}
          onPointerDown={event=>{if(hand||space||event.button===1)return;if(wireRef.current&&event.button===0){event.stopPropagation();connect(node.id);return;}const multiple=event.shiftKey||event.metaKey||event.ctrlKey,ids=multiple?new Set(selection):selection.has(node.id)?new Set(selection):new Set([node.id]);if(multiple){if(ids.has(node.id))ids.delete(node.id);else ids.add(node.id);}onSelect(node.id,ids);if(!canEdit||event.button!==0)return;event.stopPropagation();event.currentTarget.setPointerCapture?.(event.pointerId);drag.current={id:node.id,x:event.clientX,y:event.clientY,before:definition,positions:Object.fromEntries([...ids].map(id=>[id,position(id)]))};}}
          onPointerMove={event=>{const current=drag.current;if(!current||current.id!==node.id)return;if(Math.abs(event.clientX-current.x)+Math.abs(event.clientY-current.y)<3)return;current.moved=true;onPreview(value=>({...value,layout:{...value.layout,...Object.fromEntries(Object.entries(current.positions).map(([id,point])=>[id,{...point,x:Math.max(0,point.x+(event.clientX-current.x)/view.zoom),y:Math.max(0,point.y+(event.clientY-current.y)/view.zoom)}]))}}));}}
          onPointerUp={endDrag} onLostPointerCapture={endDrag}>
          <Icon className={styles.blockIcon} size={19} strokeWidth={1.5} aria-hidden="true" /><strong>{name}</strong>{!run&&name!==BLOCKS[node.type]?.label&&<span className={styles.nodeMeta}>{BLOCKS[node.type]?.label}</span>}
          {activity&&<StepProgress run={run} node={node} activity={activity}/>}
          {needsSetup?<AlertCircle className={styles.nodeStatus} size={13} aria-label="Needs setup" />:status==='succeeded'?<CheckCircle2 className={styles.nodeStatus} size={13} aria-label="Succeeded" />:status==='failed'?<AlertCircle className={styles.nodeStatus} size={13} aria-label="Failed" />:null}
          {node.type!=='trigger'&&<Tooltip label={`Connect to ${name}`}><button type="button" className={`${styles.port} ${styles.inputPort}`} aria-label={`Connect to ${name}`} title={`Connect to ${name}`} style={port(node.id,true).style} disabled={!canEdit} onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();connect(node.id);}} /></Tooltip>}
          {outputs.map((route,index)=><Tooltip key={route || 'next'} label={`Connect from ${name}${route?` (${routeLabel(node,route)})`: ''}`}><button type="button" className={styles.port} key={route || 'next'} style={port(node.id,false,index,outputs.length).style} aria-label={`Connect from ${name}${route?` (${routeLabel(node,route)})`:''}`} title={routeLabel(node,route)||'Connect'} disabled={!canEdit} onPointerDown={event=>beginWire(event,node,route,index,outputs.length)} onClick={event=>event.stopPropagation()} /></Tooltip>)}
          {node.type==='loop'&&<span className={styles.nodeExpand}><IconButton label={collapsed.has(node.id)?'Expand repeat':'Collapse repeat'} Icon={collapsed.has(node.id)?ChevronRight:ChevronDown} onPointerDown={event=>event.stopPropagation()} onClick={()=>{const next={...definition,layout:{...definition.layout,[node.id]:{...point,collapsed:!collapsed.has(node.id)}}};if(canEdit)onChange(next);else onPreview(next);}} /></span>}
          {node.type==='subworkflow'&&renderSubworkflow(node)}
        </div>;})}
      </div>
    </div>
    {canEdit&&editing&&<AnnotationEditor key={editing.id} item={editing} existing={annotations.some(a=>a.id===editing.id)} onSave={saveAnnotation} onClose={()=>setEditing(null)} onDelete={()=>{onChange({...definition,annotations:annotations.filter(a=>a.id!==editing.id)});setEditing(null);}}/>}
    <div className={styles.canvasTools} aria-label="Graph controls"><IconButton label="Select blocks" Icon={MousePointer2} aria-pressed={!hand} onClick={()=>setHand(false)} /><IconButton label="Pan graph" Icon={Hand} aria-pressed={hand} onClick={()=>setHand(value=>!value)} /><span />{canEdit&&<IconButton label="Add board annotation" Icon={StickyNote} onClick={()=>addAnnotation()} />}<IconButton label="Zoom out" Icon={ZoomOut} onClick={()=>zoomBy(1/1.2)} /><IconButton label="Zoom in" Icon={ZoomIn} onClick={()=>zoomBy(1.2)} /><IconButton label="Fit graph" Icon={Scan} onClick={fit} /></div>
  </div>;
}
