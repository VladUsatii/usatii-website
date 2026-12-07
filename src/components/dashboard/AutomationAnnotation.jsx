'use client';
import { useRef, useState } from 'react';
import { annotationKinds, annotationWidth } from '@/lib/automations/annotations';
import styles from './AutomationsTab.module.css';

export function AutomationAnnotation({ item, editable, zoom, onMove, onEdit }) {
  const drag = useRef(null);
  const [preview, setPreview] = useState(null);
  const kind = annotationKinds[item.kind];
  if (!kind) return null;
  const point = preview || item;
  return <div className={styles.annotation} data-kind={item.kind} data-color={item.color}
    style={{ left: point.x, top: point.y, width: annotationWidth, height: kind.height }}
    role={editable ? 'button' : 'note'} tabIndex={editable ? 0 : undefined}
    aria-label={kind.name + ' · ' + item.text}
    onContextMenu={event => {
      if (!editable) return;
      event.preventDefault();
      event.stopPropagation();
      onEdit(item);
    }}
    onKeyDown={event => {
      if (!editable) return;
      event.stopPropagation();
      if (['Enter',' '].includes(event.key)) { event.preventDefault(); onEdit(item); }
      const delta = {ArrowLeft:[-12,0], ArrowRight:[12,0], ArrowUp:[0,-12], ArrowDown:[0,12]}[event.key];
      if (delta) { event.preventDefault(); onMove({...item, x:item.x+delta[0], y:item.y+delta[1]}); }
    }}
    onPointerDown={event => {
      if (!editable || event.button !== 0) return;
      event.stopPropagation();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      drag.current = {x:event.clientX, y:event.clientY};
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (!start) return;
      const dx = event.clientX-start.x, dy = event.clientY-start.y;
      if (!start.point && Math.abs(dx)+Math.abs(dy)<4) return;
      start.point = {x:item.x+dx/zoom, y:item.y+dy/zoom};
      setPreview(start.point);
    }}
    onPointerCancel={() => {drag.current=null; setPreview(null);}}
    onPointerUp={() => {
      const start = drag.current;
      drag.current=null; setPreview(null);
      if (start?.point) onMove({...item,...start.point});
      else if (start) onEdit(item);
    }}>{item.text}</div>;
}

export function AnnotationEditor({ item, existing, onSave, onDelete, onClose }) {
  const [draft,setDraft] = useState(item);
  return <form className={styles.annotationEditor} aria-label="Board annotation" onSubmit={event => {
    event.preventDefault();
    if (draft.text.trim()) onSave({...draft,text:draft.text.trim()});
  }} onKeyDown={event=>{if(event.key==='Escape') onClose();}}>
    <label>Annotation style<select value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value})}>
      {Object.entries(annotationKinds).map(([key,kind])=><option key={key} value={key}>{kind.name}</option>)}
    </select></label>
    <label>Text<textarea autoFocus required maxLength={300} rows={3} value={draft.text} onChange={e=>setDraft({...draft,text:e.target.value})}/></label>
    <label>Color<select value={draft.color} onChange={e=>setDraft({...draft,color:e.target.value})}>
      <option value="sand">Sand</option><option value="blue">Blue</option><option value="sage">Sage</option><option value="gray">Gray</option>
    </select></label>
    <div><button type="submit" disabled={!draft.text.trim()}>Apply</button><button type="button" onClick={onClose}>Cancel</button>{existing && <button type="button" onClick={onDelete}>Delete annotation</button>}</div>
  </form>;
}
