import {useEffect,useRef,useState} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

function formatLegacyHandoff(source) {
  return source.split('\n\n').map((block,index)=>{
    if(index===0)return block.replace(/^(?!#)([^\n]+)/,'# $1');
    const [heading,...lines]=block.split('\n');
    if(!lines.length || heading.startsWith('#'))return block;
    return ['## '+heading,...lines.map(line=>'- '+line)].join('\n');
  }).join('\n\n');
}

function markdown(node) {
  if(node.nodeType===3)return node.textContent;
  const content=Array.from(node.childNodes,markdown).join('');
  switch(node.nodeName){
    case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': return '#'.repeat(Number(node.nodeName[1]))+' '+content+'\n\n';
    case 'P': case 'DIV': return content+'\n\n';
    case 'BR': return '\n';
    case 'B': case 'STRONG': return '**'+content+'**';
    case 'EM': case 'I': return '*'+content+'*';
    case 'A': return '['+content+']('+node.getAttribute('href')+')';
    case 'LI': return (node.parentElement?.tagName==='OL'?'1. ':'- ')+content.trim()+'\n';
    case 'UL': case 'OL': return content+'\n';
    default:return content;
  }
}

export default function CustomerHandoffEditor({customerId,item,onClose}) {
  const [source,setSource]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const editor=useRef(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetch(`/api/dashboard/customers/${customerId}/files/${item.id}?raw=1`,{signal:controller.signal})
      .then(r=>{if(!r.ok)throw Error('Unable to open the handoff.');return r.text();}).then(text=>setSource(item.name?.endsWith('.txt') && !text.startsWith('# ') ? formatLegacyHandoff(text) : text))
      .catch(e=>{if(e.name!=='AbortError')setError(e.message);});
    return ()=>controller.abort();
  },[customerId,item.id,item.name]);
  async function save(){
    setBusy(true);setError('');
    try{
      const response=await fetch(`/api/dashboard/customers/${customerId}/entries/${item.id}`,{
        method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({handoffMarkdown:markdown(editor.current).trim()})
      });
      if(!response.ok)throw Error((await response.json()).error || 'Unable to save the handoff.');
      onClose();
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <div className="fixed inset-0 z-[65] grid place-items-center bg-black/40 p-4">
    <section role="dialog" aria-modal="true" aria-label="Sales handoff" className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-xl bg-white p-5">
      <div className="mb-4 flex items-center gap-3">
        <h2 className="mr-auto text-lg font-bold">Sales handoff</h2>
        <button type="button" onClick={onClose}>Close</button>
        <button type="button" disabled={busy || source===null} className="rounded border px-3 py-1" onClick={save}>Save</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {source!==null && <div ref={editor} contentEditable suppressContentEditableWarning aria-label="Handoff document" role="textbox" aria-multiline="true" className="prose min-h-40 max-w-none rounded border p-4 [&_h1]:text-2xl [&_h2]:text-xl [&_h2]:font-bold [&_ul]:list-disc"
        onPaste={event=>{event.preventDefault();document.execCommand('insertText',false,event.clipboardData.getData('text/plain'));}}>
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{source}</ReactMarkdown>
      </div>}
    </section>
  </div>;
}
