import {problem} from './definition';
export const CODE_RUNTIMES={javascript:'quickjs-0.32.0',python:'cpython-3.12.0-wasi'};
export const CODE_DEPENDENCIES={javascript:['lodash@4.18.1'],python:['collections','datetime','decimal','functools','itertools','json','math','re','statistics','string']};
export function validateCode(config) {
  const language=config.language || 'javascript';
  if(!CODE_RUNTIMES[language]||config.runtimeVersion&&config.runtimeVersion!==CODE_RUNTIMES[language])throw problem('Choose an available code runtime.');
  if(typeof config.source!=='string'||!config.source.trim()||config.source.length>100000)throw problem('Enter code shorter than 100,000 characters.');
  if(!Number.isInteger(config.timeoutSeconds ?? 5)||(config.timeoutSeconds ?? 5)<1||(config.timeoutSeconds ?? 5)>15)throw problem('Choose a code timeout between 1 and 15 seconds.');
  if(![32,64,128].includes(config.memoryMB ?? 64))throw problem('Choose a code memory limit of 32, 64, or 128 MB.');
  if(!Array.isArray(config.dependencies || [])||(config.dependencies || []).some(name=>!CODE_DEPENDENCIES[language].includes(name)))throw problem('Choose available dependencies for this runtime.');
  if(![undefined,false,true,'auto'].includes(config.fanOut))throw problem('Choose how to handle returned lists.');
  if(config.fanOut&&(!Number.isInteger(config.concurrency ?? 1)||(config.concurrency ?? 1)<1||(config.concurrency ?? 1)>20))throw problem('Choose between 1 and 20 parallel code results.');
  return {...config,language,runtimeVersion:CODE_RUNTIMES[language],timeoutSeconds:config.timeoutSeconds ?? 5,memoryMB:config.memoryMB ?? 64};
}
