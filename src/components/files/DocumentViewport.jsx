"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";

const clamp = (value) => Math.min(3, Math.max(0.5, value));

export default function DocumentViewport({ children, scrollRef, onScroll, pages = false }) {
  const viewport = useRef(null);
  const attachViewport = useCallback((node) => {
    viewport.current = node;
    if (scrollRef) scrollRef.current = node;
  }, [scrollRef]);
  const content = useRef(null);
  const zoomRef = useRef(0.5);
  const [zoom, setZoom] = useState(0.5);
  const initialZoomApplied = useRef(false);
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState({ current: 1, total: 0 });
  const frame = useRef(null);
  const suppressClickUntil = useRef(0);

  const changeZoom = useCallback((value, point) => {
    const host = viewport.current;
    if (!host) return;
    initialZoomApplied.current = true;
    const next = clamp(value);
    const ratio = next / zoomRef.current;
    const rect = host.getBoundingClientRect();
    const x = point ? point.x - rect.left : host.clientWidth / 2;
    const y = point ? point.y - rect.top : host.clientHeight / 2;
    const left = (host.scrollLeft + x) * ratio - x;
    const top = (host.scrollTop + y) * ratio - y;
    zoomRef.current = next;
    setZoom(next);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { host.scrollLeft = left; host.scrollTop = top; });
  }, [viewport]);

  useEffect(() => {
    const host = viewport.current;
    const resize = () => setWidth(host.clientWidth);
    resize();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(host);
    let pinch = null;
    const distance = (touches) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    const wheel = (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      changeZoom(zoomRef.current * Math.exp(-event.deltaY * 0.01), { x: event.clientX, y: event.clientY });
    };
    const start = (event) => {
      if (event.touches.length !== 2) return;
      event.preventDefault();
      suppressClickUntil.current = Date.now() + 800;
      pinch = { distance: distance(event.touches), zoom: zoomRef.current };
    };
    const move = (event) => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const [a, b] = event.touches;
      changeZoom(pinch.zoom * distance(event.touches) / Math.max(1, pinch.distance), { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
    };
    const end = () => { if (pinch) suppressClickUntil.current = Date.now() + 800; pinch = null; };
    host.addEventListener("wheel", wheel, { passive: false });
    host.addEventListener("touchstart", start, { passive: false });
    host.addEventListener("touchmove", move, { passive: false });
    host.addEventListener("touchend", end);
    host.addEventListener("touchcancel", end);
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame.current);
      host.removeEventListener("wheel", wheel);
      host.removeEventListener("touchstart", start);
      host.removeEventListener("touchmove", move);
      host.removeEventListener("touchend", end);
      host.removeEventListener("touchcancel", end);
    };
  }, [viewport, changeZoom]);

  useEffect(() => {
    if (!pages) return;
    const host = viewport.current;
    const update = () => {
      const items = [...content.current.querySelectorAll('[data-pdf-page]')];
      // Apply the opening zoom once, using the rendered (rotation-aware) page.
      // Subsequent edits and page navigation must preserve the user's zoom.
      if (!initialZoomApplied.current && items.length) {
        const first = items[0].getBoundingClientRect();
        if (first.width > 0 && first.height > 0) {
          initialZoomApplied.current = true;
          const initialZoom = first.width > first.height ? 1 : 0.5;
          zoomRef.current = initialZoom;
          setZoom(initialZoom);
        }
      }
      const bounds = host.getBoundingClientRect();
      let current = 1, best = -1;
      items.forEach((item, index) => {
        const rect = item.getBoundingClientRect();
        const visible = Math.max(0, Math.min(rect.bottom, bounds.bottom) - Math.max(rect.top, bounds.top));
        if (visible > best) { best = visible; current = index + 1; }
      });
      setPage((previous) => previous.current === current && previous.total === items.length ? previous : { current, total: items.length });
    };
    const observer = new MutationObserver(update);
    observer.observe(content.current, { childList: true, subtree: true });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resize?.observe(host);
    host.addEventListener("scroll", update, { passive: true });
    update();
    return () => { observer.disconnect(); resize?.disconnect(); host.removeEventListener("scroll", update); };
  }, [pages, viewport, zoom]);

  return <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    <div ref={attachViewport} onClickCapture={(event) => { if (Date.now() < suppressClickUntil.current) { event.preventDefault(); event.stopPropagation(); } }} onScroll={onScroll} className="min-h-0 flex-1 overflow-auto overscroll-contain bg-slate-200" aria-label="Document viewport">
      <div ref={content} className="mx-auto" style={{ width: width || "100%", zoom }}>{children}</div>
    </div>
    <div className="relative flex shrink-0 items-center justify-center gap-2 border-t border-slate-200 bg-white px-3 py-1.5" role="group" aria-label="Document zoom">
      <button type="button" aria-label="Zoom out" disabled={zoom <= 0.5} onClick={() => changeZoom(zoomRef.current - 0.1)} className="rounded p-2 hover:bg-slate-100 disabled:opacity-30"><Minus className="size-4" /></button>
      <button type="button" aria-label="Reset zoom to fit width" onClick={() => changeZoom(1)} className="min-w-14 rounded px-1 py-2 text-xs tabular-nums text-slate-600 hover:bg-slate-100">{Math.round(zoom * 100)}%</button>
      <button type="button" aria-label="Zoom in" disabled={zoom >= 3} onClick={() => changeZoom(zoomRef.current + 0.1)} className="rounded p-2 hover:bg-slate-100 disabled:opacity-30"><Plus className="size-4" /></button>
      {pages && page.total > 0 && <span className="absolute right-4 text-[11px] tabular-nums text-slate-500" aria-label={`Page ${page.current} of ${page.total}`}>{page.current} / {page.total}</span>}
    </div>
  </div>;
}
