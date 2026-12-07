"use client";
import { useId } from 'react';
import { Flag, Trophy } from 'lucide-react';
import { guideProgress } from '@/lib/guide-progress';
import { GuideAvatar } from './GuideAvatar';
import styles from './Docs.module.css';
export function GuideCompletion({ guide, data, leaders }) {
  const id = useId();
  if (!data) return null;
  const employees = new Map((data.employees || []).map(e => [String(e.id), e]));
  const finishers = (data.records || []).filter(r => r.guide_id === guide.id && guideProgress(r, guide).complete && employees.has(String(r.user_id)))
    .sort((a, b) => String(a.completed_at || a.updated_at).localeCompare(String(b.completed_at || b.updated_at)) || String(a.user_id).localeCompare(String(b.user_id)));
  const self = (data.records || []).find(r => r.guide_id === guide.id && String(r.user_id) === data.userId);
  const progress = guideProgress(self, guide), rank = leaders.find(e => e.id === data.userId)?.rank;
  const count = finishers.length;
  return <span className={styles.completion}>
    <button className={styles.completionTrigger} aria-label={`${count} ${count === 1 ? 'employee has' : 'employees have'} completed ${guide.title}`} aria-describedby={id}>
      <span className={styles.avatarStack}>{finishers.slice(0, 3).map(r => <GuideAvatar key={r.user_id} employee={employees.get(String(r.user_id))}/>)}
        {count > 3 && <span className={styles.avatarMore}>+{count - 3}</span>}
        {!count && <span className={styles.firstFinisher}><Flag size={14} aria-hidden="true"/>Be first</span>}
      </span>
    </button>
    <span className={styles.completionPopover} role="tooltip" id={id}>
      <strong>{count ? `${count} ${count === 1 ? 'person has' : 'people have'} completed this guide` : 'Be the first to complete this guide'}</strong>
      {count > 0 && <span>{finishers.slice(0, 5).map(r => employees.get(String(r.user_id)).name).join(', ')}{count > 5 ? ` and ${count - 5} more` : ''}</span>}
      <span>{progress.complete ? 'You completed this guide.' : `Your progress: ${progress.percent}% · ${progress.count} of ${progress.total} steps`}</span>
      <span className={styles.rankLine}><Trophy size={14} aria-hidden="true"/>{rank ? `Your learning rank: #${rank} of ${leaders.length}` : 'Complete a step to join the leaderboard'}</span>
    </span>
  </span>;
}
