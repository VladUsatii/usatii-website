'use client';
import {TableActions,useTableSelection} from './TableSelection';
import {pulse,ripplePress,WorkCount} from './WorkFlowMotion';
import { requestedView } from "@/lib/dashboard-feature-search";
import { motion, useReducedMotion } from 'framer-motion';
import RefreshButton from '@/components/ui/RefreshButton';
import { RelationshipPopover } from '@/components/dashboard/relationships/RelationshipPopover';
import SuggestedInput from "@/components/ui/SuggestedInput";
import FilterPopover from "@/components/ui/FilterPopover";


import DateInput from "@/components/ui/DateTimeSelector";

import SiteSelect from "@/components/ui/Selector";


import { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, ClipboardCheck, Headphones, Mic, Upload, ArrowLeft, Square, Video, ChevronDown, Zap, Search, CalendarDays, UserRound, UsersRound, Filter, SlidersHorizontal, ArrowDownUp, CircleCheck, CircleAlert, LoaderCircle, Circle, Phone, DoorOpen, Eye, EyeOff, X, MessageSquare, ListVideo, Plus, FileText } from 'lucide-react';
import { AUDIO_FORMATS, MAX_AUDIO_BYTES, SALES_ANALYSIS_VERSION, SALES_RUBRIC, mean } from '@/lib/sales/model';
import styles from './SalesTab.module.css';
import { SalesScripts } from './SalesScripts';

const BASE = '/api/dashboard/sales';
const dateInput = date => new Date(date).toISOString().slice(0, 10);
const duration = seconds => { const n = Math.max(0, Math.floor(Number(seconds) || 0)); return `${Math.floor(n / 3600) ? `${Math.floor(n / 3600)}:` : ''}${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; };
const score = value => typeof value === 'number' ? value : '—';
async function api(path = '', options = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) cancel();
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timeout = !options.method || options.method === 'GET' ? setTimeout(cancel, 30000) : null;
  try {
    const response = await fetch(`${BASE}${path}`, { cache: 'no-store', ...options, signal: controller.signal, headers: { 'Content-Type': 'application/json', ...options.headers } });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Unable to complete this request. Please retry.');
    return result;
  } catch (failure) {
    if (controller.signal.aborted && !options.signal?.aborted) throw new Error('Sales took too long to respond. Refresh to try again.');
    throw failure;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancel);
  }
}
async function audioFileDuration(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    const done = value => { clearTimeout(timer); audio.onloadedmetadata = null; audio.onerror = null; audio.removeAttribute('src'); audio.load(); URL.revokeObjectURL(url); resolve(value); };
    const timer = setTimeout(() => done(0), 10000);
    audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? audio.duration : 0);
    audio.onerror = () => done(0);
    audio.preload = 'metadata'; audio.src = url;
  });
}
async function uploadAudio(id, file, seconds) {
  const type = file.type.split(';')[0];
  if (!AUDIO_FORMATS[type] || !file.size || file.size > MAX_AUDIO_BYTES) throw new Error('Use WAV, MP3, MP4, WebM or Ogg audio up to 25 MB.');
  if (!(seconds > 0)) seconds = await audioFileDuration(file);
  const { url } = await api(`/recordings/${id}/upload`, { method: 'POST', body: JSON.stringify({ type, bytes: file.size }) });
  const uploaded = await fetch(url, { method: 'PUT', headers: { 'Content-Type': type }, body: file });
  if (!uploaded.ok) throw new Error('Audio upload failed. Your draft is saved; open it to retry uploading.');
  await api(`/recordings/${id}/complete`, { method: 'POST', body: JSON.stringify({ durationSeconds: seconds }) });
}
function Score({ value }) { return <span className={`${styles.score} ${typeof value !== 'number' ? styles.noScore : value < 50 ? styles.lowScore : value >= 80 ? styles.highScore : ''}`}>{score(value)}</span>; }
function RecordingSelection({record, selection}) {
  const checked = selection.visible.includes(record.id);
  const Icon = checked ? CircleCheck : record.status === 'failed' ? CircleAlert : record.status === 'processing' ? LoaderCircle : Circle;
  return <label className={styles.recordingSelection} title={`${checked?'Deselect':'Select'} recording · ${record.status || 'Unprocessed'}`}>
    <input type="checkbox" aria-label={`Select ${record.title}`} checked={checked} onChange={()=>selection.toggle(record.id)}/>
    <Icon size={17} aria-hidden="true"/>
  </label>;
}
function Empty({ title, text }) { return <div className={styles.empty}><Headphones size={30} /><h3>{title}</h3><p className={styles.muted}>{text}</p></div>; }
function Stat({ label, value, note }) { return <div className={styles.stat}><span className={styles.muted}>{label}</span><strong>{value}</strong><span className={styles.muted}>{note}</span></div>; }

function SalesTransition({ id, className, children }) {
  const reduce = useReducedMotion();
  return <motion.div key={id} className={className} initial={{ opacity: 0, y: reduce ? 0 : 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduce ? 0 : .16 }}>{children}</motion.div>;
}

function SalesFrame({ tab, onTab, canWrite, onCreate, locked = false, children }) {
  return <section className={styles.workspace} aria-label="Sales workspace"><aside className={styles.sidebar}>{canWrite && <div className={styles.recordButton}><button disabled={locked} onClick={onCreate}><Video size={15} />Record</button><button disabled={locked} aria-label="Upload recording" onClick={onCreate}><ChevronDown size={15} /></button></div>}<nav aria-label="Sales views">{[['recordings','Recordings',Mic],['scorecards','Scorecards',ClipboardCheck],['analytics','Analytics',BarChart3],['follow-ups','Follow-ups',Zap],['comments','Comments',MessageSquare],['scripts','Scripts',FileText]].map(([id,label,Icon]) => <button key={id} className={`${styles.sideItem} ${(tab === id || id === 'recordings' && ['leaderboard','playlists'].includes(tab)) ? styles.sideActive : ''}`} aria-current={tab === id ? 'page' : undefined} disabled={locked} onClick={() => onTab(id)}><Icon size={16} />{label}</button>)}</nav></aside><div className={styles.main}>{children}</div></section>;
}
function FilterMenu({icon,label,children}) { return <FilterPopover icon={icon} label={label} className={styles.filterMenu} menuClassName={styles.filterPopover}>{children}</FilterPopover>; }

function categoryScore(records, categoryId) {
  return mean(records.map(record => record.analysis?.categories?.find(category => category.id === categoryId)?.score));
}
function criterionScore(records, categoryId, name) {
  return mean(records.flatMap(record => (record.analysis?.criteria || []).filter(item => item.category === categoryId && item.name === name).map(item => item.score)));
}
function scoreDiff(teamScore, orgScore) {
  if (typeof teamScore !== 'number' || typeof orgScore !== 'number') return '—';
  const difference = teamScore - orgScore;
  return difference === 0 ? '±0' : `${difference > 0 ? '+' : ''}${difference}`;
}
function TeamScorecardModal({ team, records, from, to, onClose, onViewTeam }) {
  const reduce = useReducedMotion();
  const closeButton = useRef(null);
  const teamRecords = records.filter(record => (record.team || 'Unassigned') === team.name);
  const scoredRecords = teamRecords.filter(record => typeof record.analysis?.overallScore === 'number');
  const days = [];
  for (let cursor = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`); cursor <= end; cursor = new Date(cursor.getTime() + 86400000)) {
    const day = cursor.toISOString().slice(0, 10);
    const matches = scoredRecords.filter(record => String(record.recorded_at).slice(0, 10) === day);
    days.push({ day, count: matches.length, score: mean(matches.map(record => record.analysis?.overallScore)) });
  }
  const maxScore = Math.max(100, ...days.map(day => day.score || 0));
  useEffect(() => {
    closeButton.current?.focus();
    const closeOnEscape = event => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', closeOnEscape);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', closeOnEscape); document.body.style.overflow = previousOverflow; };
  }, [onClose]);
  return <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduce ? 0 : .16 }} className={styles.modalBackdrop} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.section initial={{ y: reduce ? 0 : 10, scale: reduce ? 1 : .98 }} animate={{ y: 0, scale: 1 }} transition={{ duration: reduce ? 0 : .18 }} className={styles.scorecardModal} role="dialog" aria-modal="true" aria-labelledby="team-scorecard-title">
      <button ref={closeButton} className={styles.modalClose} aria-label="Close team scorecard" onClick={onClose}><X size={19}/></button>
      <div className={styles.modalHeader}><div><h2 id="team-scorecard-title">{team.name} <Score value={team.score}/></h2><p>{scoredRecords.length} Scored Recording{scoredRecords.length === 1 ? '' : 's'}</p></div><button className={styles.teamPageButton} onClick={onViewTeam}>View Team Page</button></div>
      <div className={styles.modalSection}><h3>Scorecard trend</h3><p className={styles.modalHelp}>Number above each bar is scored recordings; the number inside is the scorecard average for that period.</p>
        <div className={styles.trendChart} role="img" aria-label={days.map(day => `${day.day}: ${day.count} scored recordings, average ${score(day.score)}`).join('; ')}>
          {days.map(day => <div className={styles.trendDay} key={day.day}><span className={styles.trendCount}>{day.count || ''}</span><div className={`${styles.trendBar} ${day.score === null ? styles.emptyTrendBar : ''}`} style={{height: `${Math.max(day.score === null ? 0 : 8, ((day.score || 0) / maxScore) * 208)}px`}}>{day.score !== null && <strong>{day.score}</strong>}</div><span>{new Date(`${day.day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span></div>)}
        </div>
      </div>
      <div className={styles.modalSection}><h3>Performance Breakdown</h3>
        <div className={styles.breakdownStack}>{SALES_RUBRIC.map(category => { const teamCategoryScore = categoryScore(teamRecords, category.id); const orgCategoryScore = categoryScore(records, category.id); return <section className={styles.breakdownCard} key={category.id}><div className={styles.breakdownHeader}><h4>{category.label} <Score value={teamCategoryScore}/></h4><p>Category Weight: {category.weight}%</p></div><div className={styles.tableScroll}><table className={`${styles.table} ${styles.breakdownTable}`}><thead><tr><th>Metric</th><th>Team</th><th>Org</th><th>Diff</th></tr></thead><tbody>{category.criteria.map(name => { const teamValue = criterionScore(teamRecords, category.id, name); const orgValue = criterionScore(records, category.id, name); const difference = typeof teamValue === 'number' && typeof orgValue === 'number' ? teamValue - orgValue : null; return <tr key={name}><td>{name}</td><td><Score value={teamValue}/></td><td><Score value={orgValue}/></td><td className={difference === null || difference === 0 ? styles.neutralDiff : difference > 0 ? styles.positiveDiff : styles.negativeDiff}>{scoreDiff(teamValue, orgValue)}</td></tr>;})}</tbody></table></div></section>; })}</div>
      </div>
    </motion.section>
  </motion.div>;
}

function PlaylistsView({ canWrite, onOpenRecording }) {
  const [playlists, setPlaylists] = useState([]);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [selectedPlaylist, setSelectedPlaylist] = useState(null);
  const load = useCallback(async () => { setBusy(true); try { setPlaylists((await api('/playlists')).playlists || []); } catch (failure) { setError(failure.message); } finally { setBusy(false); } }, []);
  useEffect(() => { load(); }, [load]);
  async function create(event) { event.preventDefault(); setBusy(true); setError(''); try { await api('/playlists', { method: 'POST', body: JSON.stringify({ title, description }) }); setTitle(''); setDescription(''); setCreating(false); await load(); } catch (failure) { setError(failure.message); setBusy(false); } }
  async function openPlaylist(id) { setBusy(true); setError(''); try { setSelectedPlaylist((await api(`/playlists/${id}/recordings`)).playlist); } catch (failure) { setError(failure.message); } finally { setBusy(false); } }
  if (selectedPlaylist) return <div>{error&&<div role="alert" className={styles.error}>{error}</div>}<button className={styles.secondary} onClick={()=>setSelectedPlaylist(null)}><ArrowLeft size={14}/> Playlists</button><header className={styles.playlistDetailHeader}><div><h3>{selectedPlaylist.title}</h3><p>{selectedPlaylist.description||'No description'}</p></div><span>{selectedPlaylist.recordings.length} recording{selectedPlaylist.recordings.length===1?'':'s'}</span></header>{!selectedPlaylist.recordings.length?<Empty title="No recordings yet" text="Open a recording and add it to this playlist."/>:<div className={styles.libraryTable}><table className={styles.table} data-recordings-table onPointerDown={ripplePress}><thead><tr><th>Title</th><th>Outcome</th><th>User</th><th>Duration</th><th>Team</th><th>Date</th><th>Score</th></tr></thead><tbody>{selectedPlaylist.recordings.map(record=><tr key={record.id}><td><button className={styles.recordingTitle} onClick={()=>onOpenRecording(record.id)}>{record.title}</button></td><td>{record.outcome || "unknown"}</td><td>{record.rep_name}</td><td>{duration(record.duration_seconds)}</td><td>{record.team||'—'}</td><td>{new Date(record.recorded_at).toLocaleString()}</td><td><Score value={record.analysis?.overallScore}/></td></tr>)}</tbody></table></div>}</div>;
  return <div className={styles.playlists}>
    {error && <div role="alert" className={styles.error}>{error}</div>}
    {canWrite && <section className={styles.playlistHero}><ListVideo size={28}/><div><h3>{playlists.length ? 'Create a playlist' : 'Create your first playlist'}</h3><p>Organize your recordings into playlists to share with your team.</p></div><button className={styles.primary} onClick={()=>setCreating(value=>!value)}><Plus size={14}/> Create playlist</button></section>}
    {creating && <form className={`${styles.panel} ${styles.playlistForm}`} onSubmit={create}><label className={styles.field}>Title<input required maxLength={120} value={title} onChange={event=>setTitle(event.target.value)}/></label><label className={styles.field}>Description<textarea maxLength={500} value={description} onChange={event=>setDescription(event.target.value)}/></label><div className={styles.row}><button className={styles.primary} disabled={busy}>Create playlist</button><button type="button" className={styles.secondary} onClick={()=>setCreating(false)}>Cancel</button></div></form>}
    <h3 className={styles.sectionTitle}>Public Playlists</h3>
    {busy && !playlists.length ? <p role="status">Loading playlists…</p> : !playlists.length ? <Empty title="No playlists yet" text="Create a playlist, then add recordings from their detail page."/> : <div className={styles.libraryTable}><table className={styles.table}><thead><tr><th>Title</th><th>Description</th><th>Recordings</th><th>Date Created</th><th>Last Modified</th></tr></thead><tbody>{playlists.map(playlist=><tr key={playlist.id}><td><button className={styles.titleButton} onClick={()=>openPlaylist(playlist.id)}>{playlist.title}</button></td><td>{playlist.description || '—'}</td><td>{playlist.recording_count}</td><td>{new Date(playlist.created_at).toLocaleDateString()}</td><td>{new Date(playlist.updated_at).toLocaleDateString()}</td></tr>)}</tbody></table></div>}
  </div>;
}

function CommentsView({ canWrite, recordingId = '', recordingTitle = '', onOpenRecording }) {
  const [threads, setThreads] = useState([]);
  const [selected, setSelected] = useState(recordingId);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => { try { const suffix = recordingId ? `?recordingId=${encodeURIComponent(recordingId)}` : ''; const result = await api(`/comments${suffix}`); setThreads(result.threads || []); if (recordingId) setSelected(recordingId); } catch (failure) { setError(failure.message); } }, [recordingId]);
  useEffect(() => { let ignore = false; const suffix = recordingId ? `?recordingId=${encodeURIComponent(recordingId)}` : ''; api(`/comments${suffix}`).then(result => { if (!ignore) setThreads(result.threads || []); }).catch(failure => { if (!ignore) setError(failure.message); }); return () => { ignore = true; }; }, [recordingId]);
  const active = threads.find(thread=>thread.recording_id===selected) || threads[0] || (recordingId ? { recording_id: recordingId, title: recordingTitle || 'This recording', rep_name: '', team: '', comments: [] } : null);
  async function markRead(id = '') { await api('/comments', { method: 'PATCH', body: JSON.stringify(id ? { recordingId: id } : {}) }); await load(); }
  async function post(event) { event.preventDefault(); if (!body.trim() || !active) return; try { await api('/comments', { method: 'POST', body: JSON.stringify({ recordingId: active.recording_id, body, startSeconds: null }) }); setBody(''); await load(); } catch (failure) { setError(failure.message); } }
  if (!threads.length && !recordingId) return <div>{error && <div role="alert" className={styles.error}>{error}</div>}<Empty title="You have no threads" text="Comments added to recordings will appear here."/></div>;
  return <div className={styles.commentsWorkspace}>{error && <div role="alert" className={styles.error}>{error}</div>}{!recordingId && <aside className={styles.commentThreads}><div className={styles.commentToolbar}><strong>All</strong><button className={styles.link} onClick={()=>markRead()}>Mark all as read</button></div>{threads.map(thread=><button key={thread.recording_id} className={`${styles.commentThread} ${active?.recording_id===thread.recording_id?styles.selectedThread:''}`} onClick={()=>{setSelected(thread.recording_id);markRead(thread.recording_id);}}><span>{thread.title}{thread.unread&&<i/>}</span><small>{thread.comment_count} comment{thread.comment_count===1?'':'s'} · {thread.rep_name}</small></button>)}</aside>}<section className={styles.commentConversation}><header><div><h3>{active.title}</h3><p>{active.rep_name} · {active.team || 'Sales'}</p></div>{onOpenRecording&&<button className={styles.secondary} onClick={()=>onOpenRecording(active.recording_id)}>Open recording</button>}</header><div className={styles.commentMessages}>{active.comments.map(comment=><article key={comment.id}><div><strong>{comment.authorName}</strong><time>{new Date(comment.createdAt).toLocaleString()}</time></div><p>{comment.body}</p>{comment.startSeconds!==null&&<span>{duration(comment.startSeconds)}</span>}</article>)}</div>{canWrite&&<form className={styles.commentComposer} onSubmit={post}><textarea aria-label="Add a comment" value={body} onChange={event=>setBody(event.target.value)} maxLength={3000} placeholder="Add a comment…"/><button className={styles.primary} disabled={!body.trim()}>Comment</button></form>}</section></div>;
}
function FollowUpsView({ records, canWrite, onOpenRecording, onChanged }) {
  const [error, setError] = useState('');
  const opportunities = records.filter(record => record.analysis?.nextSteps?.length);
  const openCount = opportunities.reduce((count, record) => count + record.analysis.nextSteps.filter((_item,index)=>!record.completed_follow_ups?.includes(index)).length, 0);
  async function setCompleted(record, index, completed) {
    const current = record.completed_follow_ups || [];
    setError('');
    try { await api(`/recordings/${record.id}`, { method: 'PATCH', body: JSON.stringify({ completedFollowUps: completed ? [...new Set([...current,index])] : current.filter(value=>value!==index) }) }); onChanged(); }
    catch (failure) { setError(failure.message); }
  }
  if (!opportunities.length) return <Empty title="No follow-ups" text="Analyze a recording to surface its next steps."/>;
  if (error) return <div role="alert" className={styles.error}>{error} <button className={styles.link} onClick={()=>setError('')}>Dismiss</button></div>;
  return <div className={styles.followUps}><div className={styles.followUpSummary}><span>Open follow-ups <strong>{openCount}</strong></span><span>Opportunities <strong>{opportunities.length}</strong></span></div>{opportunities.map(record=>{const openIndex=record.analysis.nextSteps.findIndex((_item,index)=>!record.completed_follow_ups?.includes(index));const nextIndex=openIndex<0?0:openIndex;const next=record.analysis.nextSteps[nextIndex];const completed=record.completed_follow_ups?.includes(nextIndex);return <article className={styles.followUpCard} key={record.id}><header><div><button className={styles.titleButton} onClick={()=>onOpenRecording(record.id)}>{record.title}</button><span>{new Date(record.recorded_at).toLocaleString()} · {record.rep_name}</span></div><Score value={record.analysis.overallScore}/></header><div className={styles.followUpCopy}><h4>Recap</h4><p>{record.analysis.summary?.[0]?.text || 'Review the recording summary for context.'}</p><h4>Recommended action</h4><p>{next.text}</p></div><footer><span>Follow-up {(record.completed_follow_ups?.length||0)}/{record.analysis.nextSteps.length}</span>{canWrite&&<SiteSelect aria-label={`Follow-up status for ${record.title}`} className={styles.select} value={completed?'done':'todo'} onChange={event=>setCompleted(record,nextIndex,event.target.value==='done').catch(()=>{})}><option value="todo">To do</option><option value="done">Done</option></SiteSelect>}<button className={styles.secondary} onClick={()=>onOpenRecording(record.id)}>View follow-up</button></footer></article>;})}</div>;
}
function AnalyticsView({ analytics, records, onOpenRecording }) {
  const [view, setView] = useState(() => requestedView("sales", "salesAnalytics") || 'rep-activity');
  const views = [['rep-activity','Rep Activity'],['rep-deep-dive','Rep Deep Dive'],['coach-activity','Coach Activity'],['coach-deep-dive','Coach Deep Dive'],['crm-insights','CRM Insights']];
  const reviewed = records.filter(record=>record.viewed).length;
  return <><nav className={styles.analyticsTabs}>{views.map(([id,label])=><button key={id} className={view===id?styles.analyticsActive:''} onClick={()=>setView(id)}>{label}</button>)}</nav>
    {view==='rep-activity'&&<><div className={styles.analyticsSection}><h3>Usage Snapshot</h3><div className={styles.stats}><Stat label="Total Recordings" value={analytics.count}/><Stat label="Users Recorded" value={analytics.leaderboard.length}/><Stat label="Conversation Time" value={duration(analytics.durationSeconds)}/><Stat label="Average Score" value={score(analytics.averageScore)}/><Stat label="Confirmed Wins" value={analytics.wins}/></div></div><div className={styles.analyticsSection}><h3>Daily Recordings Trends</h3>{!analytics.daily.length?<Empty title="No activity" text="Adjust the date range or add a recording."/>:<div className={styles.chart} role="img" aria-label={analytics.daily.map(day=>`${day.day}: ${day.count} recordings`).join('; ')}>{analytics.daily.map(day=><div key={day.day} className={styles.chartDay} title={`${day.day}: ${day.count} recordings`}><span>{day.count}</span><div className={styles.chartBar} style={{height:`${day.count/Math.max(...analytics.daily.map(item=>item.count))*200}px`}}/><span>{day.day.slice(5)}</span></div>)}</div>}</div></>}
    {view==='rep-deep-dive'&&<div className={styles.analyticsSection}><h3>Rep Deep Dive</h3><div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Rep</th><th>Teams</th><th>Recordings</th><th>Scored</th><th>Conversation Time</th><th>Average Score</th><th>Wins</th></tr></thead><tbody>{analytics.leaderboard.map(rep=><tr key={rep.id}><td>{rep.name}</td><td>{rep.teams.join(', ')||'—'}</td><td>{rep.recordings}</td><td>{rep.scoredRecordings}</td><td>{duration(rep.durationSeconds)}</td><td><Score value={rep.score}/></td><td>{rep.wins}</td></tr>)}</tbody></table></div></div>}
    {view==='coach-activity'&&<><div className={styles.analyticsSection}><h3>Coach Activity</h3><div className={styles.stats}><Stat label="Recordings Reviewed" value={reviewed}/><Stat label="Review Coverage" value={`${analytics.count?Math.round(reviewed/analytics.count*100):0}%`}/><Stat label="Open Follow-ups" value={records.reduce((sum,record)=>sum+(record.analysis?.nextSteps?.length||0)-(record.completed_follow_ups?.length||0),0)}/></div></div><div className={styles.analyticsSection}><h3>Recently reviewed</h3>{records.filter(record=>record.viewed).map(record=><button key={record.id} className={styles.analyticsRecord} onClick={()=>onOpenRecording(record.id)}><span>{record.title}</span><small>{record.rep_name} · {new Date(record.recorded_at).toLocaleDateString()}</small></button>)}</div></>}
    {view==='coach-deep-dive'&&<div className={styles.analyticsSection}><h3>Coach Deep Dive</h3><div className={styles.teamGrid}>{analytics.teams.map(team=><article className={styles.teamCard} key={team.name}><span className={styles.teamName}>{team.name}<Score value={team.score}/></span><small>{team.scoredRecordings} scored recordings</small>{team.categories.map(category=><span className={styles.teamMetric} key={category.id}><span>{SALES_RUBRIC.find(item=>item.id===category.id)?.label}</span><Score value={category.score}/></span>)}</article>)}</div></div>}
    {view==='crm-insights'&&<><div className={styles.analyticsSection}><h3>CRM Insights</h3><div className={styles.stats}><Stat label="Confirmed Wins" value={analytics.wins}/><Stat label="Follow-up Outcomes" value={records.filter(record=>record.outcome==='follow-up').length}/><Stat label="Lost" value={records.filter(record=>record.outcome==='lost').length}/><Stat label="Unknown" value={records.filter(record=>record.outcome==='unknown').length}/></div></div><div className={styles.analyticsSection}><h3>Customer Objections</h3>{analytics.objections.length?analytics.objections.map((item,index)=><p className={styles.insight} key={index}>{item.text} <span className={styles.badge}>{item.count}</span></p>):<p className={styles.muted}>No supported objections in this period.</p>}</div></>}
  </>;
}
export function SalesTab({ canWrite = false }) {
  const reduceMotion = useReducedMotion();
  const [tab, setTab] = useState(() => requestedView("sales", "salesView") || 'recordings');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState(null);
  useEffect(() => { setSelectedId(new URLSearchParams(window.location.search).get('recordingId')); }, []);
  const [creating, setCreating] = useState(false);
  const [rankBy, setRankBy] = useState('recordings');
  const [sortBy, setSortBy] = useState('newest');
  const [page, setPage] = useState(1);
  const [expandedCategory, setExpandedCategory] = useState('');
  const [selectedTeam, setSelectedTeam] = useState(null);
  const [columns, setColumns] = useState({ user: true, duration: true, team: true, date: true, score: true, viewed: true });
  const [filters, setFilters] = useState({ from: '', to: '', rep: '', team: '', q: '' });
  const library = tab === 'recordings';
  const fromDay = filters.from || (library ? '' : dateInput(Date.now() - 6 * 86400000));
  const throughDay = filters.to || (library ? '' : dateInput(Date.now()));
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true); setError('');
      try {
        const params = new URLSearchParams({ rep: filters.rep, team: filters.team, q: filters.q });
        if (fromDay) params.set('from', fromDay + 'T00:00:00Z');
        if (throughDay) params.set('to', new Date(Date.parse(throughDay + 'T00:00:00Z') + 86400000).toISOString());
        if (library) {
          if(filters.outcome)params.set('outcome',filters.outcome);
          params.set('view', 'library');
          params.set('page', String(page));
          params.set('sort', sortBy);
        }
        const result = await api(`?${params}`, { signal: controller.signal });
        setData(result);
      } catch (failure) { if (!controller.signal.aborted) { setError(failure.message); setData(null); } }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [filters, revision, fromDay, throughDay, library, page, sortBy]);
  const refresh = () => setRevision(value => value + 1);
  const analytics = data?.analytics;
  const records = [...(data?.records || [])].sort((a,b) => sortBy === 'score' ? (b.analysis?.overallScore ?? -1) - (a.analysis?.overallScore ?? -1) : sortBy === 'oldest' ? new Date(a.recorded_at) - new Date(b.recorded_at) : new Date(b.recorded_at) - new Date(a.recorded_at));
  const selection=useTableSelection(records.map(record=>record.id));
  async function setOutcome(ids,outcome){
    const results=[];
    for(const id of ids){
      try{await api('/recordings/'+id,{method:'PATCH',body:JSON.stringify({outcome})});results.push(true);}
      catch{results.push(false);}
    }
    const failed=results.filter(result=>!result).length;
    if(!failed)pulse(document.querySelector('[data-recordings-table]'));
    selection.clear();
    refresh();
    if(failed)setBulkError(`${failed} recording updates failed. Check recording access and try again.`);
  }
  const [bulkError,setBulkError]=useState('');
  const totalRecords = data?.total ?? records.length;
  const people = data?.people || [];
  const recordingPeople = [...new Map([...people, ...(data?.filterOptions?.reps || []), ...(data?.records || []).map(record => ({id:String(record.rep_id),name:record.rep_name}))].map(person => [person.id,person])).values()];
  const ranking = [...(analytics?.leaderboard || [])].sort((a, b) => (b[rankBy] ?? -1) - (a[rankBy] ?? -1) || a.name.localeCompare(b.name));
  const rankLabel = { recordings: 'Recordings', wins: 'Wins', score: 'Average score', durationSeconds: 'Conversation time' }[rankBy];
  const setFilter = (key, value) => { setFilters(current => ({ ...current, [key]: value })); setPage(1); };
  const onTab = id => { if ((id === 'recordings') !== library) setLoading(true); setTab(id); setSelectedId(null); setSelectedTeam(null); setCreating(false); };
  const dateFields = <><label className={styles.field}>From (UTC)<DateInput type="date" value={fromDay} onChange={e => setFilter('from', e.target.value)} /></label><label className={styles.field}>Through (UTC)<DateInput type="date" value={throughDay} onChange={e => setFilter('to', e.target.value)} /></label><button className={styles.secondary} onClick={() => { setFilters(current => ({...current,from:dateInput(Date.now()-6*86400000),to:dateInput(Date.now())})); setPage(1); }}>Last 7 days</button>{library && <button className={styles.secondary} onClick={()=>{setFilters(current=>({...current,from:"",to:""}));setPage(1);}}>All dates</button>}</>;
  const repFields = <label className={styles.field}>Sales rep<SiteSelect value={filters.rep} onChange={e => setFilter('rep', e.target.value)}><option value="">All users</option>{recordingPeople.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</SiteSelect></label>;
  const teamFields = <label className={styles.field}>Team<SuggestedInput options={data?.filterOptions?.teams || [...new Set(records.map(record=>record.team).filter(Boolean))]} placeholder="All teams" value={filters.team} onChange={e => setFilter('team', e.target.value)} /></label>;
  const subTabs = <nav className={styles.tabs} aria-label="Recording views">{[['recordings','All Recordings'],['leaderboard','Leaderboard'],['playlists','Playlists']].map(([id,label]) => <button key={id} className={`${styles.tab} ${tab === id ? styles.active : ''}`} aria-current={tab===id?'page':undefined} onClick={()=>onTab(id)}>{label}</button>)}</nav>;
  let content;
  if (creating) content = <CreateRecording people={people} actorId={data?.actorId} isAdmin={data?.isAdmin} onCancel={() => setCreating(false)} onSaved={id => { setCreating(false); setSelectedId(id); refresh(); }} />;
  else if (selectedId) content = <RecordingDetail id={selectedId} actorId={data?.actorId} isAdmin={data?.isAdmin} canWrite={canWrite} onBack={() => { setSelectedId(null); refresh(); }} />;
  else if (tab === 'scripts') content = <SalesScripts/>;
  else content = <>
    <header className={styles.header}><h2>{['recordings','leaderboard','playlists'].includes(tab) ? 'Recordings' : tab === 'scorecards' ? 'Scorecards' : tab === 'analytics' ? 'Analytics' : tab === 'comments' ? 'Comments' : 'Follow-ups'}</h2></header>
    {['recordings','leaderboard','playlists'].includes(tab) && subTabs}
    {tab === 'recordings' ? <div className={`${styles.filters} ${styles.recordingFilters}`} onPointerDown={ripplePress}><label className={styles.search}><Search size={16}/><input aria-label="Search recordings" type="search" placeholder="Search transcripts and titles" value={filters.q} onChange={e => setFilter('q', e.target.value)} /></label><SiteSelect aria-label="Outcome" value={filters.outcome || ''} onChange={e=>{selection.clear();setFilter('outcome',e.target.value);}}><option value="">All outcomes</option><option value="won">Won</option><option value="lost">Lost</option><option value="follow-up">Follow-up</option><option value="unknown">Unknown</option></SiteSelect><span className={styles.filterDivider}/><FilterMenu icon={CalendarDays} label="Date">{dateFields}</FilterMenu><FilterMenu icon={UserRound} label={filters.rep ? recordingPeople.find(person=>person.id===filters.rep)?.name || 'User' : 'User'}>{repFields}</FilterMenu><FilterMenu icon={Filter} label="More filters">{teamFields}</FilterMenu><div className={styles.filterRight}><SiteSelect className={styles.select} aria-label="Sort recordings" value={sortBy} onChange={e => { setSortBy(e.target.value);setPage(1); }}><option value="newest">↓ Newest</option><option value="oldest">↑ Oldest</option><option value="score">Highest score</option></SiteSelect><FilterMenu icon={SlidersHorizontal} label="Edit columns">{Object.keys(columns).map(key=><label className={styles.check} key={key}><input type="checkbox" checked={columns[key]} onChange={e=>setColumns(current=>({...current,[key]:e.target.checked}))}/>{key[0].toUpperCase()+key.slice(1)}</label>)}</FilterMenu><RefreshButton label="Refresh sales" onClick={refresh} busy={loading} /></div></div> : tab === 'leaderboard' ? <div className={styles.leaderHeader}><h3>Leaderboard</h3><div className={styles.filters}><SiteSelect className={styles.select} aria-label="Rank leaderboard by" value={rankBy} onChange={e => setRankBy(e.target.value)}><option value="recordings">Recordings</option><option value="wins">Wins</option><option value="score">Average score</option><option value="durationSeconds">Conversation time</option></SiteSelect><FilterMenu icon={CalendarDays} label="Date">{dateFields}</FilterMenu><FilterMenu icon={UsersRound} label={filters.team || 'All Teams'}>{teamFields}</FilterMenu></div></div> : <div className={styles.filters}><div className={styles.labeledFilter}><span>Date</span><FilterMenu icon={CalendarDays} label={`${fromDay.slice(5)} – ${throughDay.slice(5)}`}>{dateFields}</FilterMenu></div>{tab === 'scorecards' && <label className={styles.field}>Scorecard<SiteSelect className={styles.select} aria-label="Scorecard"><option>Sales conversation</option></SiteSelect></label>}<div className={styles.labeledFilter}><span>Team</span><FilterMenu icon={UsersRound} label={filters.team || 'All teams'}>{teamFields}</FilterMenu></div><div className={styles.labeledFilter}><span>User</span><FilterMenu icon={UserRound} label={filters.rep ? recordingPeople.find(person=>person.id===filters.rep)?.name || 'User' : 'All users'}>{repFields}</FilterMenu></div></div>}
    {error && <div role="alert" className={styles.error}>{error}</div>}
    {loading ? <div className={styles.empty} role="status">Loading recordings…</div> : data && <>
      {tab === 'recordings' && <>{bulkError && <p role="alert">{bulkError}</p>}{selection.visible.length>0 && <button type="button" onClick={event=>selection.context(event,selection.visible[0])}><WorkCount value={selection.visible.length}/> selected · Actions</button>}
      <TableActions selection={selection} actions={[{label:'Open recording',disabled:selection.menu?.targets.length!==1,run:ids=>setSelectedId(ids[0])},...(canWrite?['won','lost','follow-up','unknown'].map(outcome=>({label:'Mark '+outcome,run:ids=>{setBulkError('');void setOutcome(ids,outcome);}})):[])]}/>{!records.length ? <Empty title="No recordings" text="No recordings match the selected dates and filters."/> : <div className={styles.libraryTable}><div className={styles.tableScroll}><table className={styles.table} data-recordings-table onPointerDown={ripplePress}><thead><tr><th>Title</th><th>Outcome</th>{columns.user&&<th>User</th>}{columns.duration&&<th>Duration</th>}{columns.team&&<th>Team</th>}{columns.date&&<th><button className={styles.sortButton} onClick={()=>setSortBy(value=>value==='newest'?'oldest':'newest')}>Date <ArrowDownUp size={13}/></button></th>}{columns.score&&<th>Score</th>}{columns.viewed&&<th>Viewed</th>}</tr></thead><tbody>{records.map(record=><tr key={record.id} {...selection.row(record.id)}><td><div className="flex items-center gap-1"><RecordingSelection record={record} selection={selection}/><button className={styles.recordingTitle} onClick={()=>setSelectedId(record.id)}><span title={record.title}>{record.title}</span>{record.conversation_type==='phone'?<Phone size={13}/>:<DoorOpen size={13}/>}</button></div></td><td className={styles.outcome}>{record.outcome || 'unknown'}</td>{columns.user&&<td>{record.rep_name}</td>}{columns.duration&&<td>{duration(record.duration_seconds)}</td>}{columns.team&&<td>{record.team||'—'}</td>}{columns.date&&<td className={styles.dateCell}>{new Date(record.recorded_at).toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})}</td>}{columns.score&&<td><Score value={record.analysis?.overallScore}/></td>}{columns.viewed&&<td>{record.viewed?<Eye size={15} aria-label="Viewed"/>:<EyeOff size={15} className={styles.unviewed} aria-label="Not viewed"/>}</td>}</tr>)}</tbody></table></div></div>}<div className={styles.pagination}><span>{totalRecords} recordings</span><button disabled={page<=1} onClick={()=>setPage(value=>value-1)}>Previous</button><span>{page} / {Math.max(1,Math.ceil(totalRecords/25))}</span><button disabled={page*25>=totalRecords} onClick={()=>setPage(value=>value+1)}>Next</button></div></>}
      {tab === 'leaderboard' && (!ranking.length ? <Empty title="No rankings yet" text="Rankings appear when your team adds recordings."/> : <table className={`${styles.table} ${styles.leaderTable}`}><thead><tr><th>Rank</th><th>Name</th><th>{rankLabel}</th></tr></thead><tbody>{ranking.map((rep,index)=><tr key={rep.id}><td>{['🥇','🥈','🥉'][index]||index+1}</td><td><button className={styles.titleButton} onClick={()=>{setFilter('rep',rep.id);setTab('recordings');}}>{rep.name}</button><p className={styles.muted}>{rep.teams.join(', ')||'No team'}</p></td><td>{rankBy==='score'?<Score value={rep.score}/>:rankBy==='durationSeconds'?duration(rep.durationSeconds):rep[rankBy]}</td></tr>)}</tbody></table>)}
      {tab === 'playlists' && <PlaylistsView canWrite={canWrite} onOpenRecording={setSelectedId}/>}
      {tab === 'scorecards' && <><div className={styles.orgScorecard}><h3>RebuildIt Inc. <Score value={analytics.averageScore}/></h3><div className={styles.categoryGrid}>{analytics.categories.map(category=><button key={category.id} className={styles.categoryCard} onClick={()=>setExpandedCategory(value=>value===category.id?'':category.id)} aria-expanded={expandedCategory===category.id}><span>{category.label}<Score value={category.score}/></span><small>Category Weight: {category.weight}%</small></button>)}</div>{expandedCategory&&<div className={styles.tableScroll}><table className={styles.table}><thead><tr><th>Metric</th><th>RebuildIt Inc.</th></tr></thead><tbody>{SALES_RUBRIC.find(category=>category.id===expandedCategory).criteria.map(name=>{const scores=records.flatMap(record=>(record.analysis?.criteria||[]).filter(item=>item.category===expandedCategory&&item.name===name).map(item=>item.score));return <tr key={name}><td>{name}</td><td><Score value={mean(scores)}/></td></tr>;})}</tbody></table></div>}</div><div className={styles.teamGrid}>{analytics.teams.map(team=><button key={team.name} className={styles.teamCard} onClick={()=>setSelectedTeam(team)} aria-haspopup="dialog"><span className={styles.teamName}>{team.name}<Score value={team.score}/></span><small>{team.scoredRecordings} Scored Recording{team.scoredRecordings === 1 ? '' : 's'}</small>{team.categories.map(category=><span className={styles.teamMetric} key={category.id}><span>{SALES_RUBRIC.find(item=>item.id===category.id)?.label}</span><Score value={category.score}/></span>)}</button>)}</div><p className={styles.scoreNote}>Unobservable criteria are excluded. Scores use verified transcript evidence and normalized available category weights.</p>{selectedTeam && <TeamScorecardModal team={selectedTeam} records={records} from={filters.from} to={filters.to} onClose={()=>setSelectedTeam(null)} onViewTeam={()=>{setFilter('team',selectedTeam.name === 'Unassigned' ? '' : selectedTeam.name);setSelectedTeam(null);}}/>}</>}
      {tab === 'analytics' && <AnalyticsView analytics={analytics} records={records} onOpenRecording={setSelectedId}/>}
      {tab === 'follow-ups' && <FollowUpsView records={records} canWrite={canWrite} onOpenRecording={setSelectedId} onChanged={refresh}/>}
      {tab === 'comments' && <CommentsView canWrite={canWrite} onOpenRecording={setSelectedId}/>}
    </>}
  </>;
  return <SalesFrame locked={creating} tab={tab} onTab={onTab} canWrite={canWrite && Boolean(data)} onCreate={()=>{setSelectedId(null);setCreating(true);}}><motion.div key={creating ? "create" : selectedId || tab} initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduceMotion ? 0 : -4 }} transition={{ duration: reduceMotion ? 0 : .16 }}>{content}</motion.div></SalesFrame>;
}

function CoachingReview({ analysis, onSeek, hasAudio }) {
  return <section className={styles.stack}><h3>AI coaching</h3>
    {!analysis.coachingPlan ? <p className={styles.muted}>Reanalyze this meeting to generate practice exercises and an objection review.</p> : null}
    {analysis.coverage ? <p className={styles.muted}>{analysis.coverage.evaluatedSkills} of {analysis.coverage.totalSkills} sales skills observed. Vocal delivery and talk/listen balance are not rated.</p> : null}
    {(analysis.coachingPlan || []).map((item, index) => <article className={styles.segment} key={index}>
      <h4>{index + 1}. {item.criterion}</h4><p>{item.issue}</p>
      <blockquote className={styles.quote}>{item.quote}{hasAudio && item.startSeconds !== null ? <button className={styles.link} onClick={() => onSeek(item.startSeconds)}>{duration(item.startSeconds)}</button> : null}</blockquote>
      <p><strong>Try instead:</strong> {item.betterApproach}</p>
      <p><strong>Practice:</strong> {item.practicePrompt}</p>
      <p><strong>Success looks like:</strong> {item.successCheck}</p>
    </article>)}
    {analysis.coachingPlan?.length === 0 ? <p className={styles.muted}>No supported weaknesses requiring practice were identified.</p> : null}
    <h3>Objection review</h3>
    {(analysis.objectionReview || []).map((item, index) => <article className={styles.segment} key={index}>
      <div className={styles.row}><Score value={item.score}/><span>{item.outcome}</span></div>
      <p className={styles.muted}>Customer objection</p><blockquote className={styles.quote}>{item.customerQuote}</blockquote>
      {item.responseQuote ? <><p className={styles.muted}>Salesperson response</p><blockquote className={styles.quote}>{item.responseQuote}{hasAudio && item.responseStartSeconds !== null ? <button className={styles.link} onClick={() => onSeek(item.responseStartSeconds)}>{duration(item.responseStartSeconds)}</button> : null}</blockquote></> : <p className={styles.muted}>No verified salesperson response; unscored.</p>}
      <p>{item.rationale}</p>{item.resolutionQuote ? <blockquote className={styles.quote}>{item.resolutionQuote}</blockquote> : null}{item.suggestion ? <p><strong>Suggested response:</strong> {item.suggestion}</p> : null}
    </article>)}
    {analysis.objectionReview?.length === 0 ? <p className={styles.muted}>No supported objection exchanges were identified.</p> : null}
  </section>;
}

function ScriptReview({ review, script, onSeek, hasAudio, onlyIssues = false }) {
  if (!review || !script) return onlyIssues ? null : <p className={styles.muted}>Analyze this meeting against a selected script to see adherence feedback.</p>;
  const steps = onlyIssues ? review.steps.filter(step => ['partial','deviation','missed'].includes(step.status)) : review.steps;
  return <section className={styles.stack}><h3>{onlyIssues ? 'Script deviations and pitch corrections' : `${script.title} · version ${script.version}`}</h3>{!onlyIssues ? <p className={styles.muted}>{review.evaluatedSteps} of {review.totalSteps} script requirements evaluated · adherence {review.adherenceScore ?? 'unscored'}. Unobserved requirements are excluded.</p> : null}{steps.map((step,index) => <div className={styles.segment} key={index}><div className={styles.row}><h4 className="font-semibold">{step.name}</h4><span className={styles.badge}>{step.status.replaceAll('_',' ')}</span><Score value={step.score}/></div><p className={styles.muted}>Script: “{step.scriptQuote}”</p><p>{step.rationale}</p>{step.quote ? <blockquote className={styles.quote}>“{step.quote}” {hasAudio && step.startSeconds !== null ? <button className={styles.link} onClick={() => onSeek(step.startSeconds)}>{duration(step.startSeconds)}</button> : null}</blockquote> : null}{step.suggestion ? <p className="mt-2">Suggested correction: {step.suggestion}</p> : null}</div>)}{onlyIssues && !steps.length ? <p className={styles.muted}>No evidenced script deviations identified.</p> : null}</section>;
}

function CreateRecording({ people, actorId, isAdmin, onCancel, onSaved }) {
  const [scripts, setScripts] = useState([]);
  const [scriptId, setScriptId] = useState('');
  useEffect(() => { api('/scripts').then(result => setScripts((result.scripts || []).filter(script => !script.archived))).catch(failure => setError(failure.message)); }, []);

  const [title, setTitle] = useState('');
  const [repId, setRepId] = useState(actorId || '');
  const [team, setTeam] = useState('');
  const [customerName, setCustomer] = useState('');
  const [conversationType, setType] = useState('in-person');
  const [recordedAt, setRecordedAt] = useState(new Date().toISOString());
  const [transcript, setTranscript] = useState('');
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState(null);
  const [fileUrl, setFileUrl] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const recorder = useRef(null);
  const stream = useRef(null);
  const started = useRef(0);
  const draftId = useRef(null);
  useEffect(() => { if (!file) { setFileUrl(''); return; } const url = URL.createObjectURL(file); setFileUrl(url); return () => URL.revokeObjectURL(url); }, [file]);
  useEffect(() => () => { if (recorder.current?.state !== 'inactive') recorder.current?.stop(); stream.current?.getTracks().forEach(track => track.stop()); }, []);
  useEffect(() => { if (!recording) return; const timer = setInterval(() => setSeconds((Date.now() - started.current) / 1000), 1000); return () => clearInterval(timer); }, [recording]);
  useEffect(() => { if (!recording && !file) return; const warn = event => { event.preventDefault(); event.returnValue = ''; }; window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, [recording, file]);
  const stop = () => { if (recorder.current?.state === 'recording') recorder.current.stop(); };
  async function start() {
    setError('');
    try {
      if (!consent) throw new Error('Confirm recording permission before starting.');
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('This browser does not support recording. Upload audio instead.');
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(type => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw new Error('No supported audio format. Upload an existing recording instead.');
      const media = new MediaRecorder(stream.current, { mimeType, audioBitsPerSecond: 32000 });
      recorder.current = media;
      const chunks = []; let size = 0;
      media.ondataavailable = event => { if (event.data.size) { chunks.push(event.data); size += event.data.size; if (size >= MAX_AUDIO_BYTES - 128000 && media.state === 'recording') media.stop(); } };
      media.onstop = () => { const blob = new Blob(chunks, { type: mimeType.split(';')[0] }); setFile(blob); setSeconds((Date.now() - started.current) / 1000); setRecording(false); stream.current?.getTracks().forEach(track => track.stop()); };
      media.onerror = () => { setError('Microphone recording was interrupted. Review the captured audio before saving.'); stop(); stream.current?.getTracks().forEach(track => track.stop()); };
      started.current = Date.now(); setRecordedAt(new Date().toISOString()); setSeconds(0); setFile(null); setRecording(true); media.start(1000);
    } catch (failure) { stream.current?.getTracks().forEach(track => track.stop()); setRecording(false); setError(failure.message); }
  }
  async function save(event) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      if (!file && !transcript.trim()) throw new Error('Record audio, upload a file, or add a transcript.');
      if (!draftId.current) { const { record } = await api('/recordings', { method: 'POST', body: JSON.stringify({ title, scriptId: scriptId || null, repId, team, customerName, conversationType, recordedAt, transcript, consentConfirmed: consent }) }); draftId.current = record.id; }
      else await api(`/recordings/${draftId.current}`, { method: 'PATCH', body: JSON.stringify({ title, scriptId: scriptId || null, team, customerName, ...(transcript.trim() ? { transcript } : {}) }) });
      if (file) await uploadAudio(draftId.current, file, seconds);
      onSaved(draftId.current);
    } catch (failure) { setError(failure.message); } finally { setSaving(false); }
  }
  return <><header className={styles.header}><div><h2>Add a sales recording</h2><p className={styles.muted}>Private sales recording. Audio up to 25 MB; longer visits can be split into parts.</p></div><button className={styles.secondary} disabled={recording || saving} onClick={onCancel}><ArrowLeft size={15} /> Back</button></header>
    {error && <div className={styles.error} role="alert">{error}{draftId.current && <button className={styles.link} onClick={() => onSaved(draftId.current)}> Open saved draft</button>}</div>}
    <form onSubmit={save} className={styles.panel}><div className={`${styles.body} ${styles.stack}`}>
      <div className={styles.formGrid}><label className={styles.field}>Recording title<input required maxLength={200} value={title} onChange={e => setTitle(e.target.value)} placeholder="Kitchen remodel consultation" /></label><label className={styles.field}>Customer<input maxLength={200} value={customerName} onChange={e => setCustomer(e.target.value)} placeholder="Customer name" /></label><label className={styles.field}>Sales rep<SiteSelect value={repId} disabled={!isAdmin} onChange={e => setRepId(e.target.value)}>{people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</SiteSelect></label><label className={styles.field}>Team<input value={team} maxLength={100} onChange={e => setTeam(e.target.value)} placeholder="Team name" /></label><label className={styles.field}>Meeting format<SiteSelect value={conversationType} onChange={e => setType(e.target.value)}><option value="in-person">In-person visit</option><option value="phone">Phone meeting</option><option value="video">Video meeting</option></SiteSelect></label><label className={styles.field}>Recorded date<DateInput type="date" required value={recordedAt.slice(0, 10)} onChange={e => { if (e.target.value) setRecordedAt(`${e.target.value}T12:00:00Z`); }} /></label></div>
      <label className={styles.field}>Meeting script<SiteSelect value={scriptId} onChange={event => setScriptId(event.target.value)}><option value="">Choose script before rating…</option>{scripts.map(script => <option key={script.id} value={script.id}>{script.title} · v{script.version}</option>)}</SiteSelect></label>
      <label className={styles.check}><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} required disabled={recording} /><span>I have permission from the participants to record or upload this conversation and analyze it for sales coaching.</span></label>
      <div className={styles.recorder}><div className={styles.row}>{recording ? <button type="button" className={styles.primary} onClick={stop}><Square size={15} /> Stop · {duration(seconds)}</button> : <button type="button" className={styles.secondary} onClick={start} disabled={!consent || saving}><Mic size={16} /> Record microphone</button>}<label className={styles.secondary}><Upload size={15} /> Upload audio<input type="file" accept={Object.keys(AUDIO_FORMATS).join(',')} disabled={recording || saving} onChange={e => { setFile(e.target.files?.[0] || null); setSeconds(0); }} className="sr-only" /></label></div><p className={recording ? styles.recording : styles.muted}>{recording ? 'Recording is active. Keep this page open.' : 'Microphone captures sound in the room. For remote meetings, upload the meeting recording.'}</p>{file && <><span className={styles.muted}>{file.name || 'Microphone recording'} · {(file.size / 1024 / 1024).toFixed(1)} MB</span><audio controls src={fileUrl} onLoadedMetadata={e => { if (Number.isFinite(e.currentTarget.duration)) setSeconds(e.currentTarget.duration); }} className={styles.audio} /><a className={styles.link} href={fileUrl} download={`sales-recording.${AUDIO_FORMATS[file.type.split(';')[0]] || 'webm'}`}>Download a local copy</a></>}</div>
      <label className={styles.field}>Transcript (optional when audio is attached)<textarea value={transcript} maxLength={150000} onChange={e => setTranscript(e.target.value)} placeholder="Paste a transcript, or leave blank to transcribe the saved audio using OpenAI." /></label>
      <div className={styles.row}><button className={styles.primary} disabled={!consent || recording || saving}>{saving ? 'Saving recording…' : 'Save recording'}</button><span className={styles.muted}>Analyze the saved recording to generate coaching and scores.</span></div>
    </div></form></>;
}

function RecordingDetail({ id, actorId, isAdmin, canWrite, onBack }) {
  const [record, setRecord] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('overview');
  const [query, setQuery] = useState('');
  const [editedTranscript, setEditedTranscript] = useState('');
  const [generatingTranscript,setGeneratingTranscript]=useState(false);
  const [playlists, setPlaylists] = useState([]);
  const [playlistId, setPlaylistId] = useState('');
  const [scripts, setScripts] = useState([]);
  useEffect(() => { api('/scripts').then(result => setScripts(result.scripts || [])).catch(failure => setError(failure.message)); }, []);
  const audio = useRef(null);
  const load = useCallback(async () => { const result = await api(`/recordings/${id}`); setRecord(result.record); setEditedTranscript(result.record.transcript || ''); }, [id]);
  useEffect(() => { load().catch(failure => setError(failure.message)); }, [load]);
  useEffect(() => { api('/playlists').then(result => setPlaylists(result.playlists || [])).catch(() => {}); }, []);
  const editable = canWrite && (isAdmin || String(record?.rep_id) === String(actorId));
  async function action(work) { setBusy(true); setError(''); try { await work(); await load(); } catch (failure) { setError(failure.message); await load().catch(() => {}); } finally { setBusy(false); } }
  const [handoffRun, setHandoffRun] = useState('');
  async function patch(values) {
    const result = await api(`/recordings/${id}`, { method: 'PATCH', body: JSON.stringify(values) });
    if (values.outcome === 'won') setHandoffRun(result.automationRuns?.[0]?.id || '');
    return result;
  }
  async function generateTranscript(){setGeneratingTranscript(true);try{await action(()=>api(`/recordings/${id}/transcribe`,{method:'POST'}));}finally{setGeneratingTranscript(false);}}
  const seek = seconds => { if (audio.current && seconds !== null) { audio.current.currentTime = seconds; audio.current.play().catch(() => {}); } };
  function Evidence({ items, label }) { return <div className={styles.insight}><h4>{label}</h4>{items?.length ? items.map((item, index) => <div key={index} className={styles.insight}><p>{item.text}</p><blockquote className={styles.quote}>“{item.quote}” {record.has_audio && item.startSeconds !== null && <button className={styles.link} onClick={() => seek(item.startSeconds)}>{duration(item.startSeconds)}</button>}</blockquote></div>) : <p className={styles.muted}>No supported observations.</p>}</div>; }
  return <><header className={styles.header}><button className={styles.secondary} onClick={onBack} disabled={busy}><ArrowLeft size={15} /> Recordings</button><RefreshButton label="Refresh" onClick={() => load().catch(failure => setError(failure.message))} disabled={busy} /></header>{error && <div role="alert" className={styles.error}>{error}</div>}{!record ? (error ? null : <p role="status">Loading recording…</p>) : <>
    <header className={styles.header}><div><RelationshipPopover type="sales_recording" id={String(record.id)}><h2>{record.title}</h2></RelationshipPopover><p className={styles.muted}>{record.rep_name} · {record.team || 'Sales'}</p>{record.source_provider && <p className={styles.muted}>Imported from {record.source_provider}{record.source_metadata?.sourceAccessUnavailable ? ' · Source access unavailable' : !record.has_audio ? ' · Source audio unavailable' : ''}</p>}<p className={styles.muted}>{record.customer_name} · {new Date(record.recorded_at).toLocaleString()} · {record.conversation_type} · {duration(record.duration_seconds)}</p></div><Score value={record.analysis?.overallScore} /></header>
    <div className={styles.panel}><div className={styles.body}>{record.source_metadata?.summary && <details><summary className={styles.link}>Source summary</summary><p style={{whiteSpace:'pre-wrap'}}>{typeof record.source_metadata.summary === 'string' ? record.source_metadata.summary : JSON.stringify(record.source_metadata.summary)}</p></details>}{editable ? <label className={styles.field}>Meeting script<SiteSelect value={record.script_id || ''} disabled={busy || record.status === 'processing'} onChange={event => action(() => patch({ scriptId: event.target.value || null }))}><option value="">Choose a script to enable rating</option>{scripts.filter(script => !script.archived || script.id === record.script_id).map(script => <option key={script.id} value={script.id}>{script.title} · v{script.version}{script.archived ? ' · archived' : ''}</option>)}</SiteSelect></label> : null}{record.analysis?.script ? <p className={styles.muted}>Rated against {record.analysis.script.title} · version {record.analysis.script.version} · script adherence {record.analysis.scriptReview?.adherenceScore ?? 'unscored'}</p> : record.analysis ? <p className={styles.muted}>Legacy rating: not evaluated against a meeting script. Select a script and analyze again.</p> : null}<div className={styles.row}><span className={styles.badge}>{record.status}</span>{handoffRun && <a className={styles.link} href={`/dashboard?tab=automations&automationRun=${handoffRun}`}>View handoff run</a>}{editable && <><SiteSelect className={styles.select} aria-label="Recording outcome" value={record.outcome} disabled={busy} onChange={e => action(() => patch({ outcome: e.target.value }))}><option value="unknown">Outcome unknown</option><option value="won">Won</option><option value="lost">Lost</option><option value="follow-up">Follow-up</option></SiteSelect>{(!record.analysis || (record.analysis.rubricVersion || 0) < SALES_ANALYSIS_VERSION) && <button className={styles.primary} disabled={busy || !record.script_id || (!record.has_audio && !record.transcript)} onClick={() => action(() => api(`/recordings/${id}/process`, { method: 'POST' }))}>{busy ? 'Working…' : record.status === 'failed' || record.status === 'processing' ? 'Retry analysis' : 'Analyze with AI'}</button>}{record.analysis?.rubricVersion >= SALES_ANALYSIS_VERSION && record.script_id ? <button className={styles.secondary} disabled={busy || record.status === 'processing'} onClick={() => action(async () => { await patch({ scriptId: record.script_id }); await api(`/recordings/${id}/process`, { method: 'POST' }); })}>Re-rate with current script</button> : null}<SiteSelect className={styles.select} aria-label="Choose playlist" value={playlistId} onChange={event=>setPlaylistId(event.target.value)}><option value="">Add to playlist…</option>{playlists.map(playlist=><option key={playlist.id} value={playlist.id}>{playlist.title}</option>)}</SiteSelect><button className={styles.secondary} disabled={!playlistId||busy} onClick={()=>action(()=>api(`/playlists/${playlistId}/recordings`,{method:'POST',body:JSON.stringify({recordingId:id})}))}>Add</button></>}</div>{record.error && <p className={styles.muted}>{record.error}</p>}{record.has_audio ? <audio ref={audio} className={styles.audio} controls preload="none" src={`${BASE}/recordings/${id}/playback`} onError={() => setError('Audio could not be loaded. Refresh playback or check recording storage configuration.')} /> : editable && <label className={styles.field}>Attach audio to this recording<input type="file" accept={Object.keys(AUDIO_FORMATS).join(',')} disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (file) action(() => uploadAudio(id, file, 0)); }} /></label>}{busy && <p className={styles.muted} role="status">Saving or analyzing this meeting. This can take a few minutes.</p>}</div></div>
    <div className={styles.twoColumns}><div><nav className={styles.tabs} aria-label="Recording detail views">{['overview', 'coaching', 'script', 'metrics', 'comments', 'crm', 'follow-up'].map(item => <button key={item} className={`${styles.tab} ${view === item ? styles.active : ''}`} aria-current={view === item ? 'page' : undefined} onClick={() => setView(item)}>{item === 'script' ? 'Script review' : item === 'crm' ? 'CRM Autofill' : item[0].toUpperCase()+item.slice(1)}</button>)}</nav><div className={styles.panel}><SalesTransition id={view} className={styles.body}>{view === 'comments' ? <CommentsView canWrite={editable} recordingId={id}/> : view === 'crm' ? <div className={styles.stack}><h3>Customer</h3><p className={styles.muted}>{record.customer_name || 'No customer linked.'}</p>{editable&&<label className={styles.field}>Customer name<input defaultValue={record.customer_name||''} onBlur={event=>{if(event.target.value!==record.customer_name)action(()=>patch({customerName:event.target.value}));}}/></label>}{record.handoff_customer_id ? <a className={styles.link} href={`/dashboard?tab=customers&customerId=${record.handoff_customer_id}`}>Open sold job</a> : editable && record.outcome === 'won' ? <button className={styles.secondary} disabled={busy} onClick={() => action(() => patch({outcome:'won'}))}>Check customer handoff</button> : <p className={styles.muted}>Mark the meeting Won to create a customer and scope of work.</p>}</div> : !record.analysis ? <Empty title="Ready for review" text="Analyze this conversation to generate evidence-backed coaching, scores and next steps." /> : view === 'coaching' ? <CoachingReview analysis={record.analysis} onSeek={seek} hasAudio={record.has_audio}/> : view === 'script' ? <ScriptReview review={record.analysis.scriptReview} script={record.analysis.script} onSeek={seek} hasAudio={record.has_audio}/> : view === 'overview' ? <><Evidence label="Summary" items={record.analysis.summary} /><Evidence label="Strengths" items={record.analysis.strengths} /><Evidence label="Growth areas" items={record.analysis.growthAreas} />{record.analysis.coachingPlan?.length ? <button className={styles.link} onClick={() => setView('coaching')}>Practice these skills with AI coaching</button> : null}<ScriptReview review={record.analysis.scriptReview} script={record.analysis.script} onSeek={seek} hasAudio={record.has_audio} onlyIssues/><Evidence label="Customer objections" items={record.analysis.objections} /></> : view === 'metrics' ? <><p className={styles.muted}>AI coaching · {record.analysis_model} · {record.analysis.scoredWeight}% of rubric weight observed. Review the evidence before interpreting scores.</p>{record.analysis.scriptReview ? <p className={styles.muted}>The Process score comes from script adherence. See Script review for the scored steps and corrections.</p> : null}{SALES_RUBRIC.map(category => <div key={category.id} className={styles.insight}><h4>{category.label} · {category.weight}% weight</h4>{record.analysis.criteria.filter(item => item.category === category.id).map(item => <details className={styles.segment} key={item.name}><summary className={styles.row} style={{ cursor: 'pointer' }}><Score value={item.score} />{item.name}</summary><p>{item.rationale}</p>{item.quote && <blockquote className={styles.quote}>{item.quote}</blockquote>}</details>)}</div>)}</> : <>{record.analysis.nextSteps.length ? record.analysis.nextSteps.map((item, index) => <div className={styles.insight} key={index}><label className={styles.check}><input type="checkbox" checked={record.completed_follow_ups.includes(index)} disabled={!editable || busy} onChange={e => action(() => patch({ completedFollowUps: e.target.checked ? [...record.completed_follow_ups, index] : record.completed_follow_ups.filter(value => value !== index) }))} /><span>{item.text}</span></label><blockquote className={styles.quote}>{item.quote}</blockquote></div>) : <p className={styles.muted}>No supported next steps were found.</p>}</>}</SalesTransition></div></div>
    <div className={styles.panel}><div className={styles.panelHeader}><h3>Transcript</h3><span className={styles.muted}>{record.segments?.length || 0} timed segments</span></div><div className={styles.body}><label className={styles.field}>Search transcript<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a phrase…" /></label>{!record.transcript?.trim() && record.has_audio && editable && <div className={styles.row}><button className={styles.secondary} disabled={busy || record.status==='processing' || Number(record.audio_bytes)>MAX_AUDIO_BYTES} onClick={generateTranscript}>{generatingTranscript?'Generating transcript…':'Generate transcript'}</button><span className={styles.muted}>{Number(record.audio_bytes)>MAX_AUDIO_BYTES?'Transcript generation supports audio up to 25 MB.':'Uses OpenAI to transcribe the saved audio.'}</span></div>}<div className={styles.transcript}>{record.segments?.length ? record.segments.filter(segment => !query || segment.text.toLowerCase().includes(query.toLowerCase())).map((segment, index) => <div className={styles.segment} key={segment.id || index}><button className={styles.link} onClick={() => seek(segment.startSeconds)} disabled={!record.has_audio}>{segment.speakerName || 'Speaker'} · {duration(segment.startSeconds)}</button><p>{segment.text}</p></div>) : <p className={styles.segment}>{query ? record.transcript.split('\n').filter(line => line.toLowerCase().includes(query.toLowerCase())).join('\n') || 'No matching text.' : record.transcript || 'No transcript is available. You can generate one from the saved audio or add it below.'}</p>}</div>{editable && <details className={styles.segment}><summary className={styles.link}>Add or correct transcript</summary><label className={styles.field}>Transcript<textarea value={editedTranscript} onChange={e => setEditedTranscript(e.target.value)} maxLength={150000} /></label><p className={styles.muted}>Saving corrections clears the old AI analysis and follow-up completion state.</p><button className={styles.secondary} disabled={busy || !editedTranscript.trim()} onClick={() => action(() => patch({ transcript: editedTranscript }))}>Save transcript</button></details>}</div></div></div>
    </>}</>;
}
