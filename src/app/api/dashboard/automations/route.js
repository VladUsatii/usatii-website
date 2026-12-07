import { after } from 'next/server';
import { createHash, randomUUID } from 'node:crypto';
import { withPageAcl } from '@/lib/dashboard-acl-guard';
import { currentDashboardAcl } from '@/lib/dashboard-acl-context';
import { getWorkFlowSql } from '@/lib/workflow-platform/db';
import * as store from '@/lib/automations/store';
import { problem, redact } from '@/lib/automations/definition';
import { importWorkflow, diffDefinitions, importChoices, mergeReimport } from '@/lib/automations/importer';
import { parseCurl, parseOpenApi } from '@/lib/automations/connectors';
import {testConnection} from '@/lib/automations/connection-test';
import {beginOAuth} from '@/lib/automations/oauth';
import {queueInputOptions,inputOptionsResult} from '@/lib/automations/input-options-store';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 800;
function failure(error) {
  const status = [400,403,404,409,413,503].includes(error?.status) ? error.status : 500;
  return Response.json({ error: status === 500 ? 'Automations could not load this change. Try again shortly.' : error.message, issues: status === 400 ? error.issues : undefined }, { status });
}
export const GET = withPageAcl('/api/dashboard/automations', 'GET', async request => {
  try {
    const actor = currentDashboardAcl().user, url = new URL(request.url);
    if(url.searchParams.has('boardData')){const {browseBoardData}=await import('@/lib/automations/board-data');let itemIds,columnIds;try{itemIds=JSON.parse(url.searchParams.get('itemIds') || '[]');columnIds=JSON.parse(url.searchParams.get('columnIds') || '[]');}catch{throw problem('Choose valid items and fields.');}if(!Array.isArray(columnIds)||columnIds.some(id=>typeof id!=='string')||!Array.isArray(itemIds))throw problem('Choose valid items and fields.');return Response.json({data:await browseBoardData(currentDashboardAcl(),{task:url.searchParams.get('task'),provider:url.searchParams.get('boardData'),boardId:url.searchParams.get('boardId'),cursor:url.searchParams.get('cursor') || '',connectionId:url.searchParams.get('connectionId') || undefined,itemIds,columnIds,includeName:url.searchParams.get('includeName')!=='false'})});}
    if(url.searchParams.get('inputOptions'))return Response.json({data:await inputOptionsResult(actor,url.searchParams.get('inputOptions'))});
    if (url.searchParams.has('runHistory')) return Response.json({data:await store.recentRunHistory(actor,url.searchParams.get('runHistory'))});
    if (url.searchParams.get('history')) return Response.json({ data: await store.versionHistory(url.searchParams.get('history')) });
    if (url.searchParams.get('run')) return Response.json({ data: await store.runDetail(url.searchParams.get('run'),actor,{includeData:url.searchParams.get('includeData')==='1'}) });
    if(url.searchParams.get('version'))return Response.json({data:await store.publishedVersion(url.searchParams.get('workflow'),url.searchParams.get('version'))});
    if (url.searchParams.get('workflow')) return Response.json({ data: await store.getWorkflow(url.searchParams.get('workflow')) });
    return Response.json({ data: await store.listWorkspace(actor,{section:url.searchParams.get('section')}) });
  } catch (error) { return failure(error); }
});
export const POST = withPageAcl('/api/dashboard/automations', 'POST', async request => {
  try {
    if (Number(request.headers.get('content-length')) > 2_000_000) throw problem('Use a file smaller than 2 MB.', 413);
    const text = await request.text(); if (text.length > 2_000_000) throw problem('Use a file smaller than 2 MB.', 413);
    let input; try { input = JSON.parse(text); } catch { throw problem('This file could not be read. Choose a valid JSON file.'); }
    const actor = currentDashboardAcl().user;
    let data;
    switch (input.action) {
      case 'oauth_start': data=await beginOAuth(input.id,actor,process.env.NEXTAUTH_URL || new URL(request.url).origin);break;
      case 'board_preview':{const {previewBoardData}=await import('@/lib/automations/board-data');data=await previewBoardData(currentDashboardAcl(),input.config,input.checkpoint);break;}
      case 'budget': data = await store.saveBudget(actor,input); break;
      case 'connector': data = await store.saveConnectorAction(actor,input); break;
      case 'parse_curl': data = parseCurl(input.text); break;
      case 'parse_openapi': data = parseOpenApi(input.document); break;
      case 'webhook': data = await store.rotateWebhook(input.id); break;
      case 'create': data = await store.createWorkflow(actor, input); break;
      case 'save': data = await store.saveWorkflow(input.id, input); break;
      case 'restore': data = await store.restoreVersion(input.id,input.version,input.revision); break;
      case 'publish': data = await store.publishWorkflow(input.id, input.revision,actor); break;
      case 'enable': data = await store.setWorkflowEnabled(input.id, input.enabled); break;
      case 'archive': await store.archiveWorkflow(input.id); data = { ok: true }; break;
      case 'duplicate': { const source = await store.getWorkflow(input.id); data = await store.createWorkflow(actor, { name: `${source.name} (copy)`, folder: source.folder, definition: source.draft }); break; }
      case 'run_again':data=await store.queueRunAgain(input.id,actor);break;
      case 'input_options':data=await queueInputOptions(actor,input);break;
      case 'replay_events':data=await store.replayMigrationEvents(input.id,actor,input.events,input.confirmed);after(async()=>{try{const {processAutomationRuns}=await import('@/lib/automations/worker');await processAutomationRuns({limit:1});}catch{ /* Accepted events remain in the durable queue. */ }});break;
      case 'run': data = await store.queueRun(input.id, actor, input); break;
      case 'stop_review': case 'auto_review': case 'resume': case 'approve': case 'cancel': case 'pause': data = await store.changeRun(input.id, input.action, input.resolution, actor); break;
      case 'connection': data = await store.saveConnection(actor, input); break;
      case 'test_connection': {
        if (input.confirmed !== true) throw problem('Confirm that this test may use provider credits.');
        data=await testConnection(actor,input);break;
      }
      case 'import_preview': {
        try { const choices=importChoices(input.source); data = choices.length>1 && input.workflowIndex===undefined ? {choices} : {...importWorkflow(input.source,input.workflowIndex),choices}; } catch { throw problem('This export format is not supported. Choose a USATII or Zapier workflow JSON file.'); }
        if (input.workflowId && data.definition) {
          const workflow=await store.getWorkflow(input.workflowId);
          const [previous]=await getWorkFlowSql()`SELECT report FROM automation_imports WHERE workflow_id=${workflow.id} ORDER BY created_at DESC LIMIT 1`;
          if(!previous?.report.baseline)throw problem('This workflow has no saved import baseline. Import it as a new workflow.');
          const merged=mergeReimport(previous.report.baseline,workflow.draft,data.definition,input.resolutions);
          data.changes=diffDefinitions(previous.report.baseline,data.definition);
          data.reimport={conflicts:merged.conflicts,revision:workflow.revision};
        }
        break;
      }
      case 'reimport':
      case 'import': {
        let imported; try { imported = importWorkflow(input.source,input.workflowIndex); } catch { throw problem('This export could not be read.'); }
        let workflow;
        if(input.action==='reimport') {
          const current=await store.getWorkflow(input.workflowId);
          const [previous]=await getWorkFlowSql()`SELECT report FROM automation_imports WHERE workflow_id=${current.id} ORDER BY created_at DESC LIMIT 1`;
          if(!previous?.report.baseline)throw problem('This workflow has no saved import baseline.');
          const merged=mergeReimport(previous.report.baseline,current.draft,imported.definition,input.resolutions);
          if(merged.conflicts.length)throw problem('Choose which change to keep for each conflict.');
          workflow=await store.saveWorkflow(current.id,{name:current.name,folder:current.folder,definition:merged.definition,revision:input.revision});
        } else workflow=await store.createWorkflow(actor, { name: imported.name, definition: imported.definition });
        const clean = JSON.stringify(redact(input.source));
        await getWorkFlowSql()`INSERT INTO automation_imports(id,workflow_id,owner_id,source_hash,source,report) VALUES(${randomUUID()},${workflow.id},${String(actor.id)},${createHash('sha256').update(clean).digest('hex')},${clean}::jsonb,${JSON.stringify({...imported.report,baseline:imported.definition,sourceIndex:input.workflowIndex ?? 0})}::jsonb)`;
        data = workflow; break;
      }
      default: throw problem('Choose a supported action.');
    }
    if (['run','run_again','resume','approve','auto_review','stop_review','input_options'].includes(input.action) && data?.id) after(async () => { try { const {processAutomationRuns} = await import('@/lib/automations/worker'); await processAutomationRuns({runId:data.id,limit:1,allowLongSheets:true}); } catch { /* The durable queue retries on the next worker tick. */ } });
    return Response.json({ data: input.action === 'test_connection' ? redact(data) : data });
  } catch (error) { return failure(error); }
});
