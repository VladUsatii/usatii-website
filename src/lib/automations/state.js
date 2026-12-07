import {problem} from './definition';
export function changeSavedValue(action,current,value,exists=false) {
  switch(action || 'get') {
    case 'get':return {output:current ?? null,value:current,write:false};
    case 'set':if(value===undefined)throw problem('Choose a value to save.');return {output:value ?? null,value:value ?? null,write:true};
    case 'increment': {
      if(current!==undefined&&current!==null&&(typeof current!=='number'||!Number.isFinite(current)))throw problem('The saved counter is not a number.');
      const addition=value===undefined?1:value;if(typeof addition!=='number'||!Number.isFinite(addition))throw problem('Enter a number to add.');
      return {output:(current || 0)+addition,value:(current || 0)+addition,write:true};
    }
    case 'append':if(value===undefined)throw problem('Choose a value to save.');if(current!==undefined&&!Array.isArray(current))throw problem('The saved value is not a collection.');return {output:[...(current || []),value],value:[...(current || []),value],write:true};
    case 'deduplicate':return {output:exists,value:true,write:true};
    case 'drain':if(current!==undefined&&!Array.isArray(current))throw problem('The saved value is not a collection.');return {output:current || [],write:true,remove:true};
    case 'delete':return {output:null,write:true,remove:true};
    default:throw problem('Choose a saved value action.');
  }
}
