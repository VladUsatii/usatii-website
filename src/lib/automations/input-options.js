import {problem,readPath} from './definition';
export function validateInputOptions(options) {
  if(!options)return;
  if(!options.actionId||!Number.isInteger(options.version)||options.version<1)throw problem('Choose a published action for input choices.');
  for(const field of ['itemsPath','valuePath','labelPath'])if(typeof options[field]!=='string'||options[field].length>200)throw problem('Choose valid choice fields.');
  if(options.maxCostCents!=null&&(!Number.isSafeInteger(options.maxCostCents)||options.maxCostCents<0))throw problem('Enter a valid choice lookup spending limit.');
}
export function inputChoices(data,options) {
  const items=readPath(data,options.itemsPath);
  if(!Array.isArray(items)||items.length>500)throw problem('Choose a results list containing at most 500 choices.');
  const seen=new Set();
  return items.map(item=>{const id=readPath(item,options.valuePath),label=options.labelPath?readPath(item,options.labelPath):id;
    if(id===undefined||id!==null&&!['string','number','boolean'].includes(typeof id)||typeof id==='number'&&!Number.isFinite(id))throw problem('Every choice needs a text, number, or true/false value.');
    if(label===undefined||label===null||!['string','number','boolean'].includes(typeof label))throw problem('Choose a label field available on every result.');
    const key=JSON.stringify(id);if(seen.has(key))return null;seen.add(key);return {id,label:String(label).slice(0,200)};
  }).filter(item=>item!==null);
}
