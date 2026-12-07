"use client";
import { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Search } from 'lucide-react';
import { ChangelogTab } from '@/components/dashboard/ChangelogTab';
import { availableGuides } from '@/lib/operational-guides';
import { guideProgress, rankGuideEmployees } from '@/lib/guide-progress';
import { useGuideProgress } from '@/lib/use-guide-progress';
import { GuideTracker } from './GuideTracker';
import { GuideCompletion } from './GuideCompletion';
import styles from './Docs.module.css';
export function DocsTab({ tabOptions, capabilities = {}, onStart, initialView = 'guides', onViewChange }) {
  const [view, setLocalView] = useState(initialView);
  const setView = value => { setLocalView(value); onViewChange?.(value); };
  const [department, setDepartment] = useState(''), [query, setQuery] = useState('');
  const progress = useGuideProgress();
  const guides = useMemo(() => availableGuides(tabOptions, capabilities), [tabOptions, capabilities]);
  const departments = [...new Set(guides.map(g => g.department))];
  const filtered = guides.filter(g => (!department || g.department === department) && `${g.title} ${g.summary} ${g.role} ${g.department}`.toLowerCase().includes(query.trim().toLowerCase()));
  const leaders = useMemo(() => rankGuideEmployees(progress.data?.employees || [], progress.data?.records || [], guides), [progress.data, guides]);
  const own = new Map((progress.data?.records || []).filter(r => String(r.user_id) === progress.data.userId).map(r => [r.guide_id, r]));
  return <div className={styles.docs}>
    <nav className={styles.tabs} aria-label="Documentation">
      {['guides', 'progress', 'leaderboard', 'changelog'].map(value => <button key={value} aria-current={view === value ? 'page' : undefined} onClick={() => setView(value)}>{value[0].toUpperCase() + value.slice(1)}</button>)}
    </nav>
    {view === 'changelog' ? <div className={styles.changelog}><ChangelogTab/></div> : view !== 'guides' ? <div className={styles.fullView}>
      <GuideTracker guides={guides} mode={view} onStart={onStart} progress={progress}/>
    </div> : <div className={styles.layout}>
      <nav className={styles.departments} aria-label="Guide departments">
        <button aria-current={!department ? 'page' : undefined} onClick={() => setDepartment('')}>All departments <span>{guides.length}</span></button>
        {departments.map(name => <button key={name} aria-current={department === name ? 'page' : undefined} onClick={() => setDepartment(name)}>{name}<span>{guides.filter(g => g.department === name).length}</span></button>)}
      </nav>
      <section className={styles.results} aria-label="Operational guides">
        <div className={styles.catalogHeading}><div><h2>Learn by doing</h2></div>
          {leaders.find(e => e.id === progress.data?.userId) && <span className={styles.personalScore}>{leaders.find(e => e.id === progress.data.userId).xp} XP</span>}
        </div>
        <label className={styles.search}><Search size={18} aria-hidden="true"/><input type="search" aria-label="Search operational guides" placeholder="What do you want to learn?" value={query} onChange={e => setQuery(e.target.value)}/></label>
        {progress.error && <p role="alert">{progress.error} <button className={styles.textButton} onClick={progress.load}>Retry</button></p>}
        {departments.filter(name => filtered.some(g => g.department === name)).map(name => <section key={name} className={styles.group}>
          <h2>{name}</h2><ul>{filtered.filter(g => g.department === name).map(guide => {
            const ownProgress = guideProgress(own.get(guide.id), guide);
            return <li key={guide.id} className={styles.guideRow}>
              <button className={styles.guideStart} onClick={() => onStart(guide)}><span><h3>{guide.title}{ownProgress.complete && <CheckCircle2 size={16} className={styles.completedIcon} aria-label="Completed"/>}</h3>
                <small>{guide.role} · {guide.steps.length} steps{capabilities.pages && !capabilities.pages[guide.tab]?.write ? ' · Read-only access' : ''}</small>
                {ownProgress.count > 0 && <span className={styles.inlineProgress}><span className={styles.progressTrack}><span style={{ width: `${ownProgress.percent}%` }}/></span><span>{ownProgress.percent}%</span></span>}
              </span></button>
              <GuideCompletion guide={guide} data={progress.data} leaders={leaders}/>
              <button className={styles.guideArrow} onClick={() => onStart(guide)} aria-label={`${ownProgress.complete ? 'Revisit' : ownProgress.count ? 'Continue' : 'Start'} ${guide.title}`}><ArrowRight size={20} aria-hidden="true"/></button>
            </li>;
          })}</ul>
        </section>)}
        {!filtered.length && <p role="status" className={styles.empty}>No matching guides.</p>}
      </section>
    </div>}
  </div>;
}
