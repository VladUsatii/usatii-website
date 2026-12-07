import { useRef, useState } from "react";
import { StandardFontEmbedder, StandardFonts } from "pdf-lib";
import { fitLibraryPdfText, LIBRARY_TEXT_LINE_HEIGHT } from "@/lib/library-pdf-text";

const font = StandardFontEmbedder.for(StandardFonts.Helvetica);

function previewSize(item, width, height) {
  if (!item.value) return item.fontSize;
  try {
    return Math.max(5, fitLibraryPdfText(item.value.split(/\r?\n/), item.fontSize, item.width * width,
      item.height * height, (line, size) => font.widthOfTextAtSize(line, size)));
  } catch {
    return item.fontSize;
  }
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const cornerHandles = {
  "top-left": "left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize",
  "top-right": "right-0 top-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize",
  "bottom-left": "bottom-0 left-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize",
  "bottom-right": "bottom-0 right-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize",
};
const edgeHandles = {
  left: "left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize",
  right: "right-0 top-1/2 translate-x-1/2 -translate-y-1/2 cursor-ew-resize",
  top: "left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize",
  bottom: "bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 cursor-ns-resize",
};

export default function LibraryPdfTextBox({ item, update, remove, pageWidth, pageHeight, disabled, selected, select, duplicate }) {
  const rectangle = item.type === "rectangle";
  const checkmark = item.type === "checkmark";
  const box = useRef(null);
  const drag = useRef(null);
  const [editing, setEditing] = useState(false);


  function start(event, edge) {
    if (disabled || event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const rect = box.current.parentElement.getBoundingClientRect();
    select();
    drag.current = { edge, rect, x: event.clientX, y: event.clientY, item, duplicate: edge === "move" && event.altKey };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event) {
    if (!drag.current) return;
    const { edge, rect, x, y, item: original } = drag.current;
    if (edge === "move") {
      let viewport = box.current.parentElement;
      while (viewport && !/(auto|scroll)/.test(getComputedStyle(viewport).overflowY)) viewport = viewport.parentElement;
      if (viewport) {
        const bounds = viewport.getBoundingClientRect();
        if (event.clientY > bounds.bottom - 42) viewport.scrollTop += 28;
        else if (event.clientY < bounds.top + 42) viewport.scrollTop -= 28;
      }
    }
    const dx = (event.clientX - x) / rect.width;
    const dy = (event.clientY - y) / rect.height;
    const right = original.x + original.width;
    const bottom = original.y + original.height;
    const next = { x: original.x, y: original.y, width: original.width, height: original.height };
    if (edge === "move") {
      next.x = clamp(original.x + dx, 0, 1 - original.width);
      next.y = clamp(original.y + dy, 0, 1 - original.height);
    } else if (!rectangle && edge in cornerHandles) {
      const left = edge.endsWith("left");
      const top = edge.startsWith("top");
      const width = original.width * rect.width;
      const height = original.height * rect.height;
      const outwardX = (left ? -1 : 1) * (event.clientX - x);
      const outwardY = (top ? -1 : 1) * (event.clientY - y);
      const scale = clamp(1 + (outwardX * width + outwardY * height) / (width ** 2 + height ** 2),
        Math.max(0.02 / original.width, 0.015 / original.height),
        Math.min((left ? right : 1 - original.x) / original.width,
          (top ? bottom : 1 - original.y) / original.height));
      next.width = original.width * scale;
      next.height = original.height * scale;
      if (left) next.x = right - next.width;
      if (top) next.y = bottom - next.height;
      next.fontSize = clamp(previewSize(original, pageWidth, pageHeight) * scale, 7, 144);
    } else {
      const minWidth = rectangle ? 0.003 : 0.02;
      const minHeight = rectangle ? 0.003 : 0.015;
      if (edge.endsWith("left")) { next.x = clamp(original.x + dx, 0, right - minWidth); next.width = right - next.x; }
      if (edge.endsWith("right")) next.width = clamp(original.width + dx, minWidth, 1 - original.x);
      if (edge.startsWith("top")) { next.y = clamp(original.y + dy, 0, bottom - minHeight); next.height = bottom - next.y; }
      if (edge.startsWith("bottom")) next.height = clamp(original.height + dy, minHeight, 1 - original.y);
      if (!rectangle && (edge === "top" || edge === "bottom")) next.fontSize = clamp(original.fontSize * next.height / original.height, 7, 144);
    }
    if (drag.current.duplicate) {
      if (!drag.current.copyId) {
        if (Math.hypot(event.clientX - x, event.clientY - y) < 4) return;
        drag.current.copyId = duplicate(next);
        if (!drag.current.copyId) finish();
        return;
      }
      update(drag.current.copyId, next);
      return;
    }
    update(original.id, next);
  }

  function drop(event) {
    const gesture = drag.current;
    if (!gesture || gesture.edge !== "move") return;
    const page = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-pdf-page]");
    if (!page || !box.current.closest("[data-pdf-page]").parentElement.contains(page)) return;
    const pageIndex = Number(page.dataset.pdfPage) - 1;
    if (pageIndex === item.pageIndex) return;
    const { item: original, rect, x, y, copyId } = gesture;
    const target = page.getBoundingClientRect();
    const width = Math.min(1, original.width * pageWidth / Number(page.dataset.pageWidth));
    const height = Math.min(1, original.height * pageHeight / Number(page.dataset.pageHeight));
    const gripX = (x - rect.left - original.x * rect.width) / (original.width * rect.width);
    const gripY = (y - rect.top - original.y * rect.height) / (original.height * rect.height);
    if (!gesture.duplicate || copyId) update(copyId || original.id, {
      pageIndex, pageWidth: Number(page.dataset.pageWidth), pageHeight: Number(page.dataset.pageHeight),
      width, height, x: clamp((event.clientX - target.left) / target.width - gripX * width, 0, 1 - width),
      y: clamp((event.clientY - target.top) / target.height - gripY * height, 0, 1 - height),
    });
    finish();
  }

  function finish() { drag.current = null; }

  const fittedSize = rectangle || checkmark ? 12 : previewSize(item, pageWidth, pageHeight);
  const textStyle = { margin: 0, padding: 0, fontFamily: "Arial, sans-serif", fontSize: `${fittedSize * 100 / pageWidth}cqw`, lineHeight: LIBRARY_TEXT_LINE_HEIGHT };
  return <div ref={box}
    className={`absolute text-slate-950 outline outline-amber-600 ${checkmark ? "z-40" : "focus-within:z-30"} ${selected ? (checkmark ? "outline-2" : "z-30 outline-2") : checkmark ? "outline-none" : rectangle ? "z-[15] outline-1" : "z-20 outline-1"}`}
    style={{ left: `${item.x * 100}%`, top: `${item.y * 100}%`, width: `${item.width * 100}%`, height: `${item.height * 100}%`, backgroundColor: rectangle ? item.color : undefined }}
    onClick={(event) => { event.stopPropagation(); select(); }}>
    {rectangle || checkmark ? <button type="button" aria-label={checkmark ? "Move checkmark" : "Move rectangle"} disabled={disabled}
      className="block h-full w-full cursor-move touch-none border-0 bg-transparent p-0"
      onFocus={select} onPointerDown={(event) => start(event, "move")} onPointerMove={move} onPointerUp={drop} onLostPointerCapture={finish}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); remove(); }
      }}>{checkmark && <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full" aria-hidden="true"><path d="M 10 50 L 38 80 L 90 15" fill="none" stroke="black" strokeWidth="10" /></svg>}</button>
      : editing && !disabled ? <textarea autoFocus aria-label="PDF text" maxLength={1000} wrap="off"
      value={item.value} style={textStyle}
      className="block h-full w-full resize-none border-0 bg-transparent p-0 outline-none"
      onChange={(event) => update(item.id, { value: event.target.value, pageWidth, pageHeight })}
      onBlur={() => setEditing(false)}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setEditing(false); } }} />
      : <button type="button" aria-label="Edit PDF text" disabled={disabled} style={textStyle}
        className="block h-full w-full touch-none cursor-move overflow-hidden whitespace-pre border-0 bg-transparent p-0 text-left [align-content:start]"
        onPointerDown={(event) => start(event, "move")} onPointerMove={move} onPointerUp={drop} onLostPointerCapture={finish}
        onFocus={select}
        onDoubleClick={() => { setEditing(true); }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setEditing(true); }
          if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); remove(); }
        }}>
        {item.value || <span className="text-slate-500">Double-click to type</span>}
      </button>}
    {!disabled && (!checkmark || selected) && <>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        {["left", "right", "top", "bottom"].map((edge) => <span key={edge} title="Drag to move. Option-drag or Alt-drag to duplicate."
          className={`pointer-events-auto absolute touch-none cursor-move ${{ left: "inset-y-0 -left-1 w-2", right: "inset-y-0 -right-1 w-2", top: "inset-x-0 -top-1 h-2", bottom: "inset-x-0 -bottom-1 h-2" }[edge]}`}
          onClick={(event) => event.stopPropagation()} onPointerDown={(event) => start(event, "move")} onPointerMove={move} onPointerUp={drop} onLostPointerCapture={finish} />)}
      </div>
      {Object.entries(checkmark ? { "bottom-right": "left-full top-full cursor-nwse-resize" } : { ...edgeHandles, ...cornerHandles }).map(([edge, classes]) => <span key={edge} aria-hidden="true" title={!rectangle && edge in cornerHandles ? "Drag to scale text" : "Drag to resize"}
        className={`absolute h-2.5 w-2.5 touch-none border border-amber-700 bg-white ${classes}`}
        onPointerDown={(event) => start(event, edge)} onPointerMove={move} onPointerUp={drop} onLostPointerCapture={finish} />)}
      <button type="button" aria-label={rectangle ? "Remove rectangle" : checkmark ? "Remove checkmark" : "Remove PDF text"} onClick={(event) => { event.stopPropagation(); remove(); }}
        className="absolute right-0 -top-6 grid h-4 w-4 place-items-center rounded-full border border-amber-700 bg-white text-xs leading-none">×</button>
    </>}
  </div>;
}
