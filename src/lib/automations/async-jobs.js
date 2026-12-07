import {problem,readPath} from './definition';
export const JOB_DEFAULTS={enabled:false,idPath:'id',statusPath:'status',pollPath:'/jobs/{jobId}',resultPath:'result',completedStatuses:['completed','succeeded','done'],failedStatuses:['failed','cancelled','error'],pendingStatuses:['queued','pending','running','processing'],intervalSeconds:10,maxPolls:120,timeoutSeconds:3600,pollMaxCostCents:null};
export function validateAsyncJob(config) {
  if(!config.asyncJob?.enabled)return null;
  const job={...JOB_DEFAULTS,...config.asyncJob};
  if(config.pagination?.mode&&config.pagination.mode!=='none')throw problem('Retrieve job results and paginated records in separate API steps.');
  if(typeof job.pollPath!=='string'||!job.pollPath.startsWith('/')||job.pollPath.startsWith('//')||!job.pollPath.includes('{jobId}')||/\{(?!jobId\})/.test(job.pollPath))throw problem('Enter a status path containing {jobId}.');
  for(const field of ['idPath','statusPath','resultPath'])if(typeof job[field]!=='string'||job[field].length>200)throw problem('Choose short job result field paths.');
  const statuses=new Set();for(const field of ['completedStatuses','failedStatuses','pendingStatuses']) {
    if(!Array.isArray(job[field])||!job[field].length||job[field].length>20||job[field].some(value=>typeof value!=='string'||!value||value.length>80||statuses.has(value)))throw problem('Choose distinct completed, failed, and pending job statuses.');
    for(const value of job[field])statuses.add(value);
  }
  if(!Number.isInteger(job.intervalSeconds)||job.intervalSeconds<1||job.intervalSeconds>3600||!Number.isInteger(job.maxPolls)||job.maxPolls<1||job.maxPolls>1000||!Number.isInteger(job.timeoutSeconds)||job.timeoutSeconds<1||job.timeoutSeconds>604800)throw problem('Choose bounded job polling intervals, attempts, and duration.');
  if(job.pollMaxCostCents!==null&&(!Number.isSafeInteger(job.pollMaxCostCents)||job.pollMaxCostCents<0))throw problem('Enter a valid maximum cost for each status check.');
  return job;
}
function review(message,jobId=null,checkpoint) {return {__automationReview:{kind:'async_job',message,jobId,...(checkpoint?{checkpoint}: {})}};}
function sumCost(before,cost) {
  return {known:before?.known==null&&cost?.known==null?null:Number(before?.known || 0)+Number(cost?.known || 0),estimated:before?.estimated==null&&cost?.estimated==null?null:Number(before?.estimated || 0)+Number(cost?.estimated || 0),unknown:Boolean(before?.unknown||cost?.unknown||!cost)};
}
export function jobRequest(config,checkpoint={},now=Date.now()) {
  const job=validateAsyncJob(config),prior=checkpoint.job;
  if(!job)throw problem('Configure this asynchronous job first.');
  if(!prior)return {request:config,operationSuffix:':job:create'};
  if(typeof prior.id!=='string'||!prior.id||prior.id.length>200||!Number.isInteger(prior.pollIndex)||prior.pollIndex<0)throw problem('The saved job identity is invalid.');
  const windowStartedAt=prior.windowStartedAt || new Date(now).toISOString(),windowPolls=prior.windowPolls || 0;
  const stage={request:{...config,method:'GET',path:job.pollPath.replaceAll('{jobId}',encodeURIComponent(prior.id)),body:undefined,files:undefined,query:job.pollQuery || {},headers:job.pollHeaders || {},pagination:{mode:'none'},effect:job.pollMaxCostCents===0?'read':'credits',maxCostCents:job.pollMaxCostCents,billing:job.pollBilling || (job.pollMaxCostCents===0?{mode:'fixed',fixedCostCents:0}:{mode:'unknown'}),idempotencyHeader:undefined},operationSuffix:`:job:poll:${prior.pollIndex}`,windowStartedAt};
  if(windowPolls>=job.maxPolls||now-Date.parse(windowStartedAt)>=job.timeoutSeconds*1000)return {...stage,review:review('This job has reached its waiting limit. Check it with the provider.',prior.id,{...checkpoint,job:{...prior,windowStartedAt:null,windowPolls:0}})};
  return stage;
}
export function jobResult(config,response,checkpoint={},now=Date.now()) {
  const job=validateAsyncJob(config),prior=checkpoint.job,status=readPath(response.data,job.statusPath),cost=sumCost(prior?.cost,response.cost);
  if(typeof status==='string'&&job.failedStatuses.includes(status))throw problem('The provider reported that this job failed.');
  if(typeof status==='string'&&job.completedStatuses.includes(status)) {
    const data=job.resultPath?readPath(response.data,job.resultPath):response.data;
    if(data===undefined)return review('The finished job has no result in its selected field.',prior?.id || null);
    return {...response,data,cost,jobId:prior?.id || readPath(response.data,job.idPath)};
  }
  const found=prior?.id ?? readPath(response.data,job.idPath);
  const id=typeof found==='string'&&found.trim()?found:typeof found==='number'&&Number.isFinite(found)?String(found):null;
  if(!id||id.length>200)return review('The provider accepted this request without a usable job ID. Check it before continuing.');
  const next={job:{id,pollIndex:prior?(prior.pollIndex+1):0,windowPolls:prior?(prior.windowPolls || 0)+1:0,windowStartedAt:prior?.windowStartedAt || new Date(now).toISOString(),cost}};
  if(prior&&(typeof status!=='string'||!job.pendingStatuses.includes(status)))return review('This job returned an unrecognized status. Check it with the provider.',id,next);
  return {__automationWait:true,seconds:job.intervalSeconds,checkpoint:next};
}
