"use client";

import { useEffect, useRef, useState } from "react";
import { librarySignaturePlacement } from "@/lib/library-signature-placement";

const button = "rounded-md border border-slate-400 bg-white px-3 py-2 text-sm font-medium text-slate-900 disabled:opacity-50";
const input = "mt-2 block w-full rounded-md border border-slate-400 bg-white px-3 py-2 text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700";

export default function SigningPage() {
  const token = useRef("");
  const drawing = useRef(null);
  const preview = useRef(null);
  const lastPoint = useRef(null);
  const [code, setCode] = useState("");
  const [document, setDocument] = useState(null);
  const [version, setVersion] = useState("");
  const [fileName, setFileName] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(null);
  const [signature, setSignature] = useState("");
  const [hasInk, setHasInk] = useState(false);
  const [placement, setPlacement] = useState(null);
  const [name, setName] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    token.current = window.location.hash.slice(1);
    if (!token.current) setError("Open the signing link from your email.");
  }, []);

  useEffect(() => () => { if (document) void document.destroy(); }, [document]);

  useEffect(() => {
    if (!document) return;
    let cancelled = false;
    let render;
    const canvas = preview.current;
    document.getPage(pageIndex + 1).then((page) => {
      if (cancelled) return;
      const actual = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 1500 / actual.width, 1800 / actual.height) });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      render = page.render({ canvasContext: canvas.getContext("2d"), viewport });
      return render.promise.then(() => {
        if (!cancelled) setPageSize({ pageWidth: actual.width, pageHeight: actual.height });
      });
    }).catch(() => { if (!cancelled) setError("This page could not be displayed."); });
    return () => { cancelled = true; render?.cancel(); };
  }, [document, pageIndex]);

  async function send(action, data = {}) {
    const response = await fetch("/api/library-signature/", {
      method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: token.current, code: code.trim().toLowerCase(), action, ...data }),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    return response;
  }

  async function loadDocument() {
    const response = await send("preview");
    if (response.headers.get("content-type")?.startsWith("application/json")) {
      setCompleted((await response.json()).completed === true);
      return;
    }
    const pdfjs = await import("pdfjs-dist/build/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    const pdf = await pdfjs.getDocument({ data: await response.arrayBuffer(), isEvalSupported: false }).promise;
    setVersion(response.headers.get("X-Document-Version"));
    setFileName(decodeURIComponent(response.headers.get("X-Document-Name") || "Document"));
    setPlacement(null);
    setPageSize(null);
    setPageIndex(0);
    setDocument(pdf);
  }

  async function run(action) {
    setError("");
    setBusy(true);
    try { await action(); }
    catch (cause) { setError(cause.message || "Something went wrong. Try again."); }
    finally { setBusy(false); }
  }

  function draw(event) {
    const canvas = drawing.current;
    const bounds = canvas.getBoundingClientRect();
    const point = [(event.clientX - bounds.left) * canvas.width / bounds.width,
      (event.clientY - bounds.top) * canvas.height / bounds.height];
    if (event.type === "pointerdown") canvas.setPointerCapture(event.pointerId);
    else if (!lastPoint.current) return;
    const context = canvas.getContext("2d");
    context.strokeStyle = "#111827";
    context.lineWidth = 3;
    context.lineCap = "round";
    context.beginPath();
    context.moveTo(...(lastPoint.current || [point[0] - 0.1, point[1]]));
    context.lineTo(...point);
    context.stroke();
    lastPoint.current = point;
    setHasInk(true);
  }

  function place(event, offsetX = 0, offsetY = 0) {
    if (!signature || !pageSize || busy) return;
    const rect = preview.current.getBoundingClientRect();
    setPlacement(librarySignaturePlacement({
      ...pageSize, pageIndex, x: (event.clientX - rect.left) / rect.width - offsetX,
      y: (event.clientY - rect.top) / rect.height - offsetY,
    }));
  }

  const visiblePlacement = placement?.pageIndex === pageIndex && placement;
  return <main className="min-h-dvh bg-slate-50 px-4 py-12 font-sans text-slate-900 [color-scheme:light] sm:py-16">
    <div className={document && !completed ? "mx-auto max-w-6xl" : "mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"}>
      <h1 className="mb-5 break-words [font-family:inherit] text-2xl font-semibold">{fileName || "Sign a document"}</h1>
      {error && <p role="alert" className="mb-4 text-red-700">{error}</p>}
      {completed ? <p role="status">Your signature has been saved. You can close this page.</p> : !document ?
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void run(loadDocument); }}>
          <label className="block text-sm font-medium">Email access code
            <input required autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={24} value={code} onChange={(event) => setCode(event.target.value)}
              className={input} />
          </label>
          <button className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50" disabled={busy || !code.trim()}>
            {busy ? "Opening…" : "Open document"}
          </button>
        </form> :
        <div className="grid items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <section className="space-y-3">
            <label className="block">Your full name
              <input maxLength={120} value={name} onChange={(event) => setName(event.target.value)} className={input} />
            </label>
            <p>Draw your signature</p>
            <canvas ref={drawing} width={420} height={130} aria-label="Draw your signature here"
              className="block w-full touch-none rounded border border-slate-400 bg-white"
              onPointerDown={draw} onPointerMove={draw} onPointerUp={() => { lastPoint.current = null; }}
              onPointerCancel={() => { lastPoint.current = null; }} onLostPointerCapture={() => { lastPoint.current = null; }} />
            <div className="flex gap-2">
              <button className={button} disabled={!hasInk || busy} onClick={() => {
                setSignature(drawing.current.toDataURL("image/png"));
                setPlacement(null);
              }}>Use signature</button>
              <button className={button} disabled={busy} onClick={() => {
                const canvas = drawing.current;
                canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
                setHasInk(false); setSignature(""); setPlacement(null);
              }}>Clear</button>
            </div>
            {signature && <p>Tap the page to place your signature. Drag it to adjust its position.</p>}
            <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
              I intend to electronically sign this document.</label>
            <button className={button} disabled={busy || !name.trim() || !confirmed || !placement || !signature}
              onClick={() => void run(async () => {
                const response = await send("sign", { name, confirmed, signature, placement, version });
                setCompleted((await response.json()).completed === true);
              })}>Save signature</button>
            <button className={button + " ml-2"} disabled={busy} onClick={() => void run(loadDocument)}>Reload PDF</button>
          </section>
          <section>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <button className={button} disabled={pageIndex === 0 || busy} onClick={() => { setPageSize(null); setPageIndex(pageIndex - 1); }}>Previous</button>
              <span>Page {pageIndex + 1} of {document.numPages}</span>
              <button className={button} disabled={pageIndex + 1 === document.numPages || busy}
                onClick={() => { setPageSize(null); setPageIndex(pageIndex + 1); }}>Next</button>
              {signature && pageSize && <button className={button} disabled={busy} onClick={() => setPlacement(librarySignaturePlacement({
                ...pageSize, pageIndex, x: 0.5, y: 0.8,
              }))}>Place with keyboard</button>}
            </div>
            <div className="relative w-full border border-slate-300 bg-white">
              <canvas ref={preview} className="block w-full" aria-label={`Document page ${pageIndex + 1}`} onClick={(event) => place(event)} />
              {visiblePlacement && <button type="button" aria-label="Move signature with arrow keys"
                className="absolute touch-none cursor-move border border-amber-600 bg-amber-100/40"
                style={{ left: `${placement.x * 100}%`, top: `${placement.y * 100}%`,
                  width: `${placement.width * 100}%`, height: `${placement.height * 100}%` }}
                onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
                onPointerMove={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) place(event, placement.width / 2, placement.height / 2);
                }}
                onKeyDown={(event) => {
                  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
                  const direction = directions[event.key];
                  if (!direction || busy) return;
                  event.preventDefault();
                  setPlacement(librarySignaturePlacement({ ...placement,
                    x: placement.x + direction[0] / 200, y: placement.y + direction[1] / 200 }));
                }}>
                {/* The other half is reserved for the attestation printed by the signer. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img alt="" src={signature} draggable={false} className="pointer-events-none h-full w-[49%] object-contain" />
              </button>}
            </div>
          </section>
        </div>}
    </div>
  </main>;
}
