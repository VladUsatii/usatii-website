'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import BugReportMenuItem from '@/components/common/BugReportMenuItem';

// Keep menus out of the scrolling tab strip without changing its overflow.
export default function WorkFlowViewMenu({ open, onClose, children, menu, label, className = '' }) {
  const anchor = useRef(null), panel = useRef(null), close = useRef(onClose);
  const [position, setPosition] = useState(null);
  useLayoutEffect(() => { close.current = onClose; }, [onClose]);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(224, window.innerWidth - 16);
      const below = window.innerHeight - rect.bottom - 16;
      const above = rect.top - 16;
      const upward = below < 200 && above > below;
      setPosition({ width, left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), maxHeight: Math.max(80, upward ? above : below), ...(upward ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }) });
    };
    const outside = event => { if (!anchor.current?.contains(event.target) && !panel.current?.contains(event.target)) close.current?.(); };
    const escape = event => { if (event.key === 'Escape') { event.preventDefault(); close.current?.(); anchor.current?.querySelector('[aria-expanded]')?.focus(); } };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return <div ref={anchor} className={`work-flow-view-trigger ${className}`}>{children}{open && position && createPortal(<div ref={panel} aria-label={label} className="work-flow-view-menu" style={position}>{menu}<BugReportMenuItem onClose={onClose}/></div>, document.body)}</div>;
}
