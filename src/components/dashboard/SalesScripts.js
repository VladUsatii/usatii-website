'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, FileUp, Plus } from 'lucide-react';
import styles from './SalesTab.module.css';

const empty = () => ({ title: '', body: '', meetingType: '', scoringGuidance: '' });
async function request(options) {
  const response = await fetch('/api/dashboard/sales/scripts', { cache: 'no-store', ...options, headers: { 'Content-Type': 'application/json' } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Unable to load meeting scripts.');
  return data;
}
export function SalesScripts() {
  const [data,setData] = useState(null), [selectedId,setSelectedId] = useState(null), [form,setForm] = useState(null);
  const [error,setError] = useState(''), [busy,setBusy] = useState(false), [showArchived,setShowArchived] = useState(false);
  const [uploading, setUploading] = useState(false), [dragging, setDragging] = useState(false), [uploadedName, setUploadedName] = useState('');
  const fileInput = useRef(null), uploadLock = useRef(false);
  const load = useCallback(async () => { const result = await request(); setData(result); }, []);
  useEffect(() => { load().catch(failure => setError(failure.message)); }, [load]);
  const script = data?.scripts.find(item => item.id === selectedId);
  async function upload(files) {
    if (uploadLock.current || busy || !files?.length) return;
    setDragging(false); setError('');
    if (files.length !== 1) { setError('Upload one script file at a time.'); return; }
    const file = files[0];
    if (!/\.(pdf|docx|txt|md)$/i.test(file.name)) { setError('Upload a PDF, DOCX, TXT, or Markdown file.'); return; }
    if (file.size > 4 * 1024 * 1024) { setError('Choose a file smaller than 4 MB.'); return; }
    uploadLock.current = true; setUploading(true);
    try {
      const payload = new FormData(); payload.append('file', file);
      const response = await fetch('/api/dashboard/sales/scripts/import', { method: 'POST', body: payload });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to upload script.');
      setForm(current => current ? { ...current, title: current.title || result.title, body: result.body } : current);
      setUploadedName(file.name);
    } catch (failure) { setError(failure.message); }
    finally { uploadLock.current = false; setUploading(false); }
  }
  async function save(event) {
    event.preventDefault(); if (uploadLock.current) return; setBusy(true); setError('');
    try {
      const result = await request({ method: script ? 'PATCH' : 'POST', body: JSON.stringify({ ...form, ...(script ? { id: script.id, version: script.version } : {}) }) });
      await load(); setSelectedId(result.script.id); setForm(null);
    } catch(failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function archive() {
    setBusy(true); setError('');
    try { await request({ method:'PATCH',body:JSON.stringify({id:script.id,version:script.version,archived:!script.archived}) }); await load(); }
    catch(failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <>
    <header className={styles.header}><h2>{form ? script ? 'Edit meeting script' : 'New meeting script' : script ? script.title : 'Scripts'}</h2><div className={styles.row}>{selectedId || form ? <button className={styles.secondary} disabled={busy || uploading} onClick={()=>{setSelectedId(null);setForm(null);setError('');}}><ArrowLeft size={14}/>All scripts</button> : data?.canManage ? <button className={styles.primary} onClick={()=>{setForm(empty());setUploadedName('');setError('');}}><Plus size={14}/>Add script</button> : null}</div></header>
    {error ? <p className={styles.error} role="alert">{error}</p> : null}
    {!data ? <p role="status">Loading scripts…</p> : form && data.canManage ? <form onSubmit={save} className={styles.stack}>
      {!script ? <div className={styles.stack}>
        <input ref={fileInput} type="file" accept=".pdf,.docx,.txt,.md" aria-label="Upload meeting script" hidden disabled={busy || uploading} onChange={event=>{upload(event.target.files);event.target.value='';}}/>
        <button type="button" className={`${styles.scriptDropzone} ${dragging ? styles.scriptDropzoneActive : ''}`} disabled={busy || uploading} aria-describedby="script-upload-help"
          onClick={()=>fileInput.current?.click()}
          onDragOver={event=>{event.preventDefault();event.dataTransfer.dropEffect='copy';if(!uploading && !busy)setDragging(true);}}
          onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget))setDragging(false);}}
          onDrop={event=>{event.preventDefault();setDragging(false);upload(event.dataTransfer.files);}}>
          <FileUp size={28} aria-hidden="true"/>
          <strong>{uploading ? 'Reading your script…' : dragging ? 'Drop your script here' : 'Drag and drop your script here'}</strong>
          <span>{uploading ? 'Extracting the text for you to review.' : <>or <span className={styles.scriptBrowse}>browse files</span></>}</span>
          <small>PDF, DOCX, TXT, or Markdown · Up to 4 MB</small>
        </button>
        <p id="script-upload-help" className={styles.muted}>Upload fills in the meeting script below, replacing any current text. Review and edit it before saving.</p>
        <p role="status" className={styles.scriptUploadStatus}>{uploading ? 'Uploading and reading script…' : uploadedName ? <><CheckCircle2 size={15} aria-hidden="true"/>{uploadedName} imported. Ready to review.</> : null}</p>
      </div> : null}
      <div className={styles.formGrid}><label className={styles.field}>Title<input required maxLength={200} value={form.title} onChange={event=>setForm({...form,title:event.target.value})}/></label><label className={styles.field}>Meeting type<input maxLength={200} placeholder="e.g. Initial consultation" value={form.meetingType} onChange={event=>setForm({...form,meetingType:event.target.value})}/></label></div>
      <label className={styles.field}>Meeting script<textarea required disabled={uploading} maxLength={50000} style={{minHeight:320}} value={form.body} onChange={event=>setForm({...form,body:event.target.value})}/></label>
      <label className={styles.field}>Performance criteria and scoring guidance<textarea maxLength={20000} placeholder="Describe the expected behaviors and what successful execution looks like." value={form.scoringGuidance} onChange={event=>setForm({...form,scoringGuidance:event.target.value})}/></label>
      <div className={styles.row}><button className={styles.primary} disabled={busy || uploading}>{busy?'Saving…':'Save script'}</button><button type="button" className={styles.secondary} disabled={busy || uploading} onClick={()=>setForm(null)}>Cancel</button></div>
    </form> : script ? <>
      <div className={styles.row}><span className={styles.muted}>{script.meeting_type || 'All meeting types'} · Version {script.version} · Updated {new Date(script.updated_at).toLocaleDateString()}{script.archived?' · Archived':''}</span>{data.canManage ? <><button className={styles.secondary} disabled={busy} onClick={()=>setForm({title:script.title,body:script.body,meetingType:script.meeting_type,scoringGuidance:script.scoring_guidance})}>Edit</button><button className={styles.secondary} disabled={busy} onClick={archive}>{script.archived?'Restore':'Archive'}</button></> : null}</div>
      <article className={styles.segment} style={{whiteSpace:'pre-wrap',lineHeight:1.8}}>{script.body}</article>
      {script.scoring_guidance ? <section className={styles.segment}><h3 className="mb-3 font-semibold">Performance criteria</h3><p style={{whiteSpace:'pre-wrap',lineHeight:1.8}}>{script.scoring_guidance}</p></section> : null}
    </> : <>
      <label className={`${styles.check} mb-4`}><input type="checkbox" checked={showArchived} onChange={event=>setShowArchived(event.target.checked)}/>Show archived scripts</label>
      <div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Script</th><th>Meeting type</th><th>Updated</th><th>Status</th></tr></thead><tbody>{data.scripts.filter(item=>showArchived||!item.archived).map(item=><tr key={item.id}><td><button className={styles.titleButton} onClick={()=>setSelectedId(item.id)}>{item.title}</button></td><td>{item.meeting_type||'All meetings'}</td><td>{new Date(item.updated_at).toLocaleDateString()} · {item.updated_by_name}</td><td>{item.archived?'Archived':'Available'}</td></tr>)}</tbody></table></div>
      {!data.scripts.some(item=>showArchived||!item.archived) ? <p className={styles.empty}>No meeting scripts yet.</p> : null}
    </>}
  </>;
}
