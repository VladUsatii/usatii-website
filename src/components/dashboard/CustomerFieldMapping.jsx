import { useState } from 'react';
import { CUSTOMER_FIELD_MAP } from '@/lib/sales/customer-field-map';

export function CustomerFieldMapping({api}) {
  const [recordingId,setRecordingId]=useState(''),[preview,setPreview]=useState(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function inspect() {
    setBusy(true);setError('');setPreview(null);
    try {setPreview(await api({action:'preview_customer_fields',recordingId:recordingId.trim()}));}
    catch (failure) {setError(failure.message);}
    finally {setBusy(false);}
  }
  return <details><summary>Customer field mappings</summary>
    <p>Each meeting is checked against these destinations. Supported values carry transcript citations. Missing values stay empty. Status comes from the Won event.</p>
    <label>Won recording ID<input value={recordingId} disabled={busy} onChange={e=>{setRecordingId(e.target.value);setPreview(null);}}/></label>
    <button type="button" disabled={busy || !recordingId.trim()} onClick={inspect}>{busy?'Reading transcript…':'Preview without saving'}</button>
    {preview?.native && <details><summary>Native records to write</summary>
      <ul>
        {preview.native.estimates.map((e,i)=><li key={'estimate'+i}>Draft estimate: {e.title}{e.quotedTotal!=null && ` · Quoted $${e.quotedTotal.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}`}<ul>{e.lines.map((l,j)=><li key={j}>{l.quantity} {l.unit} · {l.description}{l.unitPrice!==null && ' · $'+l.unitPrice+' per '+l.unit}</li>)}</ul></li>)}
        {preview.native.measurements.map((m,i)=><li key={'measurement'+i}>Measurement: {m.label} · {m.value} {m.unit} {m.location}</li>)}
        {preview.native.appointments.map((a,i)=><li key={'booking'+i}>Appointment: {a.title} · {a.startsAt}</li>)}
        {preview.native.deposit && <li>Production handoff deposit amount: ${preview.native.deposit.amount}</li>}
        <li>Documents · Sales handoff.txt</li>
      </ul></details>}
    {error && <p role="alert">{error}</p>}
    {Object.entries(CUSTOMER_FIELD_MAP).map(([section,fields])=><details key={section}><summary>{section}</summary><ul>{Object.entries(fields).map(([key,label])=><li key={key}>{label}{preview && <span> — {preview.fields[key]?.map(f=>f.value).join(' · ') || 'No supported value'}</span>}</li>)}</ul></details>)}
  </details>;
}
