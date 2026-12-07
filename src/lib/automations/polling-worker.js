import { createHash } from 'node:crypto';
import { pollingEvents } from './polling';
import { migrationEvent } from './migration';

// Check existing identities in one read, then persist a cursor before yielding.
// A large snapshot must never keep an invocation in one uncheckpointed loop.
export async function queuePollingEventBatch({config,run,actor,checkpoint={},sql,queueRun,deadline=Infinity,limit=25}) {
  const events=pollingEvents(config);
  let offset=checkpoint.offset || 0,queued=checkpoint.queued || 0,created=0;
  const [version]=await sql`SELECT definition FROM automation_versions WHERE workflow_id=${run.workflow_id} AND version=${run.version}`;
  if(!version)throw new Error('The published polling workflow is unavailable.');
  const batch=events.slice(offset,offset+500).map(event=>{
    const eventKey=`poll-event:${createHash('sha256').update(event.identity).digest('hex')}`;
    const migration=migrationEvent(version.definition,event.input,eventKey);
    return {...event,eventKey,key:migration?.skip?null:migration?.identity?`migration:${createHash('sha256').update(migration.identity).digest('hex')}`:eventKey};
  });
  const existing=await sql`SELECT event_key FROM automation_runs WHERE workflow_id=${run.workflow_id} AND event_key=ANY(${batch.map(event=>event.key).filter(Boolean)}::text[])`;
  const known=new Set(existing.map(row=>row.event_key));
  for(const event of batch){
    if(Date.now()>=deadline || created>=limit)break;
    if(event.key && !known.has(event.key)){
      const result=await queueRun(run.workflow_id,actor,{mode:'live',version:run.version,input:event.input,eventKey:event.eventKey});
      if(!result.duplicate){queued++;created++;}
      known.add(event.key);
    }
    offset++;
  }
  return offset<events.length?{__automationWait:true,seconds:1,checkpoint:{offset,queued},progress:{completed:offset,total:events.length}}:{queued};
}
