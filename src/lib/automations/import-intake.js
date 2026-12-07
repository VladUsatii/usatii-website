import {problem} from './definition';
const MAX_JSON_BYTES=2_000_000,MAX_ZIP_BYTES=10_000_000;
function parse(bytes) {
  if(bytes.byteLength>MAX_JSON_BYTES)throw problem('The workflow data must be smaller than 2 MB.');
  try {const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,''));if(!value||typeof value!=='object')throw new Error();return value;}
  catch {throw problem('This file is not valid workflow JSON.');}
}
export async function readAutomationFile(bytes,name='') {
  bytes=new Uint8Array(bytes);
  const zipped=bytes[0]===0x50&&bytes[1]===0x4b;
  if(!zipped) {if(/\.zip$/i.test(name))throw problem('This ZIP file could not be read.');return parse(bytes);}
  if(bytes.byteLength>MAX_ZIP_BYTES)throw problem('Choose a ZIP file smaller than 10 MB.');
  const {default:JSZip}=await import('jszip');let zip;
  try{zip=await JSZip.loadAsync(bytes);}catch{throw problem('Choose a ZIP file without a password.');}
  const files=Object.values(zip.files);if(files.length>2000)throw problem('This archive contains too many files.');
  const candidates=files.filter(file=>!file.dir&&/(^|\/)zapfile\.json$/i.test(file.name));
  if(candidates.length!==1)throw problem(candidates.length?'Choose an archive containing only one Zapfile.json.':'This archive does not contain Zapfile.json.');
  // Read only the workflow file. Account exports may contain unrelated private
  // history; it is neither extracted nor sent to the server.
  const entry=candidates[0],original=entry.unsafeOriginalName || entry.name;
  if(original.split(/[\\/]/).some(part=>part==='..'))throw problem('This archive contains an invalid workflow path.');
  const extracted=await new Promise((resolve,reject)=>{
    const chunks=[];let size=0,done=false;
    const stream=entry.internalStream('uint8array');
    stream.on('data',chunk=>{if(done)return;size+=chunk.length;if(size>MAX_JSON_BYTES){done=true;stream.pause();chunks.length=0;reject(problem('The workflow data must be smaller than 2 MB.'));return;}chunks.push(chunk);});
    stream.on('error',()=>{if(!done){done=true;reject(problem('The workflow file could not be extracted.'));}});
    stream.on('end',()=>{if(done)return;done=true;const result=new Uint8Array(size);let offset=0;for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length;}resolve(result);});
    stream.resume();
  });
  return parse(extracted);
}
