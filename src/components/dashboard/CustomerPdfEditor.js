"use client";
import { layoutAgreementText } from "@/lib/library-pdf-text";
import { librarySignatureInkFraction, scaleLibrarySignature } from "@/lib/library-signature-placement";
import LibraryPdfFormField, { isEditablePdfField } from "./LibraryPdfFormField";
import LibraryPdfTextBox from "./LibraryPdfTextBox";
import { isRepresentativeField, requiredAgreementFields, agreementChoiceError } from "@/lib/agreement-signing-policy";
import "@fontsource/dancing-script/latin-400.css";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileClock,
  Grip,
  Loader2,
  PenLine,
  Redo2,
  RotateCcw,
  Save,
  Type,
  Undo2,
  X,
} from "lucide-react";

const HISTORY_LIMIT = 100;
export function pdfEditHistoryReducer(state, action) {
  if (action.type === "change") {
    const next = typeof action.value === "function" ? action.value(state.present) : action.value;
    if (next === state.present) return state;
    return { past: [...state.past, state.present].slice(-HISTORY_LIMIT), present: next, future: [] };
  }
  if (action.type === "preview") {
    const next = typeof action.value === "function" ? action.value(state.present) : action.value;
    return next === state.present ? state : { ...state, present: next };
  }
  if (action.type === "commit-preview") {
    if (action.before === state.present) return state;
    return { past: [...state.past, action.before].slice(-HISTORY_LIMIT), present: state.present, future: [] };
  }
  if (action.type === "undo" && state.past.length) return { past: state.past.slice(0, -1), present: state.past.at(-1), future: [state.present, ...state.future] };
  if (action.type === "redo" && state.future.length) return { past: [...state.past, state.present].slice(-HISTORY_LIMIT), present: state.future[0], future: state.future.slice(1) };
  if (action.type === "reset") return { past: [], present: action.value || [], future: [] };
  return state;
}

const api = (customerId, entryId) =>
  `/api/dashboard/customers/${encodeURIComponent(customerId)}/files/${encodeURIComponent(entryId)}`;
export function customerPdfBackHref({customerId,state}){
  const kind=String(state?.entry?.sourceDocumentKind||state?.entry?.customerSection||state?.entry?.kind||"").toLowerCase();
  const section={coc:"Documents",inspection:"Documents",proposal:"Proposal",agreement:"Agreement",signatures:"Signatures",presentation:"Presentations",presentations:"Presentations",job_document:"Documents"}[kind]||"Documents";
  return `/dashboard?tab=customers&customerId=${encodeURIComponent(customerId)}&customerSection=${encodeURIComponent(section)}`;
}
export function customerPdfRawUrl({customerId,entryId,currentVersionId}){
  return `${api(customerId,entryId)}?raw=1&version=${encodeURIComponent(currentVersionId)}`;
}
export function nextAgreementFieldIndex(formFields, completedFieldIds, currentIndex = -1) {
  if (!formFields.length) return -1;
  for (let offset = 1; offset <= formFields.length; offset += 1) {
    const index = (currentIndex + offset) % formFields.length;
    if (!completedFieldIds.has(formFields[index].id)) return index;
  }
  return -1;
}
export function adjacentAgreementFieldIndex(formFields, currentIndex=0, direction=1) {
  if(!formFields.length)return -1;
  const step=direction<0?-1:1;
  return (currentIndex+step+formFields.length)%formFields.length;
}
export function missingRequiredAgreementFields(formFields, completedFieldIds) {
  return requiredAgreementFields(formFields,completedFieldIds).filter(field=>!completedFieldIds.has(field.id));
}
export function signerInitials(value) {
  return String(value || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");
}
export function agreementFieldSignerRole(field) {
  if (/second|operator 2/i.test(field?.label || "")) return "second_customer";
  return /representative|sales\s*rep/i.test(`${field?.id || ""} ${field?.label || ""}`) ? "representative" : "customer";
}
export function suggestedAgreementFieldValue(field, state) {
  const label = String(field?.label || "").toLowerCase();
  if (/date/.test(label) && !/deadline|cancellation/.test(label)) {
    const date = new Date();
    if (!Number.isNaN(date.getTime())) return date.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "2-digit", day: "2-digit", year: "numeric" });
  }
  if (/(?:customer|operator 1).*(printed )?name|print name|customer name/.test(label) && !/second|operator 2/.test(label)) return state?.customer?.name || "";
  return "";
}
export function PdfPages({ fillWidth = false, url, annotations, setAnnotations, previewAnnotations, commitAnnotationPreview, tool, onPlaced, onReady, activeField, onFieldClick, signatureFields, onSignatureFieldClick, keyboardPlacement = false, onCopySignature, librarySignatureDisabled, libraryText = [], updateLibraryText, removeLibraryText, libraryTextDisabled, selectedLibraryTextId, selectedIds = [], selectRegion, selectLibraryText, duplicateLibraryText, libraryFieldValues, onLibraryFieldChange }) {
  const host = useRef(null),
    ready = useRef(onReady),
    [pages, setPages] = useState([]),
    [error, setError] = useState("");
  ready.current = onReady;
  const editNativeFields = Boolean(onLibraryFieldChange);
  useEffect(() => {
    let cancelled = false;
    let loadingTask;
    async function render() {
      try {
        setError("");
        setPages([]);
        const pdfjs = await import("pdfjs-dist/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        loadingTask = pdfjs.getDocument({ url, withCredentials: true });
        const pdf = await loadingTask.promise,
          next = [];
        for (let index = 0; index < pdf.numPages; index++) {
          const page = await pdf.getPage(index + 1),
            viewport = page.getViewport({ scale: 1.35 });
          next.push({
            index,
            page,
            width: viewport.width,
            height: viewport.height,
            formFields: editNativeFields ? (await page.getAnnotations({ intent: "display" }))
              .filter(isEditablePdfField)
              .map((field) => {
                const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(field.rect);
                return { ...field, x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
              }) : [],
          });
        }
        if (!cancelled) {
          setPages(next);
          window.setTimeout(() => ready.current?.(), 0);
        }
      } catch (e) {
        if (!cancelled) setError(e.message || "Unable to render PDF.");
      }
    }
    render();
    return () => {
      cancelled = true;
      loadingTask?.destroy();
    };
  }, [url, editNativeFields]);
  const [marquee, setMarquee] = useState(null);
  function pagePoint(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  }
  function finishRegion(event, page) {
    if (!marquee || marquee.pointer !== event.pointerId) return;
    const end = pagePoint(event);
    const left = Math.min(marquee.x, end.x), right = Math.max(marquee.x, end.x);
    const top = Math.min(marquee.y, end.y), bottom = Math.max(marquee.y, end.y);
    const hits = [...libraryText, ...annotations].filter(item => item.pageIndex === page.index &&
      item.x < right && item.x + item.width > left && item.y < bottom && item.y + item.height > top);
    selectRegion(hits.map(item => item.id), { pageIndex: page.index, pageWidth: page.width / 1.35, pageHeight: page.height / 1.35 });
    setMarquee(null);
  }
  function place(event, page) {
    if (!tool) return;
    const rect = event.currentTarget.getBoundingClientRect(),
      x = (event.clientX - rect.left) / rect.width,
      y = (event.clientY - rect.top) / rect.height;
    const freeLibrarySignature = ["signature", "checkmark"].includes(tool) && editNativeFields;
    onPlaced({
      pageIndex: page.index,
      pageWidth: page.width / 1.35,
      pageHeight: page.height / 1.35,
      x: Math.max(0, Math.min(freeLibrarySignature ? 1 : 0.72, x)),
      y: Math.max(0, Math.min(freeLibrarySignature ? 1 : 0.92, y)),
    });
  }
  return (
    <div ref={host} className={`mx-auto space-y-6 p-6 ${fillWidth ? "w-full" : "max-w-[900px]"}`}>
      {error ? (
        <div className="rounded-xl bg-rose-50 p-4 text-rose-700">{error}</div>
      ) : null}
      {!pages.length && !error ? (
        <div className="flex justify-center p-20">
          <Loader2 className="h-7 w-7 animate-spin text-[#A77A21]" />
        </div>
      ) : (
        pages.map((page) => (
          <div
            key={page.index}
            id={`pdf-page-${page.index}`}
            data-pdf-page={page.index + 1}
            data-page-width={page.width / 1.35} data-page-height={page.height / 1.35}
            onPointerDown={event => {
              if (!selectRegion || tool || libraryTextDisabled || event.button !== 0 || event.pointerType === "touch" ||
                event.target.closest("button,input,select,textarea,[role=group]")) return;
              event.preventDefault();
              event.currentTarget.closest("dialog")?.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              const start = pagePoint(event);
              setMarquee({ ...start, end: start, page: page.index, pointer: event.pointerId });
            }}
            onPointerMove={event => {
              if (marquee?.pointer === event.pointerId) setMarquee({ ...marquee, end: pagePoint(event) });
            }}
            onPointerUp={event => finishRegion(event, page)} onPointerCancel={() => setMarquee(null)}
            className={`relative overflow-hidden rounded-md shadow-xl ring-1 ring-black/10 ${tool ? "cursor-crosshair" : ""}`}
            style={{ aspectRatio: `${page.width} / ${page.height}`, containerType: "inline-size" }}
            onClick={(event) => place(event, page)}
          >
            <CanvasMount page={page.page} width={page.width} height={page.height} />
            {marquee?.page === page.index && <div className="pointer-events-none absolute z-50 border border-blue-500 bg-blue-500/15" style={{
              left: Math.min(marquee.x, marquee.end.x)*100+"%", top: Math.min(marquee.y, marquee.end.y)*100+"%",
              width: Math.abs(marquee.x-marquee.end.x)*100+"%", height: Math.abs(marquee.y-marquee.end.y)*100+"%",
            }} />}
            {annotations.filter(item => selectedIds.includes(item.id) && item.pageIndex === page.index).map(item =>
              <div key={item.id} className="pointer-events-none absolute z-30 outline-2 outline-blue-500"
                style={{left:item.x*100+"%", top:item.y*100+"%", width:item.width*100+"%", height:item.height*100+"%"}} />)}
            {page.formFields.map((field) => (
              <LibraryPdfFormField key={field.id} field={field} page={page} values={libraryFieldValues}
                onChange={onLibraryFieldChange} disabled={libraryTextDisabled} placing={Boolean(tool)} />
            ))}
            {annotations
              .filter((item) => item.pageIndex === page.index)
              .map((item) => (
                item.fieldType === "textarea" && item.fieldId ? (
                  <AgreementTextPreview key={item.id} item={item} page={page}
                    edit={()=>onFieldClick?.(item.fieldId)}
                    remove={()=>setAnnotations(current=>current.filter(a=>a.id!==item.id))}/>
                ) : <Annotation
                  key={item.id}
                  item={item}
                  annotations={annotations}
                  setAnnotations={setAnnotations}
                  previewAnnotations={previewAnnotations}
                  commitAnnotationPreview={commitAnnotationPreview}
                  keyboardPlacement={keyboardPlacement}
                  onCopySignature={onCopySignature}
                  librarySignatureDisabled={librarySignatureDisabled}
                />
              ))}
            {libraryText.filter((item) => item.pageIndex === page.index).map((item) => (
              <LibraryPdfTextBox key={item.id} item={item} pageWidth={page.width / 1.35} pageHeight={page.height / 1.35}
                disabled={libraryTextDisabled} selected={selectedLibraryTextId === item.id || selectedIds.includes(item.id)}
                select={() => selectLibraryText(item.id)} duplicate={(changes) => duplicateLibraryText(item, changes)}
                update={updateLibraryText}
                remove={() => removeLibraryText(item.id)} />
            ))}
            {signatureFields?.filter((field) => field.pageIndex === page.index).map((field) => (
              <button key={field.id} type="button"
                aria-label={`Sign ${field.label} on page ${page.index + 1}`}
                onClick={(event) => { event.stopPropagation(); onSignatureFieldClick({ ...field, pageWidth: page.width / 1.35, pageHeight: page.height / 1.35 }); }}
                className="absolute z-10 grid min-h-5 place-items-center rounded border border-amber-600 bg-amber-100/80 text-[10px] font-bold text-amber-950 hover:bg-amber-200 focus-visible:outline-2"
                style={{ left: `${field.x * 100}%`, top: `${field.y * 100}%`, width: `${field.width * 100}%`, height: `${field.height * 100}%` }}>
                Sign here
              </button>
            ))}
            {activeField?.pageIndex === page.index ? (
              <button
                type="button"
                aria-label={`Fill ${activeField.label}`}
                onClick={(event) => { event.stopPropagation(); onFieldClick?.(); }}
                className="absolute z-10 grid animate-pulse place-items-center rounded border-2 border-[#B7791F] bg-amber-200/25 shadow-[0_0_0_4px_rgba(209,176,100,.25)]"
                style={{ left: `${activeField.x * 100}%`, top: `${activeField.y * 100}%`, width: `${activeField.width * 100}%`, height: `${activeField.height * 100}%` }}
              >
                <span className="rounded bg-[#7A5714] px-2 py-1 text-[10px] font-bold text-white">Fill here</span>
              </button>
            ) : null}
            {tool === "checkmark" && (
              <div aria-hidden="true" className="absolute inset-0 z-50 cursor-crosshair" />
            )}
            {keyboardPlacement && tool === "signature" && <button type="button"
              className="absolute left-2 top-2 z-20 rounded border border-amber-700 bg-white px-2 py-1 text-xs font-semibold focus-visible:outline-2"
              onClick={(event) => { event.stopPropagation(); onPlaced({ pageIndex: page.index, pageWidth: page.width / 1.35, pageHeight: page.height / 1.35, x: 0.36, y: 0.44 }); }}>
              Place signature on page {page.index + 1}
            </button>}
            {!fillWidth && <span className="absolute bottom-2 right-3 rounded bg-black/60 px-2 py-1 text-xs text-white">
              {page.index + 1}
            </span>}
          </div>
        ))
      )}
    </div>
  );
}
function CanvasMount({ page, width, height }) {
  const ref = useRef(null),
    [error, setError] = useState("");
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    let renderTask,
      canvas,
      started = false,
      cancelled = false;
    const observer = new IntersectionObserver(
      async ([entry]) => {
        if (!entry.isIntersecting || started) return;
        started = true;
        observer.disconnect();
        try {
          canvas = window.document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          canvas.className = "block h-auto w-full";
          host.replaceChildren(canvas);
          renderTask = page.render({
            canvasContext: canvas.getContext("2d"),
            viewport: page.getViewport({ scale: 1.35 }),
          });
          await renderTask.promise;
        } catch (renderError) {
          if (!cancelled && renderError?.name !== "RenderingCancelledException")
            setError("Unable to render this PDF page.");
        }
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(host);
    return () => {
      cancelled = true;
      observer.disconnect();
      renderTask?.cancel();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, [height, page, width]);
  return (
    <div
      ref={ref}
      className="grid h-full w-full place-items-center"
      aria-label="PDF page"
    >
      {error ? <span className="text-sm text-rose-700">{error}</span> : null}
    </div>
  );
}
function AgreementTextPreview({item,page,edit,remove}) {
  const width = item.width * page.width / 1.35;
  const height = item.height * page.height / 1.35;
  const layout = layoutAgreementText(item.value,width,height,item.fontSize);
  return <div className="absolute bg-white outline outline-1 outline-dashed outline-amber-600"
    style={{left:item.x*100+"%",top:item.y*100+"%",width:item.width*100+"%",height:item.height*100+"%"}}
    onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}>
    <button type="button" className="block h-full w-full text-left" aria-label="Edit agreement text" onClick={edit}>
      {layout.error ? <span className="text-xs text-red-700">{layout.error}</span> :
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" height="100%" className="block">
          {layout.lines.map((line,i)=><text key={i} x={layout.padding}
            y={layout.padding+layout.size+i*layout.leading} fontFamily="Helvetica, Arial, sans-serif"
            fontSize={layout.size} fill="#141a29">{line}</text>)}
        </svg>}
    </button>
    <button type="button" aria-label="Remove agreement text" onClick={remove}
      className="absolute -right-5 top-0 rounded bg-white p-1 text-slate-500 hover:text-rose-700"><X className="h-3 w-3"/></button>
  </div>;
}

function Annotation({ item, annotations, setAnnotations, previewAnnotations, commitAnnotationPreview, keyboardPlacement, onCopySignature, librarySignatureDisabled }) {
  const drag = useRef(null);
  const resize = useRef(null);
  const compactGuidedField = Boolean(item.fieldId) && ["initials", "signature"].includes(item.fieldType);
  function start(event) {
    event.stopPropagation();
    if (event.button !== 0 || (item.libraryStamp && librarySignatureDisabled) || (item.signatureFieldId && !item.libraryStamp)) return;
    if (item.libraryStamp) event.preventDefault();
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      startX: item.x,
      startY: item.y,
      before: annotations,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event) {
    const dragState = drag.current;
    if (!dragState) return;
    const parent = event.currentTarget.parentElement.getBoundingClientRect(),
      dx = (event.clientX - dragState.x) / parent.width,
      dy = (event.clientY - dragState.y) / parent.height;
    previewAnnotations((current) =>
      current.map((value) =>
        value.id === item.id
          ? {
              ...value,
              x: Math.max(
                0,
                Math.min(1 - value.width, dragState.startX + dx),
              ),
              y: Math.max(
                0,
                Math.min(1 - value.height, dragState.startY + dy),
              ),
            }
          : value,
      ),
    );
  }
  function resizeSignature(stamp, scale) {
    setAnnotations((current) => current.map((entry) => entry.id === stamp.id
      ? { ...entry, ...scaleLibrarySignature(stamp, scale) } : entry));
  }

  function startResize(event) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const page = event.currentTarget.parentElement.parentElement.getBoundingClientRect();
    resize.current = {
      stamp: item, x: event.clientX, y: event.clientY,
      width: item.width * page.width, height: item.height * page.height,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveResize(event) {
    if (!resize.current) return;
    event.stopPropagation();
    const { stamp, x, y, width, height } = resize.current;
    const scale = 1 + ((event.clientX - x) * width + (event.clientY - y) * height) / (width ** 2 + height ** 2);
    resizeSignature(stamp, scale);
  }

  function handleKeys(event) {
    if ((!keyboardPlacement && !item.libraryStamp) || event.target !== event.currentTarget) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c" && onCopySignature) {
      event.preventDefault();
      onCopySignature(item);
      return;
    }
    if ((item.libraryStamp ? librarySignatureDisabled : item.signatureFieldId) || event.altKey || event.ctrlKey || event.metaKey) return;
    const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    event.stopPropagation();
    const distance = event.shiftKey ? 0.05 : 0.01;
    setAnnotations((current) => current.map((entry) => entry.id === item.id ? {
      ...entry,
      x: Math.max(0, Math.min(1 - entry.width, entry.x + offset[0] * distance)),
      y: Math.max(0, Math.min(1 - entry.height, entry.y + offset[1] * distance)),
    } : entry));
  }
  return (
    <div
      tabIndex={keyboardPlacement || item.libraryStamp ? 0 : undefined}
      role={keyboardPlacement || item.libraryStamp ? "group" : undefined}
      aria-label={keyboardPlacement || item.libraryStamp ? `Signature on page ${item.pageIndex + 1}` : undefined}
      data-file-arrow-controls={keyboardPlacement || item.libraryStamp || undefined}
      onKeyDown={keyboardPlacement || item.libraryStamp ? handleKeys : undefined}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={() => {
        if (drag.current) commitAnnotationPreview(drag.current.before);
        drag.current = null;
      }}
      onPointerCancel={() => {
        if (drag.current) commitAnnotationPreview(drag.current.before);
        drag.current = null;
      }}
      onClick={(e) => e.stopPropagation()}
      className={`absolute flex items-center bg-transparent ${item.libraryStamp ? "z-20 cursor-move touch-none select-none" : ""} focus-visible:outline-2 focus-visible:outline-amber-700 ${item.libraryStamp ? "outline outline-1 outline-dashed outline-[#C89B35]" : "border-2 border-dashed border-[#C89B35]"} ${compactGuidedField ? "overflow-visible p-0" : item.libraryStamp ? "" : "min-h-8 px-2"}`}
      style={{
        left: `${item.x * 100}%`,
        top: `${item.y * 100}%`,
        width: `${item.width * 100}%`,
        height: `${item.height * 100}%`,
      }}
    >
      {!compactGuidedField && !item.libraryStamp ? <Grip className="mr-1 h-3 w-3 shrink-0 text-[#8A671E]" /> : null}
      <span
        className={`min-w-0 flex-1 truncate text-slate-900 ${item.libraryStamp ? "h-full" : ""} ${item.type.includes("signature") ? "italic" : ""}`}
      >
        {item.type === "drawn-signature" ? (
          // A temporary local canvas data URI cannot use the Next image optimizer.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.value}
            alt="Signature"
            draggable={false}
            className={item.libraryStamp ? "h-full object-contain object-left" : "h-full w-full max-w-none object-fill"}
            style={item.libraryStamp ? { width: `${librarySignatureInkFraction * 100}%` } : undefined}
          />
        ) : (
          item.value
        )}
      </span>
      {item.libraryStamp && <button type="button" aria-label="Resize signature" title="Drag to resize signature"
        disabled={librarySignatureDisabled}
        className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize touch-none border border-amber-700 bg-white focus-visible:outline-2"
        onPointerDown={startResize} onPointerMove={moveResize}
        onLostPointerCapture={() => { resize.current = null; }}
        onKeyDown={(event) => {
          if (!["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft"].includes(event.key)) return;
          event.stopPropagation();
          event.preventDefault();
          resizeSignature(item, ["ArrowUp", "ArrowRight"].includes(event.key) ? 1.1 : 1 / 1.1);
        }} />}
      {!compactGuidedField ? <button
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() =>
          setAnnotations((current) =>
            current.filter((value) => value.id !== item.id),
          )
        }
        className={`rounded p-1 text-slate-500 hover:bg-rose-100 hover:text-rose-700 ${item.libraryStamp ? "absolute right-0" : "ml-1"}`}
        aria-label="Remove field"
      >
        <X className="h-3 w-3" />
      </button> : null}
    </div>
  );
}

export function SignatureDialog({ onClose, onAdd, overlayClass = "z-50", initialMode = "draw", saveLabel = "Use signature" }) {
  const canvas = useRef(null),
    drawing = useRef(false),
    [mode, setMode] = useState(initialMode),
    [name, setName] = useState(""),
    [hasInk, setHasInk] = useState(false);
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    node.width = 600;
    node.height = 180;
    const ctx = node.getContext("2d");
    ctx.clearRect(0, 0, node.width, node.height);
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
  }, [mode]);
  function point(event) {
    const rect = canvas.current.getBoundingClientRect();
    return [
      ((event.clientX - rect.left) * canvas.current.width) / rect.width,
      ((event.clientY - rect.top) * canvas.current.height) / rect.height,
    ];
  }
  function down(event) {
    drawing.current = true;
    const [x, y] = point(event),
      ctx = canvas.current.getContext("2d");
    ctx.beginPath();
    ctx.moveTo(x, y);
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event) {
    if (!drawing.current) return;
    const [x, y] = point(event),
      ctx = canvas.current.getContext("2d");
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasInk(true);
  }
  async function typedSignature() {
    await window.document.fonts.load('160px "Dancing Script"');
    const source=window.document.createElement("canvas");
    source.width=1000;source.height=280;
    const ctx=source.getContext("2d");
    ctx.clearRect(0,0,source.width,source.height);
    ctx.fillStyle="#111827";
    ctx.font='160px "Dancing Script"';
    ctx.textAlign="center";ctx.textBaseline="middle";
    ctx.fillText(name.trim(),source.width/2,source.height/2+8,source.width-24);
    const pixels=ctx.getImageData(0,0,source.width,source.height);
    let left=source.width,top=source.height,right=-1,bottom=-1;
    for(let y=0;y<source.height;y+=1)for(let x=0;x<source.width;x+=1){if(pixels.data[(y*source.width+x)*4+3]===0)continue;left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);}
    const padding=4,cropped=window.document.createElement("canvas");
    cropped.width=Math.max(1,right-left+1+padding*2);cropped.height=Math.max(1,bottom-top+1+padding*2);
    cropped.getContext("2d").drawImage(source,left-padding,top-padding,cropped.width,cropped.height,0,0,cropped.width,cropped.height);
    return {type:"drawn-signature",signatureMode:"typed",value:cropped.toDataURL("image/png")};
  }
  return (
    <div className={`fixed inset-0 ${overlayClass} grid place-items-center bg-slate-950/50 p-4`}>
      <div className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-xl font-semibold">Add signature</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close signature editor"
            autoFocus={initialMode === "draw"}
            className="rounded-lg p-2 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-5 inline-flex rounded-lg border p-1">
          <button
            onClick={() => {
              setMode("draw");
              setHasInk(false);
            }}
            className={`rounded-md px-4 py-2 text-sm ${mode === "draw" ? "bg-[#FFF4D6] font-semibold" : ""}`}
          >
            Draw
          </button>
          <button
            onClick={() => setMode("type")}
            className={`rounded-md px-4 py-2 text-sm ${mode === "type" ? "bg-[#FFF4D6] font-semibold" : ""}`}
          >
            Type
          </button>
        </div>
        {mode === "draw" ? (
          <>
            <canvas
              ref={canvas}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={() => (drawing.current = false)}
              onPointerCancel={() => (drawing.current = false)}
              className="mt-4 h-40 w-full touch-none rounded-xl border bg-white"
            />
            <button
              onClick={() => {
                const ctx = canvas.current.getContext("2d");
                ctx.clearRect(0, 0, 600, 180);
                setHasInk(false);
              }}
              className="mt-2 text-sm text-slate-500 hover:text-slate-900"
            >
              Clear drawing
            </button>
          </>
        ) : (
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Type signature"
            placeholder="Type your signature"
            className="mt-4 w-full rounded-xl border px-4 py-4 text-2xl italic outline-none focus:border-[#C89B35]"
            style={{ fontFamily: '"Dancing Script", cursive' }}
          />
        )}
        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-lg border px-4 py-2 font-medium"
          >
            Cancel
          </button>
          <button
            onClick={async () => onAdd(mode === "draw" ? {type:"drawn-signature",value:canvas.current.toDataURL("image/png")} : await typedSignature())}
            disabled={mode === "draw" ? !hasInk : !name.trim()}
            className="rounded-lg border border-[#D1B064] bg-[#D1B064] px-4 py-2 font-semibold disabled:opacity-40"
          >
            {saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function InitialsDialog({ signerName, onClose, onAdd }) {
  const [initials, setInitials] = useState(() => signerInitials(signerName));
  function useInitials() {
    const canvas = window.document.createElement("canvas");
    canvas.width = 360;
    canvas.height = 150;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#111827";
    ctx.font = "italic 92px cursive";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initials.trim(), canvas.width / 2, canvas.height / 2 + 4);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let left=canvas.width,top=canvas.height,right=-1,bottom=-1;
    for(let y=0;y<canvas.height;y+=1)for(let x=0;x<canvas.width;x+=1){
      if(pixels.data[(y*canvas.width+x)*4+3]===0)continue;
      left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
    }
    const padding=2,cropped=window.document.createElement("canvas");
    cropped.width=Math.max(1,right-left+1+padding*2);
    cropped.height=Math.max(1,bottom-top+1+padding*2);
    cropped.getContext("2d").drawImage(canvas,left-padding,top-padding,cropped.width,cropped.height,0,0,cropped.width,cropped.height);
    onAdd({ type: "drawn-signature", value: cropped.toDataURL("image/png") });
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold">Add your initials</h2>
          </div>
          <button onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Close initials dialog"><X className="h-5 w-5" /></button>
        </div>
        <input
          autoFocus
          value={initials}
          onChange={(event) => setInitials(event.target.value.replace(/[^a-z]/gi, "").toUpperCase().slice(0, 3))}
          aria-label="Initials"
          className="mt-5 w-full rounded-xl border px-4 py-3 text-center text-lg font-semibold uppercase tracking-[.3em] outline-none focus:border-[#C89B35]"
        />
        <div className="mt-4 grid min-h-32 place-items-center rounded-2xl border border-[#E7D39D] bg-[#FFFDF7] px-6">
          <span className="text-6xl italic text-slate-900" style={{fontFamily:"cursive"}}>{initials || "—"}</span>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border px-4 py-2 font-medium">Cancel</button>
          <button onClick={useInitials} disabled={!initials.trim()} className="rounded-lg border border-[#D1B064] bg-[#D1B064] px-4 py-2 font-semibold disabled:opacity-40">Use initials</button>
        </div>
      </div>
    </div>
  );
}

function PdfTextDialog({ field, title, label, initialValue="", multiline=false, onClose, onAdd }) {
  const [value,setValue]=useState(initialValue);
  const error = multiline && field ? layoutAgreementText(value,field.width*612,field.height*792,field.fontSize).error : "";
  return <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="pdf-text-dialog-title"><form className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" onSubmit={event=>{event.preventDefault();if(value.trim() && !error)onAdd(value.trim());}}><div className="flex items-start justify-between gap-4"><div><h2 id="pdf-text-dialog-title" className="mt-1 text-xl font-semibold">{title}</h2></div><button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Close text field"><X className="h-5 w-5"/></button></div><label className="mt-5 block text-xs font-bold text-slate-500">{label}{multiline?<textarea autoFocus value={value} onChange={event=>setValue(event.target.value)} rows={10} className="mt-1 max-h-[45vh] w-full rounded-lg border p-3 text-sm font-normal leading-relaxed outline-none focus:border-stone-400"/>:<input autoFocus value={value} onChange={event=>setValue(event.target.value)} className="mt-1 h-9 w-full rounded-lg border px-3 text-sm outline-none focus:border-stone-400"/>}</label>{error && <p role="alert" className="text-sm text-red-700">{error}</p>}<div className="mt-6 flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 font-medium">Cancel</button><button disabled={!value.trim() || Boolean(error)} className="rounded-lg border border-[#D1B064] bg-[#D1B064] px-4 py-2 font-semibold disabled:opacity-40">Add text</button></div></form></div>;
}

function RestoreVersionDialog({ version, discardsAnnotations, busy, onClose, onConfirm }) {
  return <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="restore-version-title"><section className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"><h2 id="restore-version-title" className="mt-2 text-xl font-semibold">Restore {version.label}?</h2><p className="mt-3 text-sm leading-6 text-slate-600">A restored copy becomes the new current version.{discardsAnnotations?" Your unsaved fields will be discarded.":""}</p><div className="mt-6 flex justify-end gap-2"><button type="button" disabled={busy} onClick={onClose} className="rounded-lg border px-4 py-2 font-medium disabled:opacity-40">Cancel</button><button type="button" disabled={busy} onClick={onConfirm} className="inline-flex items-center gap-2 rounded-lg border border-[#D1B064] bg-[#D1B064] px-4 py-2 font-semibold disabled:opacity-40">{busy?<Loader2 className="h-4 w-4 animate-spin"/>:<RotateCcw className="h-4 w-4"/>}{busy?"Restoring…":"Restore version"}</button></div></section></div>;
}

export function CustomerPdfEditor({ customerId, entryId, endpointOverride="", signingOnly=false }) {
  const requestedGuided = signingOnly || (!endpointOverride && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("guided") === "1");
  const [activeEntryId, setActiveEntryId] = useState(entryId),
    [state, setState] = useState(null),
    [annotationHistory, dispatchAnnotationHistory] = useReducer(pdfEditHistoryReducer, { past: [], present: [], future: [] }),
    [tool, setTool] = useState(null),
    [signature, setSignature] = useState(null),
    [guidedSignatures, setGuidedSignatures] = useState({}),
    [guidedInitials, setGuidedInitials] = useState(null),
    [skippedFieldIds, setSkippedFieldIds] = useState(() => new Set()),
    [dialog, setDialog] = useState(false),
    [initialsDialog, setInitialsDialog] = useState(false),
    [textDialog, setTextDialog] = useState(null),
    [restoreVersion, setRestoreVersion] = useState(null),
    [saving, setSaving] = useState(false),
    [message, setMessage] = useState(""),
    [activeFieldIndex,setActiveFieldIndex]=useState(0),
    [error, setError] = useState("");
  const agreement = state?.entry?.kind === "agreement" || state?.entry?.sourceDocumentKind === "agreement";
  const guided = agreement || requestedGuided;
  const [billingEmail, setBillingEmail] = useState(null);
  const [submitted, setSubmitted] = useState(false);
  const annotations=annotationHistory.present;
  const dirty=JSON.stringify(annotations)!==JSON.stringify(state?.entry?.draftAnnotations || []);
  const setAnnotations=useCallback((value)=>dispatchAnnotationHistory({type:"change",value}),[]);
  const previewAnnotations=useCallback((value)=>dispatchAnnotationHistory({type:"preview",value}),[]);
  const commitAnnotationPreview=useCallback((before)=>dispatchAnnotationHistory({type:"commit-preview",before}),[]);
  const undo=useCallback(()=>dispatchAnnotationHistory({type:"undo"}),[]);
  const redo=useCallback(()=>dispatchAnnotationHistory({type:"redo"}),[]);
  const resetAnnotations=useCallback((value=[])=>dispatchAnnotationHistory({type:"reset",value}),[]);
  const endpoint = endpointOverride||`${api(customerId, activeEntryId)}/pdf`;
  useEffect(() => {
    fetch(endpoint, { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        setState(body);
        resetAnnotations(body.entry?.draftAnnotations || []);
      })
      .catch((e) => setError(e.message));
  }, [endpoint, resetAnnotations]);
  useEffect(() => {
    function keydown(event) {
      if (event.key === "Escape") {
        setTool(null);
        setDialog(false);
        setInitialsDialog(false);
      }
      const target=event.target;
      if(target instanceof HTMLElement&&(target.matches("input, textarea, [contenteditable=true]")||target.isContentEditable))return;
      const modifier=event.metaKey||event.ctrlKey;
      if(modifier&&event.key.toLowerCase()==="z"){
        event.preventDefault();
        if(event.shiftKey)redo();else undo();
      }else if(event.ctrlKey&&event.key.toLowerCase()==="y"){
        event.preventDefault();
        redo();
      }
    }
    function beforeUnload(event) {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("keydown", keydown);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [dirty, redo, undo]);
  function place({ pageIndex, x, y }) {
    if (tool === "text") {
      setTextDialog({title:"Add text to the PDF",label:"Text",pageIndex,x,y,width:0.26,height:0.055,fontSize:12});
    } else if (tool === "signature" && signature)
      setAnnotations((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          ...signature,
          pageIndex,
          x,
          y,
          width: 0.28,
          height: 0.075,
        },
      ]);
    setTool(null);
  }
  async function post(body) {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save PDF.");
      if(data.completed){
        setSubmitted(true);
        resetAnnotations();
        setMessage(data.message||"Your signed copy was saved successfully.");
        return;
      }
      setState(data.state);
      const invoice = data.entry?.metadata?.paypalInvoice;
      if (invoice && body.action === "submit") {
        resetAnnotations();
        setMessage(invoice.status === "sent" ? "Agreement signed. PayPal invoice sent to " + invoice.email + "."
          : invoice.status === "estimate" ? "Agreement signed. PayPal billing is already linked to the estimate."
          : invoice.status === "not_due" ? "Agreement signed. No payment due."
          : "Agreement signed. " + (invoice.message || "Check invoice delivery under Customers → Agreement."));
        return;
      }
      resetAnnotations(data.state?.entry?.draftAnnotations || []);
      if (data.entry?.id && String(data.entry.id) !== String(activeEntryId) && data.editorHref) {
        setActiveEntryId(String(data.entry.id));
        window.history.replaceState(null, "", data.editorHref);
      }
      setMessage(
        body.action === "save_draft" ? "Agreement draft saved. You can return to finish it later." : body.action === "restore"
          ? "Version restored safely."
            : data.entry?.metadata?.derivativeType === "signed_copy"
            ? data.entry?.metadata?.customerSection === "agreement" ? "Signed Agreement saved to the Customer Agreement section." : "Signed copy saved to Signatures. The original document was preserved."
            : data.entry?.metadata?.derivativeType === "edited_copy"
              ? "Edited copy saved. The original document was preserved."
              : data.entry?.metadata?.agreementSubmission?.status === "submitted" ? "Agreement submitted. The signed agreement is available in Signatures." : "New PDF version saved.",
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  if (error && !state)
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100 p-6">
        <div className="max-w-lg rounded-2xl bg-white p-8 shadow">
          <h1 className="text-xl font-semibold">Unable to open PDF</h1>
          <p className="mt-2 text-rose-700">{error}</p>
          <button
            onClick={() => window.close()}
            className="mt-5 rounded-lg border px-4 py-2"
          >
            Close window
          </button>
        </div>
      </main>
    );
  if (!state)
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100">
        <Loader2 className="h-8 w-8 animate-spin text-[#A77A21]" />
      </main>
    );
  const fileUrl = endpointOverride
    ?`${endpointOverride}?raw=1&version=${encodeURIComponent(state.entry.currentVersionId)}`
    :`${customerPdfRawUrl({customerId,entryId:activeEntryId,currentVersionId:state.entry.currentVersionId})}&editor=1`;
  const backHref=customerPdfBackHref({customerId,state});
  const formFields=(state.entry.formFields||[]).filter(field=>!agreement || !isRepresentativeField(field)),completedFieldIds=new Set([...annotations.filter(item=>String(item.value||"").trim()).map(item=>item.fieldId).filter(Boolean),...skippedFieldIds]),activeField=formFields[activeFieldIndex]||null;
  const readOnlyCertificate=submitted || state.entry.submitted || state.entry.kind==="proposal" || state.entry.kind==="coc"&&(!guided||state.entry.sourceDocumentKind==="coc");
  const answeredIds=new Set(annotations.filter(item=>String(item.value||" ").trim()).map(item=>item.fieldId));
  const missingRequiredFields=missingRequiredAgreementFields(formFields,answeredIds);
  const choiceError=agreementChoiceError(answeredIds);
  function focusField(index, behavior="smooth") {
    const field=formFields[index];
    if(!field)return;
    setActiveFieldIndex(index);
    window.setTimeout(()=>document.getElementById(`pdf-page-${field.pageIndex}`)?.scrollIntoView({behavior,block:"center"}),0);
  }
  function traverseField(direction){const index=adjacentAgreementFieldIndex(formFields,activeFieldIndex,direction);if(index>=0)focusField(index);}
  function advanceAfterField(fieldId) {
    const completed=new Set(completedFieldIds);
    completed.add(fieldId);
    const next=nextAgreementFieldIndex(formFields,completed,activeFieldIndex);
    if(next>=0)focusField(next);
    else setMessage("All agreement fields are complete. Review the document, then submit it.");
  }
  function addGuidedAnnotation(field,value){setSkippedFieldIds(current=>{const next=new Set(current);next.delete(field.id);return next;});setAnnotations(current=>[...current.filter(item=>item.fieldId!==field.id),{id:crypto.randomUUID(),fieldId:field.id,fieldType:field.type,...value,pageIndex:field.pageIndex,x:field.x,y:field.y,width:field.width,height:field.height,fontSize:field.fontSize||value.fontSize}]);advanceAfterField(field.id);}
  function startField(index=activeFieldIndex){const field=formFields[index];if(!field)return;focusField(index);if(field.type==="signature"){const saved=guidedSignatures[agreementFieldSignerRole(field)];if(saved)addGuidedAnnotation(field,saved);else setDialog(true);}else if(field.type==="initials"){if(guidedInitials)addGuidedAnnotation(field,guidedInitials);else setInitialsDialog(true);}else setTextDialog({title:field.label,label:`${field.label}${field.required?"":" (optional)"}`,initialValue:annotations.find(item=>item.fieldId===field.id)?.value ?? suggestedAgreementFieldValue(field,state),field});}
  return (
    <main className="min-h-screen bg-slate-200 text-slate-950">
      <header className="sticky top-0 z-30 border-b bg-white shadow-sm">
        <div className="flex min-h-16 flex-wrap items-center gap-3 px-4">
          {!signingOnly?<a
            href={backHref}
            className="rounded-lg border p-2 hover:bg-slate-50"
            title={`Back to ${new URLSearchParams(backHref.split("?")[1]).get("customerSection")}`}
          >
            <ChevronLeft className="h-5 w-5" />
          </a>:null}
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-semibold">{state.entry.name}</h1>
            <p className="truncate text-xs text-slate-500">
              {state.customer.name} · {state.customer.jobName}
            </p>
          </div>
          {!readOnlyCertificate&&<><div className="inline-flex rounded-lg border bg-white p-1" aria-label="Edit history">
            <button type="button" onClick={undo} disabled={!annotationHistory.past.length || saving} className="rounded-md p-2 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-30" aria-label="Undo PDF edit" title="Undo (⌘Z)"><Undo2 className="h-4 w-4"/></button>
            <button type="button" onClick={redo} disabled={!annotationHistory.future.length || saving} className="rounded-md p-2 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-30" aria-label="Redo PDF edit" title="Redo (⇧⌘Z)"><Redo2 className="h-4 w-4"/></button>
          </div>
          {!guided&&state.entry.kind!=="coc"?<button
            onClick={() => setTool("text")}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${tool === "text" ? "border-[#C89B35] bg-[#FFF4D6]" : "bg-white"}`}
          >
            <Type className="h-4 w-4" />
            Add text
          </button>:null}
          {!guided && <button
            onClick={() => setDialog(true)}
            className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-semibold"
          >
            <PenLine className="h-4 w-4" />
            Signature
          </button>}
          {agreement && !signingOnly && <label className="grid gap-1 text-xs font-semibold">
            Operator billing emails · First address bills, others receive CCs
            <input type="email" multiple className="rounded-lg border px-3 py-2 text-sm" placeholder="client@example.com, billing@example.com"
              value={billingEmail ?? state.customer.email ?? ""} disabled={saving}
              onChange={event=>setBillingEmail(event.target.value)}/>
            <span className="font-normal">{(billingEmail ?? state.customer.email)?.trim() ? "Separate emails with commas. PayPal sends on submission." : "No email yet. The invoice will wait."}</span>
          </label>}
          {agreement && !signingOnly && <button type="button" disabled={!dirty || saving} onClick={()=>post({ action: "save_draft", baseVersionId: state.entry.currentVersionId, annotations })} className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-40">{saving?<Loader2 className="h-4 w-4 animate-spin"/>:<Save className="h-4 w-4"/>}{saving?"Saving…":"Save"}</button>}
          {(!agreement || (formFields.length>0 && !choiceError && missingRequiredFields.length===0 && annotations.some(item=>item.fieldType==="signature"))) && <button
            disabled={!annotations.length || saving || (guided && formFields.length>0 && missingRequiredFields.length>0)}
            onClick={() =>
              post({
                action: agreement ? "submit" : "save",
                billingEmail: agreement && !signingOnly ? (billingEmail ?? state.customer.email ?? "") : undefined,
                baseVersionId: state.entry.currentVersionId,
                annotations,
              })
            }
            className="inline-flex items-center gap-2 rounded-lg border border-[#D1B064] bg-[#D1B064] px-4 py-2 text-sm font-semibold disabled:opacity-40"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            {agreement?"Submit Agreement":signingOnly?"Submit signed document":state.entry.kind==="coc"?"Save signed certificate":"Save"}
          </button>}</>}
        </div>
        {choiceError && <p role="alert" className="px-4 py-2 text-sm text-red-700">{choiceError}</p>}
        {guided && !readOnlyCertificate && formFields.length>0 && !tool ? <div className="flex flex-wrap items-center justify-center gap-3 border-t border-stone-200 bg-stone-50 px-4 py-2 text-sm text-stone-600"><button type="button" onClick={()=>traverseField(-1)} className="grid h-9 w-9 place-items-center rounded-lg border border-[#C89B35] bg-white" aria-label="Previous agreement field" title="Previous field"><ChevronLeft className="h-4 w-4"/></button><span>{missingRequiredFields.length} required fields left{activeField?` · ${activeField.label}${activeField.required?"":" (optional)"}`:""}</span>{activeField?<button type="button" onClick={()=>startField()} className="rounded-lg bg-[#D1B064] px-3 py-1.5 font-bold text-slate-950">{annotations.some(item=>item.fieldId===activeField.id)?"Edit field":activeField.type==="initials"?(guidedInitials?"Use initials":"Add initials"):activeField.type==="signature"?(guidedSignatures[agreementFieldSignerRole(activeField)]?"Use saved signature":"Sign here"):"Fill in"}</button>:null}{activeField?.required===false&&!completedFieldIds.has(activeField.id)?<button type="button" onClick={()=>{setSkippedFieldIds(current=>new Set([...current,activeField.id]));const skipped=new Set(completedFieldIds);skipped.add(activeField.id);const next=nextAgreementFieldIndex(formFields,skipped,activeFieldIndex);if(next>=0)focusField(next)}} className="rounded-lg border border-[#C89B35] bg-white px-3 py-1.5 font-bold">Skip optional</button>:null}<button type="button" onClick={()=>traverseField(1)} className="grid h-9 w-9 place-items-center rounded-lg border border-[#C89B35] bg-white" aria-label="Next agreement field" title="Next field"><ChevronRight className="h-4 w-4"/></button></div> : null}
        {tool ? (
          <div className="bg-[#FFF8E5] px-4 py-2 text-center text-sm font-medium text-[#72530F]">
            Click the PDF where you want to place the {tool}. Press Escape to
            cancel.
          </div>
        ) : null}
        {error ? (
          <div
            role="alert"
            className="bg-rose-50 px-4 py-2 text-center text-sm text-rose-700"
          >
            {error}
          </div>
        ) : message ? (
          <div className="flex items-center justify-center gap-2 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
            <Check className="h-4 w-4" />
            {message}
          </div>
        ) : null}
      </header>
      <div className={signingOnly?"grid":"grid lg:grid-cols-[1fr_300px]"}>
        <section>
          <PdfPages
            url={fileUrl}
            annotations={annotations}
            setAnnotations={setAnnotations}
            previewAnnotations={previewAnnotations}
            commitAnnotationPreview={commitAnnotationPreview}
            tool={tool}
            onPlaced={place}
            activeField={guided && !readOnlyCertificate ? activeField : null}
            onFieldClick={id => startField(id ? formFields.findIndex(field=>field.id===id) : activeFieldIndex)}
            onReady={() => {
              if (!guided || readOnlyCertificate || !formFields.length) return;
              const first=nextAgreementFieldIndex(formFields,completedFieldIds,-1);
              if(first>=0)focusField(first,"auto");
            }}
          />
        </section>
        {!signingOnly?<aside className="border-l bg-white p-5 lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] lg:overflow-y-auto">
          <div className="flex items-center gap-2">
            <FileClock className="h-5 w-5 text-[#A77A21]" />
            <h2 className="font-semibold">Version history</h2>
          </div>
          <div className="mt-4 space-y-3">
            {[...state.versions].reverse().map((version, index) => (
              <div key={version.id} className="rounded-xl border p-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{version.label}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {new Date(version.createdAt).toLocaleString()}
                      {version.actorEmail ? ` · ${version.actorEmail}` : ""}
                    </p>
                  </div>
                  {index === 0 ? (
                    <span className="rounded bg-emerald-50 px-2 py-1 text-[10px] font-bold uppercase text-emerald-700">
                      Current
                    </span>
                  ) : null}
                </div>
                <div className="mt-3 flex gap-2">
                  <a
                    href={`${api(customerId, activeEntryId)}?version=${encodeURIComponent(version.id)}&download=1`}
                    className="rounded-md border p-2 text-slate-600 hover:bg-slate-50"
                    title="Download version"
                  >
                    <Download className="h-4 w-4" />
                  </a>
                  {index > 0 && !agreement && !readOnlyCertificate ? (
                    <button
                      disabled={saving}
                      onClick={() => setRestoreVersion(version)}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-md border px-2 py-1.5 text-xs font-semibold hover:bg-[#FFF8E5]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </aside>:null}
      </div>
      {dialog ? (
        <SignatureDialog
          onClose={() => setDialog(false)}
          onAdd={(value) => {
            if(guided&&activeField){setGuidedSignatures(current=>({...current,[agreementFieldSignerRole(activeField)]:value}));addGuidedAnnotation(activeField,value);setSignature(value);}
            else {setSignature(value);setTool("signature");}
            setDialog(false);
          }}
        />
      ) : null}
      {initialsDialog && activeField ? (
        <InitialsDialog
          signerName={state.customer.name}
          onClose={() => setInitialsDialog(false)}
          onAdd={(value) => {
            setGuidedInitials(value);
            addGuidedAnnotation(activeField,value);
            setInitialsDialog(false);
          }}
        />
      ) : null}
      {textDialog?<PdfTextDialog field={textDialog.field} multiline={textDialog.field?.type==="textarea"} title={textDialog.title} label={textDialog.label} initialValue={textDialog.initialValue||""} onClose={()=>setTextDialog(null)} onAdd={value=>{if(textDialog.field)addGuidedAnnotation(textDialog.field,{type:"text",value,fontSize:textDialog.field.fontSize||12});else setAnnotations(current=>[...current,{id:crypto.randomUUID(),type:"text",value,pageIndex:textDialog.pageIndex,x:textDialog.x,y:textDialog.y,width:textDialog.width,height:textDialog.height,fontSize:textDialog.fontSize}]);setTextDialog(null);}}/>:null}
      {restoreVersion?<RestoreVersionDialog version={restoreVersion} discardsAnnotations={Boolean(annotations.length)} busy={saving} onClose={()=>setRestoreVersion(null)} onConfirm={async()=>{await post({action:"restore",versionId:restoreVersion.id,baseVersionId:state.entry.currentVersionId});setRestoreVersion(null);}}/>:null}
    </main>
  );
}
