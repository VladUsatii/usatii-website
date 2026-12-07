"use client";
import { trackedUpload } from "@/lib/files/upload-client";
import { useEffect, useState } from 'react';
async function request(path, body) {
  const response = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Unable to load documents.');
  return result;
}
export default function JobDocuments({ customerId }) {
  const [data, setData] = useState(null), [open, setOpen] = useState(false), [source, setSource] = useState('customer'), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const path = `/api/dashboard/installers/jobs/${customerId}/documents`;
  useEffect(() => { let active = true; request(path).then(result => { if (active) setData(result); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, [path]);
  async function share(fileId, from = source) {
    setBusy(true); setError('');
    try { await request(path, { source: from, fileId }); setData(await request(path)); setOpen(false); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function upload(event) {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    setBusy(true); setError('');
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error('Choose a file under 25 MB.');
      await trackedUpload(file,async({transfer})=>{
      const uploadPath = `/api/dashboard/customers/${customerId}/uploads`;
      const fileInfo = { fileName: file.name, contentType: file.type || 'text/plain', sizeBytes: file.size };
      const signed = await request(uploadPath, { action: 'presign', ...fileInfo });
      await transfer(signed.uploadURL,signed.headers);
      const completed = await request(uploadPath, { action: 'complete', ...fileInfo, pathname: signed.pathname, kind: file.type.startsWith('image/') ? 'photo' : 'job_document', metadata: { customerSection: file.type.startsWith('image/') ? 'photos' : 'documents' } });
      await share(completed.entry.id, 'customer');
      },{destination:'Job documents'});
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const files = (source === 'customer' ? data?.customerFiles : data?.libraryFiles) || [];
  return <div className="mt-5 space-y-3">
    <div className="flex items-center justify-between"><h3 className="font-semibold">Job documents</h3><button className="rounded-lg border px-3 py-2 text-sm font-semibold" disabled={busy} onClick={() => setOpen(!open)}>Attach document</button></div>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {open && <div className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap gap-3"><button disabled={busy} onClick={() => setSource('customer')} className={source === 'customer' ? 'font-bold underline' : ''}>Customer documents</button><button disabled={busy} onClick={() => setSource('library')} className={source === 'library' ? 'font-bold underline' : ''}>Files</button><label className="cursor-pointer font-semibold">Upload from device<input className="hidden" type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/gif,text/plain" disabled={busy} onChange={upload}/></label></div>
      <p className="text-xs text-slate-500">PDFs, images, and text · up to 25 MB</p>
      {busy ? <p className="text-sm">Attaching…</p> : <ul className="max-h-64 divide-y overflow-auto">{files.map(file => <li key={file.id}><button className="w-full py-3 text-left text-sm hover:underline" onClick={() => share(file.id)}>{file.name}</button></li>)}{!files.length && <li className="py-3 text-sm text-slate-500">No documents here yet.</li>}</ul>}
    </div>}
    <ul className="divide-y">{(data?.shared || []).map(file => <li key={file.id} className="py-3 text-sm">{file.title}<span className="ml-2 text-xs text-slate-500">Shared with installers</span></li>)}</ul>
  </div>;
}
