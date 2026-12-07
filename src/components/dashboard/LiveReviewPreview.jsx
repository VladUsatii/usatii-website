'use client';
import {useEffect,useState} from 'react';
import styles from './AutomationsTab.module.css';

const fields = {qty:'Quantity', hours:'Labor hours per unit', labor:'Hourly labor rate', material:'Material cost per unit', waste:'Waste allowance', duplicate:'Repeated installation', answered:'Drawing question'};
function proposedValue(f) {
  if(f.field==='answered') return 'Proposed answer';
  if(f.field==='duplicate') return 'Same installation as estimate line '+(f.value+1);
  if(f.field==='waste') return new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:3}).format(f.value);
  if(f.field==='qty') return f.value+' '+(f.unit || '');
  if(['material','labor'].includes(f.field)) return '$'+f.value+(f.field==='labor'?'/hour':'/'+(f.unit || 'unit'));
  return String(f.value);
}

export default function LiveReviewPreview({runId,nodeId,batch,status}) {
  const [open,setOpen]=useState(false), [snapshot,setSnapshot]=useState(null), [error,setError]=useState('');
  const [search,setSearch]=useState('');
  const [retry,setRetry]=useState(0), [page,setPage]=useState(0), [selected,setSelected]=useState('latest');
  useEffect(()=>{
    if(!open) return;
    const controller=new AbortController();
    async function load() {
      try {
        const query=new URLSearchParams({livePreview:'1',run:runId,node:nodeId});
        const response=await fetch('/api/dashboard/automations/takeoff?'+query,{signal:controller.signal,cache:'no-store'});
        if(!response.ok) throw Error((await response.json()).error || 'Unable to load the workbook.');
        const form=await response.formData(), file=form.get('workbook');
        const XLSX=await import('xlsx');
        const book=XLSX.read(await file.arrayBuffer(),{type:'array'});
        const title=book.SheetNames[0], sheet=book.Sheets[title];
        const rows=new Map(), columns=new Set();
        for(const [key,cell] of Object.entries(sheet)) {
          if(!/^[A-Z]+\d+$/.test(key) || cell.v==null && !cell.f) continue;
          const {r,c}=XLSX.utils.decode_cell(key);
          if(!rows.has(r)) rows.set(r,{number:r+1,cells:{},notes:{}});
          rows.get(r).cells[c]=cell.w ?? (cell.v==null?'='+cell.f:String(cell.v));
          if(cell.c?.length) rows.get(r).notes[c]=cell.c.map(comment=>comment.t).join('\n');
          columns.add(c);
        }
        if(controller.signal.aborted) return;
        setSnapshot({...JSON.parse(form.get('review')),title,url:URL.createObjectURL(file),
          rows:[...rows.values()].sort((a,b)=>a.number-b.number),
          columns:[...columns].sort((a,b)=>a-b).map(i=>({i,label:XLSX.utils.encode_col(i)}))});
        setError('');
      } catch(e) { if(!controller.signal.aborted) setError(e.message); }
    }
    load();
    return ()=>controller.abort();
  },[runId,nodeId,batch,status,open,retry]);
  useEffect(()=>()=>{if(snapshot) URL.revokeObjectURL(snapshot.url);},[snapshot]);
  const allProposals=snapshot?.evidence.flatMap(b=>b.proposals) || [];
  const group=selected==='proposals' ? {proposals:allProposals} :
    snapshot?.evidence.find(b=>String(b.number)===selected) || snapshot?.evidence[0];
  const query=search.trim().toLowerCase();
  const visibleRows=(snapshot?.rows || []).filter(r=>!query || Object.values(r.cells).some(s=>String(s).toLowerCase().includes(query)));
  const pages=Math.max(1,Math.ceil(visibleRows.length/30)), current=Math.min(page,pages-1);
  return <details className={styles.liveReview} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Preview live workbook and findings</summary>
    {open && <>
      {error && <p role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>Retry preview</button></p>}
      {!snapshot && !error && <p role="status">Opening the draft workbook…</p>}
      {snapshot && <>
        <p>{snapshot.evidence.length} saved batches · <a download={'Takeoff-Review-'+snapshot.evidence.length+'-batches.xlsx'} href={snapshot.url}>Download this draft (.xlsx)</a></p>
        {snapshot.editWarning && <p>{snapshot.editWarning}</p>}
        {group && <><label>Batch findings <select value={selected} onChange={e=>setSelected(e.target.value)}>
          <option value="latest">Follow latest batch</option><option value="proposals">All proposed changes ({allProposals.length})</option>{snapshot.evidence.map(b=><option key={b.number} value={b.number}>Batch {b.number} · {b.proposals.length ? b.proposals.length+' proposed' : b.research?.length ? 'Sources' : 'No changes'}</option>)}
        </select></label>
        <div className={styles.reviewEvidence} aria-label="Review findings">
          <strong>{group.number ? 'Batch '+group.number : 'All proposed changes'}</strong>
          {group.warning && <p>{group.warning}</p>}
          {group.proposals.map((f,i)=><p key={i}><b>{f.item}</b><br/>{fields[f.field] || f.field} · {proposedValue(f)}<br/>{f.basis}</p>)}
          {group.research?.map((s,i)=><p key={i}><b>{s.title}</b><br/>{s.detail}</p>)}
          {!group.proposals.length && !group.research?.length && <p>{group.number ? 'This batch produced no supported changes.' : 'No changes have been proposed yet.'}</p>}
        </div></>}
        <strong>{snapshot.title}</strong>
        <label>Find in worksheet<input type="search" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label>
        {!visibleRows.length && <p>No matching rows.</p>}
        <div className={styles.reviewSheet} tabIndex={0} aria-label="Scrollable draft worksheet">
          <table aria-label="Draft worksheet"><thead><tr><th scope="col">Row</th>{snapshot.columns.map(c=><th scope="col" key={c.i}>{c.label}</th>)}</tr></thead>
          <tbody>{visibleRows.slice(current*30,current*30+30).map(r=><tr key={r.number}><th scope="row">{r.number}</th>{snapshot.columns.map(c=><td key={c.i}>{r.notes[c.i]?<details><summary>{r.cells[c.i] || 'View note'}</summary><p>{r.notes[c.i]}</p></details>:r.cells[c.i]}</td>)}</tr>)}</tbody></table>
        </div>
        <div className={styles.sheetNav}><button type="button" disabled={!current} onClick={()=>setPage(current-1)}>Previous rows</button>
          <span>Page {current+1} of {pages}</span><button type="button" disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Next rows</button></div>
      </>}
    </>}
  </details>;
}
