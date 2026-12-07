"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
export function useGuideProgress() {
  const [data, setData] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const request = useRef(0);
  const load = useCallback(async () => {
    const id = ++request.current; setLoading(true);
    try {
      const response = await fetch('/api/dashboard/guides', { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Unable to load guide progress.');
      if (id === request.current) { setData(result); setError(''); }
    } catch (e) { if (id === request.current) setError(e.message || 'Unable to load guide progress.'); }
    finally { if (id === request.current) setLoading(false); }
  }, []);
  useEffect(() => {
    load();
    window.addEventListener('guide-progress-updated', load);
    const counter = request;
    return () => { counter.current++; window.removeEventListener('guide-progress-updated', load); };
  }, [load]);
  return { data, error, loading, load };
}
