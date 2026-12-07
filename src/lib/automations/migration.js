import {problem,readPath} from './definition';
import {parseAutomationDate} from './transforms';
import {scheduleSlot} from './triggers';
const unsafe=new Set(['__proto__','constructor','prototype']);
function validRevision(value){return value===null||typeof value==='boolean'||typeof value==='string'&&value.length<=200||typeof value==='number'&&Number.isFinite(value);}
function timestamp(value) {
  if(typeof value==='number')return Number.isFinite(value)&&Math.abs(value)<=8640000000000000?value:NaN;
  return typeof value==='string'&&/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)?Date.parse(value):NaN;
}
export function validateMigration(definition) {
  const plan=definition.migration;
  if(!plan)return;
  if(plan.source!=='zapier'||!Number.isFinite(timestamp(plan.cutoff)))throw problem('Choose a switch time for this imported workflow.');
  if(!['none','drain'].includes(plan.pendingPolicy)||plan.confirmed!==true)throw problem('Confirm how unfinished source runs will be handled.');
  const revisionPath=definition.trigger?.type==='poll'?definition.trigger.revisionPath:null;
  if(!Array.isArray(plan.sourceHandledIds || [])||(plan.sourceHandledIds || []).length>10000||(plan.sourceHandledIds || []).some(entry=>{const id=revisionPath?entry?.id:entry;return !['string','number'].includes(typeof id)||typeof id==='number'&&!Number.isFinite(id)||String(id).length>200||String(id)===''||revisionPath&&(!Object.hasOwn(entry,'revision')||!validRevision(entry.revision));}))throw problem(revisionPath?'Include the ID and revision of each source event.':'Use at most 10,000 source event IDs, each shorter than 200 characters.');
  if(plan.pendingPolicy==='drain'&&!plan.sourceHandledIds?.length)throw problem('Add the event IDs of source runs that will finish there.');
  for(const key of ['identityPath','timePath']) {
    if(['webhook','poll'].includes(definition.trigger?.type)&&!String(plan[key] || '').trim())throw problem('Choose the event ID and event date fields for this switch.');
    if(plan[key]&&(typeof plan[key]!=='string'||plan[key].length>200||plan[key].split('.').some(part=>unsafe.has(part))))throw problem('Choose ordinary event field names.');
  }
}
export function migrationEvent(definition,input,eventKey,now=Date.now()) {
  if(!definition.migration)return null;
  validateMigration(definition);
  const plan=definition.migration,cutoff=timestamp(plan.cutoff);
  const identity=plan.identityPath?readPath(input,plan.identityPath):definition.trigger?.type==='event'?input?.event?.id:eventKey;
  if(!['string','number'].includes(typeof identity)||typeof identity==='number'&&!Number.isFinite(identity)||String(identity)===''||String(identity).length>200)throw problem('This event needs its stable source ID.');
  const revisionPath=definition.trigger?.type==='poll'?definition.trigger.revisionPath:null,revision=revisionPath?readPath(input,revisionPath):undefined;
  if(revisionPath&&!validRevision(revision))throw problem('This event needs its source revision.');
  const key=revisionPath?JSON.stringify([String(identity),revision]):String(identity);
  let value=plan.timePath?readPath(input,plan.timePath):input?.event?.occurredAt ?? now;
  if(!plan.timePath&&definition.trigger?.type==='schedule') {
    const trigger=definition.trigger,timezone=trigger.timezone || 'America/New_York';
    if(!/^\d{4}-\d{2}-\d{2}$/.test(input.scheduledDay || ''))throw problem('This scheduled event needs its original day.');
    try{value=parseAutomationDate(`${input.scheduledDay} ${trigger.time}:00`,{inputFormat:'yyyy-MM-dd HH:mm:ss',timezone});}
    catch{
      // A spring clock change can skip the configured local time. The existing
      // scheduler runs at the first available later time on that local day.
      const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(cutoff)).map(part=>[part.type,part.value]));
      const day=`${parts.year}-${parts.month}-${parts.day}`;
      value=input.scheduledDay<day||scheduleSlot(trigger,new Date(cutoff-1))===input.scheduledDay?cutoff-1:cutoff;
    }
  }
  const occurredAt=timestamp(value);
  if(!Number.isFinite(occurredAt))throw problem('This event needs a date with its time zone.');
  if(occurredAt<cutoff||(plan.sourceHandledIds || []).some(entry=>(revisionPath?JSON.stringify([String(entry.id),entry.revision]):String(entry))===key))return {skip:true};
  return {identity:key,wakeAt:cutoff>now?new Date(cutoff).toISOString():null};
}
