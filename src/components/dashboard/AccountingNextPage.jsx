"use client";

import { useEffect, useRef } from "react";

export default function AccountingNextPage({ cursor, loading, onLoad }) {
  const target = useRef(null);
  const load = useRef(onLoad);
  const requested = useRef(null);
  useEffect(() => {
    load.current = onLoad;
  }, [onLoad]);
  useEffect(() => {
    if (loading) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) {
          requested.current = null;
          return;
        }
        if (requested.current === cursor) return;
        requested.current = cursor;
        load.current();
      },
      { rootMargin: "240px" },
    );
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [cursor, loading]);
  return (
    <div ref={target} className="min-h-px" role="status">
      {loading && "Loading records…"}
    </div>
  );
}
