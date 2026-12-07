"use client";
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Medal, RefreshCw, Search, Trophy } from 'lucide-react';
import WorkSelect from '@/components/dashboard/WorkSelect';
import { guideProgress, rankGuideEmployees } from '@/lib/guide-progress';
import { useGuideProgress } from '@/lib/use-guide-progress';
import { GuideAvatar } from './GuideAvatar';
import styles from './Docs.module.css';
export function GuideTracker(props) {
  return props.progress ? <Tracker {...props}/> : <StandaloneTracker {...props}/>;
}
function StandaloneTracker(props) { const progress = useGuideProgress(); return <Tracker {...props} progress={progress}/>; }
function Tracker({ guides, mode = 'progress', onStart, progress: { data, error, loading, load } }) {
  const [department, setDepartment] = useState(''), [query, setQuery] = useState(''), [status, setStatus] = useState('all'), [expanded, setExpanded] = useState(null);
  const departments = [...new Set(guides.map(g => g.department))];
  const catalog = useMemo(() => guides.filter(g => !department || g.department === department), [guides, department]);
  const leaders = useMemo(() => rankGuideEmployees(data?.employees || [], data?.records || [], catalog), [data, catalog]);
  const self = leaders.find(e => e.id === data?.userId);
  const rows = leaders.filter(e => `${e.name} ${e.department || ''}`.toLowerCase().includes(query.toLowerCase()) &&
    (status === 'all' || (status === 'completed' ? e.completed > 0 : status === 'in_progress' ? e.started > 0 : e.steps === 0)));
  return <section className={styles.tracker} aria-label="Employee guide progress">
    <div className={styles.trackerHeading}><div><h2>{mode === 'leaderboard' ? 'Leaderboard' : 'Employee progress'}</h2></div>
      <button type="button" className={styles.iconButton} disabled={loading} onClick={load} aria-label="Refresh progress" title="Refresh progress"><RefreshCw size={18} aria-hidden="true" className={loading ? styles.spinning : undefined}/></button>
    </div>
    {self && <p className={styles.learningStanding}><Trophy size={18} aria-hidden="true"/><strong>{self.rank ? `You’re #${self.rank} of ${leaders.length}` : 'Your first step starts here'}</strong><span>{self.xp} XP · {self.completed} of {catalog.length} guides complete · {self.level}</span></p>}
    <div className={styles.filters}>
      <label className={styles.search}><Search size={16} aria-hidden="true"/><input type="search" aria-label="Find an employee" placeholder="Find an employee" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <WorkSelect label="Department" value={department} onChange={setDepartment} options={[{ value: '', label: 'All departments' }, ...departments.map(name => ({ value: name, label: name }))]}/>
      {mode === 'progress' && <WorkSelect label="Learning status" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All progress' }, { value: 'in_progress', label: 'Learning now' }, { value: 'completed', label: 'Completed guides' }, { value: 'not_started', label: 'Not started' }]}/>}
    </div>
    {error && <p role="alert">{error} <button className={styles.textButton} onClick={load}>Retry</button></p>}
    {!data && !error && <p role="status">Loading employees…</p>}
    {data && <div className={styles.tableWrap}><table><thead><tr><th scope="col">{mode === 'leaderboard' ? 'Rank' : 'Guides'}</th><th scope="col">Employee</th><th scope="col">Completed</th><th scope="col">{mode === 'leaderboard' ? 'XP' : 'Checklist progress'}</th><th scope="col">{mode === 'leaderboard' ? 'Level' : 'Learning status'}</th></tr></thead><tbody>
      {rows.map(employee => <EmployeeRow key={employee.id} employee={employee} current={employee.id === data.userId} mode={mode} expanded={expanded === employee.id} onExpand={() => setExpanded(expanded === employee.id ? null : employee.id)} guides={catalog} records={data.records || []} onStart={onStart}/>)}
    </tbody></table>{!rows.length && <p>{leaders.length ? 'No employees match these filters.' : 'No active employees are available yet.'}</p>}</div>}
  </section>;
}
function EmployeeRow({ employee, current, mode, expanded, onExpand, guides, records, onStart }) {
  const own = new Map(records.filter(r => String(r.user_id) === employee.id).map(r => [r.guide_id, r]));
  return <>
    <tr className={current ? styles.currentEmployee : undefined}>
      <td>{mode === 'leaderboard' ? <span className={styles.rank}>{employee.rank && employee.rank <= 3 ? <Medal size={19} aria-hidden="true"/> : null}{employee.rank ? `#${employee.rank}` : '—'}</span> : <button className={styles.expandEmployee} aria-expanded={expanded} aria-label={`${expanded ? 'Hide' : 'Show'} guides for ${employee.name}`} onClick={onExpand}>{expanded ? <ChevronDown size={18}/> : <ChevronRight size={18}/>}</button>}</td>
      <td><span className={styles.employeeIdentity}><GuideAvatar employee={employee}/><span><strong>{employee.name}{current ? ' (you)' : ''}</strong><small>{employee.department || 'Employee'}</small></span></span></td>
      <td><strong>{employee.completed}</strong> / {employee.totalGuides}<small className={styles.secondary}>{employee.started} in progress</small></td>
      <td>{mode === 'leaderboard' ? <strong>{employee.xp.toLocaleString()} XP</strong> : <span className={styles.employeeProgress}><span>{employee.percent}%</span><span className={styles.progressTrack}><span style={{ width: `${employee.percent}%` }}/></span><small>{employee.steps} steps completed</small></span>}</td>
      <td><span className={styles.level}>{mode === 'leaderboard' ? employee.level : employee.steps ? employee.completed === employee.totalGuides ? 'All guides complete' : 'Learning now' : 'Ready to begin'}</span>{mode === 'progress' && <small className={styles.secondary}>{employee.xp} XP</small>}</td>
    </tr>
    {expanded && mode === 'progress' && <tr><td colSpan={5} className={styles.employeeDetails}><ul className={styles.employeeGuides}>{guides.map(g => {
      const p = guideProgress(own.get(g.id), g);
      return <li key={g.id}><span><strong>{g.title}</strong><small>{p.complete ? 'Completed' : p.count ? `${p.count} of ${p.total} steps complete` : 'Not started'}</small></span><span className={styles.detailPercent}>{p.percent}%</span>{current && <button className={styles.textButton} onClick={() => onStart?.(g)}>{p.complete ? 'Revisit' : p.count ? 'Continue' : 'Start guide'}</button>}</li>;
    })}</ul></td></tr>}
  </>;
}
