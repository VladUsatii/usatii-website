'use client';

import { useCallback, useLayoutEffect, useRef } from 'react';

// Next 15 bundles React without useEffectEvent. SIP listeners keep a stable
// callback while reading the handler from the latest committed render.
export function useEffectEvent(handler) {
  const current = useRef(handler);
  useLayoutEffect(() => { current.current = handler; }, [handler]);
  return useCallback((...args) => current.current(...args), []);
}
