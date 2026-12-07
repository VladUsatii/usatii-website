'use client';
import {useEffect,useRef} from 'react';
import {motion,useAnimate,useReducedMotion} from 'framer-motion';
import styles from './AutomationsTab.module.css';

export function stepActivity(run,node) {
  const state=run?.state || {}, history=(state.history || []).filter(entry=>entry.nodeId===node.id);
  const loop=state.loops?.[node.id], current=state.currentNodeId===node.id;
  const active=current || Boolean(loop?.open);
  const successes=loop?.finished ?? history.filter(entry=>entry.status==='succeeded').length;
  const iterations=loop ? Math.max(0,loop.done-loop.errors) : 0;
  const ended=['succeeded','failed','cancelled'].includes(run?.status);
  let status=history.at(-1)?.status || (ended?'skipped':'pending');
  if (active && run) status=run.status==='running'?'working':run.status;
  if(run?.status==='awaiting_review' && state.review?.nodeId===node.id) status='awaiting_review';
  if(!active && loop?.finished && status!=='failed') status='succeeded';
  const progress=state.progress?.nodeId===node.id ? state.progress : null;
  const count=loop || progress;
  const done=loop?.done ?? progress?.processed;
  const total=loop && node.config?.mode==='until' ? null : count?.total;
  const unit=progress?.operation==='review'?'review batches':loop?'iterations':progress?.operation==='sheets'||node.config?.action==='takeoff_interpret'?'sheets':'items';
  const label=({working:'In progress',pending:'Upcoming',skipped:'Not run',succeeded:'Complete',failed:'Failed',awaiting_review:'Needs review',retrying:'Retrying',queued:'Queued',waiting:'Waiting',paused:'Paused',cancelled:'Cancelled',pausing:'Pausing',cancelling:'Cancelling'})[status] || status;
  const detail=count ? (progress?.files>1?'File '+progress.file+' of '+progress.files+' · ':'')+done+(total!=null?' of '+total:'')+' '+unit+(loop?.errors?' · '+loop.errors+' with errors':'') : '';
  return {status,successes,iterations,label,detail,done,total};
}

// Animate only positive changes observed while this component is mounted.
export function Celebration({count,runId,large=false,pulse=false}) {
  const [scope,animate]=useAnimate(), previous=useRef({runId,count}), reduced=useReducedMotion();
  useEffect(()=>{
    const before=previous.current;
    previous.current={runId,count};
    if(reduced || before.runId!==runId || count<=before.count) return;
    if (pulse) {
      const ring=scope.current.firstElementChild;
      const control=animate(ring,{opacity:[0,.85,0],scale:[.6,1.7]}, {duration:.55,ease:'easeOut'});
      return ()=>{control.stop();ring.style.opacity='0';};
    }
    const pieces=Array.from(scope.current?.children || []);
    const controls=pieces.map((piece,i)=>{
      const angle=2*Math.PI*i/pieces.length;
      const reach=(large?68:23)*(i%2?.8:1);
      return animate(piece,{opacity:[0,1,1,0],x:[0,Math.cos(angle)*reach],y:[0,Math.sin(angle)*reach-8],rotate:[0,80+i*19]}, {duration:large?.95:.55,ease:'easeOut'});
    });
    return ()=>controls.forEach((control,i)=>{control.stop();pieces[i].style.opacity='0';});
  },[animate,count,large,pulse,reduced,runId,scope]);
  return <span ref={scope} aria-hidden="true" className={styles.runBurst}>{pulse?<i className={styles.loopPulse}/>:Array.from({length:large?16:8},(_,i)=><i key={i} style={{backgroundColor:['#b77728','#298367','#4788b4','#ad6381'][i%4]}}/>)}</span>;
}

export function StepProgress({run,node,activity}) {
  const reduced=useReducedMotion();
  const moving=activity.status==='working';
  const hasCount=activity.total>0 && Number.isFinite(activity.done);
  const showBar=moving || Boolean(activity.detail);
  return <div className={styles.stepProgress} data-state={activity.status}>
    <span>{activity.label}{activity.detail?' · '+activity.detail:''}</span>
    {showBar && <div className={styles.progressTrack} role="progressbar" aria-label={node.name || node.id}
      aria-valuemin={hasCount?0:undefined} aria-valuemax={hasCount?activity.total:undefined}
      aria-valuenow={hasCount?activity.done:undefined} aria-valuetext={activity.detail || activity.label}>
      {hasCount?<motion.i initial={false} animate={{width:Math.min(100,activity.done/activity.total*100)+'%'}} transition={{duration:reduced?0:.3}}/>:
      <motion.i style={{width:'30%'}} animate={moving&&!reduced?{x:['0%','230%','0%']}:{x:'0%'}} transition={{duration:2,repeat:moving&&!reduced?Infinity:0}}/>}
    </div>}
    {node.type==='loop'||node.config?.fanOut?<Celebration count={activity.iterations} runId={run.id} pulse/>:null}
    <Celebration count={activity.successes} runId={run.id}/>
  </div>;
}
