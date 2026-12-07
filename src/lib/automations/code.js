import 'server-only';
import {Worker} from 'node:worker_threads';
import path from 'node:path';
import {validateCode} from './code-config';
import {problem} from './definition';
let active=0;const waiting=[];
async function takeSlot(){if(active<2){active++;return;}await new Promise(resolve=>waiting.push(resolve));}
function freeSlot(){const next=waiting.shift();if(next)next();else active--;}
export async function executeCode(config) {
  const checked=validateCode(config),serialized=JSON.stringify({value:Object.hasOwn(checked,'input')?checked.input:{}}),input=JSON.parse(serialized);
  if(serialized.length>1_000_000)throw problem('The code input must be smaller than 1 MB.');
  await takeSlot();
  try{return await new Promise((resolve,reject)=>{
    const worker=new Worker(/* webpackIgnore: true */ path.join(process.cwd(),'src/lib/automations/runtime/code-worker.cjs'),{
      workerData:{...checked,input:input.value,inputPresent:Object.hasOwn(input,'value')},env:{},stdout:true,stderr:true,
      resourceLimits:{maxOldGenerationSizeMb:128,maxYoungGenerationSizeMb:16,stackSizeMb:4},
    });
    // Interpreter diagnostics never leave the server worker or reach the screen.
    worker.stdout?.resume();worker.stderr?.resume();let settled=false;
    const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);void worker.terminate();if(error)reject(error);else resolve(value);};
    let timer=setTimeout(()=>finish(problem('This code exceeded its time limit.')),checked.timeoutSeconds*1000+2000);
    worker.on('message',message=>{if(message.type==='started'){clearTimeout(timer);timer=setTimeout(()=>finish(problem('This code exceeded its time limit.')),checked.timeoutSeconds*1000);return;}if(message.ok)finish(null,message.value);else finish(problem(message.reason==='limit'?'This code exceeded its memory or output limit.':'This code could not finish. Check its inputs and code.'));});
    worker.once('error',()=>finish(problem('This code exceeded its limits or could not start.')));
    worker.once('exit',()=>{if(!settled)finish(problem('This code could not finish within its limits.'));});
  });}finally{freeSlot();}
}
