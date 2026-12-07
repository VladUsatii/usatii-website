import 'server-only';
import {getWorkFlowSql} from '@/lib/workflow-platform/db';
import {encryptSecret,decryptSecret} from './store';
import {NATIVE_ACTIONS} from './native-actions';
import {executeNativeAction} from './native';
import {recordNativeSource} from './native-source';
import {problem} from './definition';
export async function runNativeAction(config,context) {
  const action=NATIVE_ACTIONS[config.action];
  if(['attach_bug_files','board_export','notify_sold_handoff','sales_sold_handoff','sales_import_recording','account_welcome_emails','card_receipt_reminders'].includes(config.action)&&!context.simulation)return executeNativeAction(config,context);
  if(!action?.write||context.simulation)return executeNativeAction(config,context);
  const sql=getWorkFlowSql(),{run,operationId}=context;
  const [prior]=await sql`SELECT * FROM automation_operations WHERE run_id=${run.id} AND operation_id=${operationId}`;
  async function source(output) {
    try{await recordNativeSource(config,output,context);}
    catch{throw Object.assign(problem('The record was saved, but its source history needs to finish. Resume this run to retry.',503),{safeMessage:'The record was saved, but its source history needs to finish. Resume this run to retry.',retryable:true});}
    return output;
  }
  if(prior?.status==='succeeded')return source(JSON.parse(decryptSecret(prior.output_encrypted)));
  if(prior?.status==='started'&&!(config.action==='social_deliver'&&context.decision?.account && context.decision.account===process.env.USATII_INSTAGRAM_HANDLE?.replace(/^@/, ''))&&!['social_plan','social_render','create_follow_up','monday_invoice_preview','vision_board_pdf','monday_materials','notify_phone'].includes(config.action)&&!(config.action==='board_export_item'&&config.provider==='workflow'&&config.mode==='create'))throw Object.assign(problem('This record action may already have finished. Review its result before continuing.'),{uncertain:true,operationId});
  await sql`INSERT INTO automation_operations(run_id,operation_id,status) VALUES(${run.id},${operationId},'started') ON CONFLICT(run_id,operation_id) DO UPDATE SET status='started',updated_at=now()`;
  let output;
  try {
    output=await executeNativeAction(config,context);
    if(config.action==='social_deliver'&&output?.__automationWait)return output;
    if(output?.__automationReview){await sql`UPDATE automation_operations SET status='waiting_review',updated_at=now() WHERE run_id=${run.id} AND operation_id=${operationId}`;return output;}
    await sql`UPDATE automation_operations SET status='succeeded',output_encrypted=${encryptSecret(JSON.stringify(output ?? null))},updated_at=now() WHERE run_id=${run.id} AND operation_id=${operationId}`;
  } catch(error) {
    if(['social_plan','social_render'].includes(config.action) && !error.status){
      await sql`UPDATE automation_operations SET status='failed',updated_at=now() WHERE run_id=${run.id} AND operation_id=${operationId}`;
      const message=config.action==='social_plan'?'Unable to read the media or contact the AI editor. Check the source files and model connection.':'Unable to render the edit. Check the selected media, shot timing and storage connection.';
      throw Object.assign(problem(message,503),{safeMessage:message,retryable:true});
    }
    if(config.action==='monday_invoice_preview' && ![400,403,404,409].includes(error.status)){
      await sql`UPDATE automation_operations SET status='failed',updated_at=now() WHERE run_id=${run.id} AND operation_id=${operationId}`;
      console.error('Invoice preview failed',{name:error.name,code:error.code,message:String(error.message).slice(0,240)});
      throw Object.assign(problem('The invoice preview could not finish. Retry this step.',503),{retryable:true,safeMessage:'The invoice preview could not finish. Retry this step.'});
    }
    if(error.uncertain)throw Object.assign(problem('This record action may already have finished. Review its result before continuing.'),{uncertain:true,operationId});
    if(['VALIDATION','CONFLICT','FORBIDDEN','NOT_FOUND'].includes(error.code)||[400,403,404,409].includes(error.status)) {
      await sql`UPDATE automation_operations SET status='failed',updated_at=now() WHERE run_id=${run.id} AND operation_id=${operationId}`;
      throw problem(error.message,error.status || 400);
    }
    throw Object.assign(problem('This record action could not be confirmed. Review its result before continuing.'),{uncertain:true,operationId});
  }
  return source(output);
}
