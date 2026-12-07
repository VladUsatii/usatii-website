import 'server-only';
import {createHash} from 'node:crypto';
import {getDashboardAcl} from '@/lib/dashboard-acl-store';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {ensureWorkFlowTenant} from '@/lib/workflow-platform/store';
import {createWorkFlowAssetForTarget} from '@/lib/workflow-platform/asset-store';
import {putWorkFlowObject} from '@/lib/workflow-object-storage';
import {decodeRunState,ensureAutomationsSchema,queueRun} from './store';
import {problem} from './definition';

export async function saveBugReport({report,platform,screenshot}) {
  await ensureAutomationsSchema();
  await getWorkFlowSql()`INSERT INTO automation_bug_reports(id,received_at,platform,report,screenshot)
    VALUES(${report.id},${report.receivedAt},${platform},${JSON.stringify(report)}::jsonb,${screenshot})`;
}

export async function queueBugReports() {
  const sql=getWorkFlowSql();
  const workflows=await sql`SELECT w.id,w.owner_id,w.enabled_since,w.published_version
    FROM automation_workflows w JOIN automation_versions v ON v.workflow_id=w.id AND v.version=w.published_version
    WHERE w.enabled AND NOT w.archived AND v.definition->'trigger'->>'type'='bug_reported'`;
  for(const workflow of workflows) {
    const acl=await getDashboardAcl(workflow.owner_id);
    if(acl.user.status!=='active'||!acl.pages.automations?.write||!acl.pages.workflow?.write) continue;
    const reports=await sql`SELECT b.id,b.platform,b.report FROM automation_bug_reports b
      WHERE b.received_at>=${workflow.enabled_since} AND NOT EXISTS (
        SELECT 1 FROM automation_runs r WHERE r.workflow_id=${workflow.id} AND r.event_key='bug-report:' || b.id::text)
      ORDER BY b.received_at,b.id LIMIT 10`;
    for(const {id,platform,report} of reports) {
      const input={reportId:id,platform,title:report.description.split('\n')[0].slice(0,180),
        description:report.description,reporter:report.reporter.email || report.reporter.name || String(report.reporter.id),
        path:report.path,receivedAt:report.receivedAt};
      await queueRun(workflow.id,{id:workflow.owner_id},{mode:'live',version:workflow.published_version,input,eventKey:'bug-report:'+id});
    }
  }
}

export async function attachBugFiles(config,{acl,run}) {
  const {reportId}=decodeRunState(run.state).input;
  if(!reportId || run.event_key!=='bug-report:'+reportId) throw problem('A submitted bug report is required.');
  const [row]=await getWorkFlowSql()`SELECT report,screenshot FROM automation_bug_reports WHERE id=${reportId}`;
  if(!row) throw problem('Bug report unavailable.',404);
  const context=await ensureWorkFlowTenant({user:acl.user});
  const files=[{columnId:config.jsonColumn,name:'bug-report.json',contentType:'application/json',bytes:Buffer.from(JSON.stringify(row.report,null,2))}];
  if(row.screenshot) files.push({columnId:config.screenshotColumn,name:'screenshot.jpg',contentType:'image/jpeg',bytes:Buffer.from(row.screenshot,'base64')});
  for(const {columnId,name,contentType,bytes} of files) {
    const pathname='work-flow/bug-reports/'+reportId+'/'+config.itemId+'/'+name;
    await putWorkFlowObject(pathname,bytes,{contentType});
    await createWorkFlowAssetForTarget({context,targetKind:'item',targetId:config.itemId,columnId,
      upload:{pathname,name,contentType,size:bytes.length},checksumSha256:createHash('sha256').update(bytes).digest('hex'),
      idempotencyKey:pathname+':'+columnId});
  }
  return {itemId:config.itemId,files:files.length};
}
