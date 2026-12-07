import {problem,readPath} from './definition';
import {validateOutputSchema,assertOutputSchema} from './output-schema';
export function validateAi(config) {
  if(!config.connectionId||!config.actionId||!Number.isInteger(config.actionVersion)||config.actionVersion<1)throw problem('Choose an AI action, version, and connection.');
  validateOutputSchema(config.outputSchema);return config;
}
export async function executeAi(config,context,{request,simulation=false}={}) {
  validateAi(config);
  if(simulation)return assertOutputSchema(config.fixture,config.outputSchema);
  const inputs=config.schemaInputName?{...config.inputs,[config.schemaInputName]:config.outputSchema}:config.inputs;
  const response=await request({...config,inputs,effect:'credits'},context);
  if(response?.__automationWait||response?.__automationReview)return response;
  let output=readPath(response,config.resultPath || 'data');
  if(typeof output==='string'){try{output=JSON.parse(output);}catch{throw problem('This AI action did not return structured JSON.');}}
  return assertOutputSchema(output,config.outputSchema);
}
