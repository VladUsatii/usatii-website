import {problem} from './definition.js';
export function validateWait(config,{allowMappings=false}={}) {
  const mode=config.mode || 'duration';
  if(!['duration','date','event','queue'].includes(mode))throw problem('Choose a supported wait.');
  if(mode==='duration'&&(!Number.isFinite(config.seconds)||config.seconds<0||config.seconds>31536000))throw problem('Enter a wait between zero seconds and one year.');
  if(mode==='date'&&(config.value===undefined||config.value===null||config.value===''))throw problem('Choose the date to wait until.');
  const mappedKey=allowMappings&&typeof config.key?.$ref==='string';
  if(['event','queue'].includes(mode)&&!mappedKey&&(typeof config.key!=='string'||!config.key.trim()||config.key.length>200))throw problem('Name the event or queue using at most 200 characters.');
  if(mode==='queue'&&(!Number.isFinite(config.spacingSeconds)||config.spacingSeconds<1||config.spacingSeconds>86400))throw problem('Choose queue spacing between one second and one day.');
  if(mode==='event'&&(!Number.isFinite(config.timeoutSeconds ?? 604800)||(config.timeoutSeconds ?? 604800)<1||(config.timeoutSeconds ?? 604800)>31536000))throw problem('Choose an event timeout between one second and one year.');
  return mode;
}
