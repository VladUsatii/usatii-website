'use strict';
// Set a hard WebAssembly linear-memory ceiling, independent of the guest
// allocator. This operates only on our pinned interpreter binaries.
function boundedWasm(input,maximumBytes) {
  const bytes=new Uint8Array(input),maximumPages=Math.floor(maximumBytes/65536);
  if(bytes[0]!==0||bytes[1]!==97||bytes[2]!==115||bytes[3]!==109)throw new Error('Invalid runtime binary');
  const read=offset=>{let value=0,shift=0,start=offset;while(offset<bytes.length&&offset-start<5){const byte=bytes[offset++];value+=(byte&127)*2**shift;if(!(byte&128))return {value,next:offset};shift+=7;}throw new Error('Invalid runtime section');};
  const encode=value=>{const result=[];do{let byte=value&127;value=Math.floor(value/128);if(value)byte|=128;result.push(byte);}while(value);return result;};
  const chunks=[bytes.slice(0,8)];let offset=8,found=false;
  while(offset<bytes.length) {
    const start=offset,id=bytes[offset++],length=read(offset),end=length.next+length.value;if(end>bytes.length)throw new Error('Invalid runtime section');
    offset=end;
    if(id!==5){chunks.push(bytes.slice(start,end));continue;}
    const count=read(length.next);let cursor=count.next;const payload=[...encode(count.value)];
    for(let i=0;i<count.value;i++) {
      const flags=read(cursor),minimum=read(flags.next);cursor=minimum.next;
      if(flags.value!==0&&flags.value!==1)throw new Error('Unsupported runtime memory');
      let maximum=maximumPages;if(flags.value===1){const previous=read(cursor);cursor=previous.next;maximum=Math.min(maximum,previous.value);}
      if(minimum.value>maximum)throw new Error('Runtime needs more memory');
      payload.push(1,...encode(minimum.value),...encode(maximum));
    }
    if(cursor!==end)throw new Error('Invalid runtime memory section');
    chunks.push(Uint8Array.from([id,...encode(payload.length),...payload]));found=true;
  }
  if(!found)throw new Error('Runtime must define its own bounded memory');
  const output=new Uint8Array(chunks.reduce((sum,chunk)=>sum+chunk.length,0));let position=0;for(const chunk of chunks){output.set(chunk,position);position+=chunk.length;}return output;
}
module.exports={boundedWasm};
