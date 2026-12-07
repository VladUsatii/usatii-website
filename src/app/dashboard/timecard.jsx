'use client';

import { useEffect, useState } from 'react';

import AbsenceWindows from '@/components/dashboard/AbsenceWindows';

export default function Timecard() {
  const [windowMode, setWindowMode] = useState(null);
  const [entries, setEntries] = useState([]);
  const [busy, setBusy] = useState(true);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const open = entries.find(entry => !entry.ended_at);
  async function load(action) {
    setBusy(true);
    try {
      if (action) {
        const result = await fetch('/api/admin/timecard', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({action, id:open?.id, note}) });
        if (!result.ok) throw new Error('Unable to save clock action.');
        setNote('');
      }
      const result = await fetch('/api/admin/timecard', {cache:'no-store'});
      if (!result.ok) throw new Error('Unable to load time entries.');
      setEntries((await result.json()).entries);
      setError('');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  useEffect(() => { load(); }, []);
  return <section className="space-y-4 rounded-xl border bg-white p-5">
    <h2 className="text-2xl font-bold">Timecard</h2>
    <div className="flex flex-wrap gap-4">
      {open && <input className="rounded border p-2" placeholder="Shift note" aria-label="Shift note" value={note} maxLength={2000} onChange={event => setNote(event.target.value)}/>}
      <button disabled={busy} onClick={() => load(open ? 'stop' : 'start')}>{open ? 'Clock out' : 'Clock in'}</button>
      <button disabled={busy} onClick={() => load()}>Refresh</button>
      <button onClick={() => setWindowMode('org')}>My Org Chart</button>
      <button onClick={() => setWindowMode('request')}>Request Absence</button>
      <button onClick={() => setWindowMode('manage')}>Manage Absence</button>
    </div>
    {windowMode && <AbsenceWindows key={windowMode} mode={windowMode} onSwitch={setWindowMode} onClose={() => setWindowMode(null)}/>}
    {error && <p role="alert">{error}</p>}
    <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr>{['Clock in','Clock out','Hours','Shift note'].map(label => <th className="p-2" key={label}>{label}</th>)}</tr></thead>
      <tbody>{entries.map(entry => <tr className="border-t" key={entry.id}><td className="p-2">{new Date(entry.started_at).toLocaleString()}</td><td>{entry.ended_at ? new Date(entry.ended_at).toLocaleString() : 'On clock'}</td><td>{entry.ended_at ? ((new Date(entry.ended_at)-new Date(entry.started_at))/3600000).toFixed(2) : '—'}</td><td>{entry.note}</td></tr>)}</tbody>
    </table></div>
  </section>;
}
