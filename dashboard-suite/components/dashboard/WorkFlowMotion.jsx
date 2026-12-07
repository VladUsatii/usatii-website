"use client";

import { useEffect } from "react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion";

export const rowSpring = { type: "spring", stiffness: 480, damping: 37 };

export function WorkFlowGridTable({ density = "comfortable", className = "", ...props }) {
  return <table className={`work-flow-grid density-${density} ${className}`} {...props}/>;
}

export function WorkFlowItemRow({ itemId, className = "", ...props }) {
  const reduced = useReducedMotion();
  return <motion.tr layout={reduced ? false : "position"} transition={rowSpring}
    data-grid-row={itemId} className={`work-flow-item-enter group/row transition-opacity duration-150 ${className}`} {...props}/>;
}

export function WorkCount({ value }) {
  const reduced = useReducedMotion();
  const current = useMotionValue(value);
  const display = useTransform(current, Math.round);
  useEffect(() => {
    if (reduced) {
      current.set(value);
      return;
    }
    if (current.get() === value) return;
    const animation = animate(current, value, { duration: 0.28, ease: "easeOut" });
    return () => animation.stop();
  }, [current, value, reduced]);
  return <motion.span className="tabular-nums">{reduced ? value : display}</motion.span>;
}

export function SaveGlyph({ saved }) {
  const reduced = useReducedMotion();
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    <motion.path className={saved ? "" : "wf-saving-arc"} initial={false}
      animate={{ d: saved ? "M4 12 Q6 14 9 17 Q14 12 20 6" : "M3 12 Q3 3 12 3 Q21 3 21 12", pathLength: saved && !reduced ? [0, 1] : 1 }}
      transition={{ duration: reduced ? 0 : 0.26 }} />
  </svg>;
}

function motionAvailable() {
  return typeof Element.prototype.animate === "function" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function ripplePress(event) {
  const button = event.target.closest?.("button:enabled");
  if (!button || event.button !== 0 || !motionAvailable()) return;
  const wave = document.createElement("span");
  wave.className = "wf-pointer-wave";
  wave.style.left = event.clientX + "px";
  wave.style.top = event.clientY + "px";
  document.body.append(wave);
  const animation = wave.animate([{ transform: "scale(.15)", opacity: .65 }, { transform: "scale(1)", opacity: 0 }], 320);
  animation.finished.finally(() => wave.remove()).catch(() => {});
}

export function isCompleted(column, value) {
  if (column?.type === "boolean") return value === true;
  return column?.type === "status" && column.settings?.options?.some(option => String(option.id) === String(value) && option.completion);
}

export function celebrateCells(boardId, column, items) {
  if (!items.length || !motionAvailable()) return;
  requestAnimationFrame(() => {
    const board = document.querySelector(`[data-motion-board="${CSS.escape(boardId)}"]`);
    if (!board) return;
    let index = 0;
    const indicators = new Set();
    for (const item of items) {
      const row = board.querySelector(`[data-grid-row="${CSS.escape(item.id)}"]`);
      const cell = row?.querySelector(`[data-column-id="${CSS.escape(column.id)}"]`);
      if (!cell) continue;
      const delay = Math.min(index++ * 45, 450);
      const target = cell.querySelector("button, input") || cell;
      target.animate([{ scale: "1" }, { scale: "1.08" }, { scale: "1" }], { duration: 310, delay });
      pulse(cell, delay);
      if (item.parentItemId) indicators.add(board.querySelector(`[data-grid-row="${CSS.escape(item.parentItemId)}"] .work-flow-subitem-count`));
      indicators.add(row.closest("table")?.querySelector(`[data-summary-column="${CSS.escape(column.id)}"]`));
    }
    let delay = 140;
    for (const indicator of indicators) {
      if (indicator) pulse(indicator, delay);
      delay += 65;
    }
  });
}

export function pulse(node, delay = 0) {
  if (!node || !motionAvailable()) return;
  node.animate([{ boxShadow: "inset 0 0 0 0 transparent" }, { boxShadow: "inset 0 0 12px 3px #22c55e88" }, { boxShadow: "inset 0 0 0 0 transparent" }], { duration: 520, delay });
}
