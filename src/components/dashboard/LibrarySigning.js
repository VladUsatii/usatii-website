"use client";

import { createElement, useCallback, useMemo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, PenLine, Save, Sparkles, Type, X } from "lucide-react";
import DocumentViewport from "@/components/files/DocumentViewport";
import FilePreviewNavigation, { fileArrowDirection } from "@/components/files/FilePreviewNavigation";
import { PdfPages, SignatureDialog } from "./CustomerPdfEditor";

import { librarySignaturePlacement } from "@/lib/library-signature-placement";
import { sizeLibraryTextBox } from "@/lib/library-pdf-text";

import LibraryAgreementResearch from "./LibraryAgreementResearch";

const signaturesUrl = "/api/dashboard/library/signatures";
const button = "inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50";

async function request(url, method = "GET", body) {
  const response = await fetch(url, {
    method, cache: "no-store",
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to complete the Library request.");
  return data;
}

function SignatureImage({ value, label }) {
  // Signature previews use local PNG data URLs.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={value} alt={label} className="max-h-16 max-w-48 object-contain" />;
}

const wordTags = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em", "u", "s", "sup", "sub", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "br"]);

function WordPreview({ html }) {
  const content = useMemo(() => {
    // A template parses inertly. Rebuild supported elements without copying document attributes.
    const template = window.document.createElement("template");
    template.innerHTML = html;
    function render(node, key) {
      if (node.nodeType === 3) return node.textContent;
      const tag = node.localName;
      if (tag === "img") {
        const src = node.getAttribute("src") || "";
        return /^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(src)
          ? createElement("img", { key, src, alt: node.getAttribute("alt") || "Document image", className: "my-2 max-h-56 max-w-full object-contain" })
          : null;
      }
      const children = Array.from(node.childNodes, render);
      return createElement(wordTags.has(tag) ? tag : "span", { key }, tag === "br" ? undefined : children);
    }
    return Array.from(template.content.childNodes, render);
  }, [html]);
  return <div className="break-words text-sm leading-relaxed [&_h1]:text-xl [&_h2]:text-lg [&_li]:ml-5 [&_ol]:list-decimal [&_p]:mb-3 [&_td]:border [&_td]:p-2 [&_th]:border [&_th]:p-2 [&_ul]:list-disc">{content}</div>;
}

export default function LibrarySigning({ file, onClose, onSaved, signatureClipboard, textBoxClipboard, fileIndex = -1, fileCount = 0, onStep, previewLocationKey, agreementResearch = false }) {
  const endpoint = file && `/api/dashboard/library/files/${encodeURIComponent(file.id)}/sign`;
  const dialog = useRef(null);
  const [researchOpen, setResearchOpen] = useState(true);
  const previewScroll = useRef(null);
  const scrollKey = file && previewLocationKey ? `${previewLocationKey}:scroll:${file.id}` : null;
  const restoreScroll = useCallback(() => {
    if (!scrollKey || !previewScroll.current) return;
    try {
      previewScroll.current.scrollTop = Number(window.sessionStorage.getItem(scrollKey)) || 0;
    } catch {}
  }, [scrollKey]);

  function rememberScroll(event) {
    if (!scrollKey) return;
    try { window.sessionStorage.setItem(scrollKey, String(event.currentTarget.scrollTop)); } catch {}
  }
  const [hasCopiedSignature, setHasCopiedSignature] = useState(() => Boolean(signatureClipboard?.current));
  const [document, setDocument] = useState(null);
  const [saved, setSaved] = useState(null);
  const [pad, setPad] = useState(false);
  const [editingSignature, setEditingSignature] = useState(null);
  const [account, setAccount] = useState("");
  const [targetField, setTargetField] = useState(null);
  const [placements, setPlacements] = useState([]);
  const [textBoxes, setTextBoxes] = useState([]);
  const [textFontSize, setTextFontSize] = useState(12);
  const [selectedTextId, setSelectedTextId] = useState(null);
  const [copiedText, setCopiedText] = useState(() => textBoxClipboard?.current ?? null);
  const [selectedIds, setSelectedIds] = useState([]);
  const pastePage = useRef(null);
  function selectOne(id) {
    setSelectedIds([]);
    pastePage.current = null;
    setSelectedTextId(id);
  }
  function selectRegion(ids, page) {
    setSelectedIds(ids);
    setSelectedTextId(null);
    pastePage.current = page;
  }
  const selectedText = textBoxes.find((box) => box.id === selectedTextId);
  const [placementTool, setPlacementTool] = useState(null);
  const placingText = placementTool === "text";
  const selectedRectangle = selectedText?.type === "rectangle" ? selectedText : null;
  const selectedTextBox = selectedText && !["rectangle", "checkmark"].includes(selectedText.type) ? selectedText : null;
  const currentFontSize = !placingText && selectedTextBox ? selectedTextBox.fontSize : textFontSize;
  const [fieldValues, setFieldValues] = useState(() => Object.create(null));
  const hasFieldChanges = Object.keys(fieldValues).length > 0;
  const hasChanges = Boolean(placements.length || textBoxes.length || hasFieldChanges);
  const hasText = hasFieldChanges || textBoxes.some((box) => ["rectangle", "checkmark"].includes(box.type) || box.value.trim());

  function changeField(name, value, original) {
    setFieldValues((current) => {
      const next = Object.assign(Object.create(null), current);
      const unchanged = Array.isArray(value) && Array.isArray(original)
        ? value.length === original.length && value.every((entry, index) => entry === original[index])
        : value === original;
      if (unchanged) delete next[name];
      else next[name] = value;
      return next;
    });
  }
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [signatureError, setSignatureError] = useState("");
  const close = useCallback(() => {
    if (busy) return;
    if (pad) { setEditingSignature(null); return setPad(false); }
    if (targetField) return setTargetField(null);
    if (!hasChanges || window.confirm("Discard your unsaved changes?")) onClose();
  }, [busy, onClose, pad, targetField, hasChanges]);

  useEffect(() => {
    let cancelled = false;
    if (endpoint) request(endpoint).then((data) => { if (!cancelled) setDocument(data); })
      .catch((cause) => { if (!cancelled) setError(cause.message); });
    return () => { cancelled = true; };
  }, [endpoint]);

  useEffect(() => {
    if (document?.format === "docx") restoreScroll();
  }, [document, restoreScroll]);

  const canSign = Boolean(document && (document.format === "pdf" || document.canSign !== false));
  const needsSavedSignatures = !file || canSign;
  useEffect(() => {
    if (!needsSavedSignatures) return;
    let cancelled = false;
    request(signaturesUrl).then((data) => { if (!cancelled) setSaved(data); })
      .catch((cause) => { if (!cancelled) setSignatureError(cause.message); });
    return () => { cancelled = true; };
  }, [needsSavedSignatures]);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  async function updateSavedSignature(method, body) {
    setPad(false);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await request(signaturesUrl, method, body);
      setSaved(await request(signaturesUrl));
      setEditingSignature(null);
      setMessage(method === "DELETE" ? "Signature removed." : "Signature saved.");
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  function updatePlacements(value) {
    setPlacements(value);
    setConfirmed(false);
  }

  function select(signature) {
    if (targetField) {
      if (placements.length >= 20) return setError("Save these 20 signatures before adding more.");
      const { id: signatureFieldId, ...position } = targetField;
      updatePlacements((current) => [...current, { ...signature, ...(signatureFieldId ? librarySignaturePlacement({}, position) : librarySignaturePlacement(position)), libraryStamp: true, signatureFieldId, id: crypto.randomUUID() }]);
      setTargetField(null);
    } else if (document?.format === "docx") {
      updatePlacements([{ ...signature, id: crypto.randomUUID() }]);
    }
  }

  function copySignature(signature) {
    if (!signatureClipboard || !signature) return;
    const { type = "drawn-signature", value, signatureId, signatureVersion } = signature;
    signatureClipboard.current = { type, value, signatureId, signatureVersion };
    setHasCopiedSignature(true);
    setMessage("Signature copied. Paste it in this document or another Library file.");
  }

  function pasteSignature() {
    const signature = signatureClipboard?.current;
    if (!signature || !canSign || busy || (document.format === "pdf" && !targetField)) return;
    setMessage("");
    select(signature);
  }

  function step(direction) {
    if (busy || pad || targetField || fileIndex + direction < 0 || fileIndex + direction >= fileCount) return;
    if (!hasChanges || window.confirm("Discard your unsaved changes?")) onStep?.(direction);
  }

  function handleKeys(event) {
    if (busy || pad || event.target.closest?.("[data-agreement-research]")) return;
    const editing = event.target.closest?.("input, textarea, select, [contenteditable], [role=combobox], [role=listbox]");
    if (!editing && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const key = event.key.toLowerCase();
      if (key === "c" && (selectedText || selectedIds.length) && !targetField && !window.getSelection()?.toString()) {
        event.preventDefault();
        copyTextBox();
        return;
      }
      if (key === "v" && copiedText && document?.format === "pdf" && !targetField) {
        event.preventDefault();
        pasteTextBox();
        return;
      }
      if (key === "c" && !window.getSelection()?.toString() && !targetField && placements.length) {
        event.preventDefault();
        copySignature(placements.at(-1));
      }
      if (key === "v" && document && signatureClipboard?.current) {
        event.preventDefault();
        pasteSignature();
      }
      return;
    }
    const direction = !targetField && fileArrowDirection(event);
    if (direction && fileIndex >= 0 && fileCount > 1) { event.preventDefault(); step(direction); }
  }

  function updateBox(id, changes) {
    setTextBoxes((current) => current.map((box) => {
      if (box.id !== id) return box;
      const next = { ...box, ...changes };
      return !["rectangle", "checkmark"].includes(box.type) && ("value" in changes || ("fontSize" in changes && !("width" in changes)))
        ? sizeLibraryTextBox(next) : next;
    }));
  }

  function changeTextSize(value) {
    if (!Number.isFinite(Number(value)) || value === "") return;
    const fontSize = Math.max(7, Math.min(144, Number(value)));
    setTextFontSize(fontSize);
    if (selectedTextBox && !placingText) {
      updateBox(selectedTextBox.id, { fontSize });
    }
  }

  function placeOnPage(position) {
    if (placementTool === "signature") {
      setPlacementTool(null);
      setTargetField({ ...position, label: "Signature" });
      return;
    }
    const id = crypto.randomUUID();
    const box = placementTool === "checkmark"
      ? { type: "checkmark", width: 0.02, height: 0.015, x: Math.max(0, Math.min(position.x - 0.01, 0.98)), y: Math.max(0, Math.min(position.y - 0.0075, 0.985)) }
      : placementTool === "rectangle"
      ? { type: "rectangle", color: "#ffffff", width: 0.16, height: 0.02 }
      : sizeLibraryTextBox({ ...position, value: "", fontSize: textFontSize });
    if (box.value === "") {
      box.x = Math.min(position.x, 1 - box.width);
      box.y = Math.min(position.y, 1 - box.height);
    }
    setTextBoxes((current) => [...current, { ...position, ...box, id }]);
    selectOne(id);
    setPlacementTool(null);
  }

  function duplicateTextBox(source, changes) {
    if (textBoxes.length >= 100) {
      setError("Save these 100 text boxes before adding more.");
      return null;
    }
    const id = crypto.randomUUID();
    setTextBoxes((current) => current.length >= 100 ? current : [...current, { ...source, ...changes, id }]);
    selectOne(id);
    setPlacementTool(null);
    return id;
  }

  function copyTextBox() {
    const boxes = selectedText ? [selectedText] : textBoxes.filter(item => selectedIds.includes(item.id));
    const stamps = placements.filter(item => selectedIds.includes(item.id));
    if (!boxes.length && !stamps.length) return;
    const copy = { box: boxes[0], boxes, stamps, fileId: file.id, page: pastePage.current };
    if (textBoxClipboard) textBoxClipboard.current = copy;
    setCopiedText(copy);
  }

  function pasteTextBox() {
    if (!copiedText) return;
    const { box, fileId } = copiedText;
    const boxes = copiedText.boxes || [box];
    const stamps = copiedText.stamps || [];
    if (textBoxes.length + boxes.length > 100 || placements.length + stamps.length > 20) {
      setError("This group exceeds the page editor’s limit of 100 annotations or 20 signatures per document.");
      return;
    }
    if (stamps.length && !canSign) return;
    const first = boxes[0] || stamps[0];
    const destination = pastePage.current || selectedText;
    const pageIndex = destination?.pageIndex ?? (fileId === file.id ? first.pageIndex : 0);
    const items = [...boxes, ...stamps];
    const offset = (axis, size) => {
      const min = Math.min(...items.map(item => item[axis]));
      const max = Math.max(...items.map(item => item[axis] + item[size]));
      const desired = (selectedText ? selectedText[axis] - first[axis] : 0) + (max + 0.02 <= 1 ? 0.02 : -0.02);
      return Math.max(-min, Math.min(1 - max, desired));
    };
    const dx = offset("x", "width"), dy = offset("y", "height");
    function clone(item) {
      const next = { ...item, id: crypto.randomUUID(), pageIndex, x: item.x + dx, y: item.y + dy };
      if (destination?.pageWidth) {
        next.pageWidth = destination.pageWidth;
        next.pageHeight = destination.pageHeight;
      }
      return next;
    }
    const newBoxes = boxes.map(clone);
    const newStamps = stamps.map(stamp => { const next = clone(stamp); delete next.signatureFieldId; return next; });
    setTextBoxes(current => [...current, ...newBoxes]);
    if (newStamps.length) updatePlacements(current => [...current, ...newStamps]);
    if (newBoxes.length === 1 && !newStamps.length) selectOne(newBoxes[0].id);
    else selectRegion([...newBoxes, ...newStamps].map(item => item.id), { ...destination, pageIndex });
    setPlacementTool(null);
  }

  async function saveChanges() {
    const isPdf = document.format === "pdf";
    const hasSignatures = placements.length > 0;
    if (busy || (!hasSignatures && !hasText) || (!isPdf && !confirmed)) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await request(endpoint, "POST", {
        version: document.version,
        ...(hasSignatures ? {
          confirmed: isPdf || confirmed,
          placements: placements.map(({ id, ...placement }) => {
            if (!placement.signatureId) return placement;
            const { value, ...reference } = placement;
            return reference;
          }),
        } : { action: "save_text" }),
        ...(isPdf && {
          formFields: Object.entries(fieldValues).map(([name, value]) => ({ name, value })),
          textBoxes: textBoxes.filter((box) => ["rectangle", "checkmark"].includes(box.type) || box.value.trim()).map(({ id, ...box }) => box),
        }),
      });
      const filled = new Set(result.filledFields);
      setDocument((current) => ({ ...current, version: result.version, canSign: result.canSign ?? current.canSign, fields: current.fields?.filter((field) => !filled.has(field.id)) }));
      setPlacements([]);
      setConfirmed(false);
      setTextBoxes([]);
      selectOne(null);
      setFieldValues(Object.create(null));
      setSelectedTextId(null);
      setPlacementTool(null);
      setMessage(isPdf ? "PDF changes saved in place." : "Signed document saved in place.");
      onSaved?.();
      if (document.format === "docx") {
        try { setDocument(await request(endpoint)); }
        catch (cause) { setError(`Signed document saved. Could not refresh the preview. ${cause.message}`); }
      }
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  const ownerKey = account || saved?.ownerKey;
  const signatureCounts = new Map();
  const signatureOptions = saved?.signatures.map((signature) => {
    const number = (signatureCounts.get(signature.ownerKey) || 0) + 1;
    signatureCounts.set(signature.ownerKey, number);
    return { ...signature, title: `${signature.label} · Signature ${number}` };
  }) || [];
  const usableSignatures = signatureOptions.filter((signature) => signature.image);
  function chooseSavedSignature(signature) {
    select({ type: "drawn-signature", value: signature.image, signatureId: signature.id, signatureVersion: signature.version });
  }

  const canResearch = agreementResearch && document?.format === "pdf" && Boolean(document.version);
  const availableFields = document?.fields?.filter((field) => !placements.some((stamp) => stamp.signatureFieldId === field.id));

  return createPortal(
    <dialog ref={dialog} onKeyDown={handleKeys} onCancel={(event) => { event.preventDefault(); close(); }}
      aria-label={file ? `Preview ${file.name}` : "Saved signatures"}
      className={`fixed inset-0 m-auto max-h-[96dvh] w-[calc(100%_-_1.5rem)] flex-col overflow-hidden rounded-xl bg-white text-slate-950 shadow-2xl backdrop:bg-slate-950/50 open:flex ${file ? "h-[96dvh] max-w-none" : "max-w-xl"}`}>
        <div className="contents" inert={Boolean(targetField || pad)}>
        <header className="flex flex-wrap items-center gap-3 border-b border-slate-200 p-4">
          <h2 aria-live="polite" className="min-w-0 flex-1 truncate text-lg font-semibold">{file?.name || "Saved signatures"}</h2>
          {file && <>
            <FilePreviewNavigation index={fileIndex} count={fileCount} onStep={step}/>
            {document?.format === "pdf" && <>
              <button type="button" className={button} aria-pressed={placementTool === "signature"} disabled={busy || placements.length >= 20}
                onClick={() => setPlacementTool(placementTool === "signature" ? null : "signature")}><PenLine className="h-4 w-4" /> Add signature</button>
              <button type="button" className={button} aria-pressed={placingText} disabled={busy || textBoxes.length >= 100}
                onClick={() => setPlacementTool(placingText ? null : "text")}><Type className="h-4 w-4" /> Add text</button>
              <div className="inline-flex items-center gap-1" role="group" aria-label="Text size">
                <button type="button" className={button} aria-label="Decrease text size" disabled={busy || currentFontSize <= 7}
                  onClick={() => changeTextSize(currentFontSize - 1)}>A−</button>
                <label className="inline-flex items-center gap-1 text-sm">
                  <span className="sr-only">Font size</span>
                  <input type="number" aria-label="Font size" min="7" max="144" step="1" value={currentFontSize} disabled={busy}
                    onChange={(event) => changeTextSize(event.target.value)}
                    className="w-16 rounded border border-slate-300 px-2 py-2 text-center" />
                  pt
                </label>
                <button type="button" className={button} aria-label="Increase text size" disabled={busy || currentFontSize >= 144}
                  onClick={() => changeTextSize(currentFontSize + 1)}>A+</button>
              </div>
              <button type="button" className={button} aria-pressed={placementTool === "rectangle"} disabled={busy || textBoxes.length >= 100}
                onClick={() => setPlacementTool(placementTool === "rectangle" ? null : "rectangle")}>Add rectangle</button>
              <button type="button" className={button} aria-pressed={placementTool === "checkmark"} disabled={busy || textBoxes.length >= 100}
                onClick={() => setPlacementTool(placementTool === "checkmark" ? null : "checkmark")}><Check className="h-4 w-4" /> Add checkmark</button>
              {selectedRectangle && <label className="inline-flex items-center gap-2 text-sm">
                Rectangle color
                <input type="color" aria-label="Rectangle RGB color" value={selectedRectangle.color} disabled={busy}
                  onChange={(event) => updateBox(selectedRectangle.id, { color: event.target.value })} />
              </label>}
              <button type="button" className={button} disabled={busy || (!selectedText && !selectedIds.length)}
                onClick={copyTextBox}>{selectedIds.length ? `Copy selection (${selectedIds.length})` : selectedRectangle ? "Copy rectangle" : selectedText?.type === "checkmark" ? "Copy checkmark" : "Copy text box"}</button>
              <button type="button" className={button} disabled={busy || !copiedText || textBoxes.length >= 100}
                onClick={pasteTextBox}>{copiedText?.stamps?.length || copiedText?.boxes?.length > 1 ? "Paste selection" : copiedText?.box?.type === "rectangle" ? "Paste rectangle" : copiedText?.box?.type === "checkmark" ? "Paste checkmark" : "Paste text box"}</button>
              <button type="button" className={button} disabled={busy || (!hasText && !placements.length)}
                title="By clicking, you attest that if you signed this document, you are authorized to use the selected signature."
                onClick={saveChanges}>{busy ? "Saving…" : "Save changes"}</button>
            </>}
            {canSign && placements.length > 0 && <button type="button" className={button} disabled={busy} onClick={() => copySignature(placements.at(-1))}>Copy signature</button>}
            {canSign && document.format === "docx" && <>
            <button type="button" className={button} disabled={busy || !hasCopiedSignature} onClick={pasteSignature}>Paste signature</button>
            <button type="button" className={button} disabled={busy} onClick={() => setPad(true)}><PenLine className="h-4 w-4" /> Add signature</button>
            {saved?.signatures.length > 0 && <select aria-label="Use saved signature" className={button} disabled={busy} value="" onChange={(event) => {
              const signature = saved.signatures.find((item) => item.id === event.target.value);
              if (signature) chooseSavedSignature(signature);
            }}>
              <option value="">Use saved signature</option>
              {usableSignatures.map((signature) => <option key={signature.id} value={signature.id}>{signature.title}</option>)}
            </select>}
            </>}
          </>}
          {canResearch && <button type="button" className={button} aria-pressed={researchOpen} onClick={() => setResearchOpen(!researchOpen)}>
            <Sparkles className="size-4" /> Research
          </button>}
          <button type="button" autoFocus className={button} disabled={busy} onClick={close} aria-label="Close preview"><X className="h-4 w-4" /></button>
        </header>
        {error && <p role="alert" className="bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        {signatureError && <p role="alert" className="bg-rose-50 p-3 text-sm text-rose-800">{signatureError}</p>}
        {message && <p role="status" className="bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}
        {file ? <>
          {placementTool && <p role="status" className="border-b border-slate-200 px-4 py-2 text-sm">Click the page to place {placingText ? "a text box" : placementTool === "signature" ? "a signature" : placementTool === "checkmark" ? "a checkmark" : "a rectangle"}.</p>}
          {document?.format === "docx" && !canSign && <p className="border-b border-slate-200 px-4 py-2 text-sm text-slate-600">No unsigned signature fields detected.</p>}
          {canSign && document.format === "pdf" && availableFields?.length > 0 && <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm">Select a highlighted signature field, or use Add signature to place one on the page.</p>}
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div className={`min-h-0 min-w-0 flex-1 ${canResearch && researchOpen ? "hidden md:block" : ""}`}>
          <DocumentViewport key={file.id} scrollRef={previewScroll} onScroll={rememberScroll} pages={document?.format === "pdf"}>
            {document?.format === "pdf" && <PdfPages
              fillWidth
              url={`${endpoint}?version=${document.version}`}
              annotations={placements}
              onReady={restoreScroll}
              setAnnotations={updatePlacements}
              previewAnnotations={updatePlacements}
              commitAnnotationPreview={() => {}}
              onCopySignature={copySignature}
              librarySignatureDisabled={busy}
              tool={busy ? null : placementTool}
              onPlaced={placeOnPage}
              keyboardPlacement={placementTool === "signature"}
              libraryText={textBoxes}
              libraryFieldValues={fieldValues}
              onLibraryFieldChange={changeField}
              libraryTextDisabled={busy}
              selectedLibraryTextId={selectedTextId}
              selectLibraryText={selectOne} selectedIds={selectedIds} selectRegion={selectRegion}
              duplicateLibraryText={duplicateTextBox}
              updateLibraryText={updateBox}
              removeLibraryText={(id) => setTextBoxes((current) => current.filter((box) => box.id !== id))}
              signatureFields={busy || placementTool ? [] : availableFields}
              onSignatureFieldClick={(field) => {
                if (placements.length >= 20) return setError("Save these 20 signatures before adding more.");
                setTargetField(field);
              }}
            />}
            {document?.format === "docx" && <div className="mx-auto my-5 w-[calc(100%-3rem)] space-y-5 bg-white p-8 shadow">
              {canSign && <p className="text-sm text-slate-600">A blank signature line was detected. The stamp is added at the end of the Word document.</p>}
              <WordPreview html={document.html} />
              {placements[0] && <div className="flex items-center gap-4"><SignatureImage value={placements[0].value} label="Pending signature" /><button type="button" className={button} onClick={() => updatePlacements([])}>Remove stamp</button></div>}
            </div>}
            {!document && !error && <p className="p-8 text-center text-sm">Loading document…</p>}
          </DocumentViewport>
          </div>
          {canResearch && <LibraryAgreementResearch key={document.version} fileId={file.id} version={document.version} open={researchOpen} onClose={() => setResearchOpen(false)} />}
          </div>
          {canSign && document.format === "docx" && <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 p-4">
            <label className="flex flex-1 items-center gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={!placements.length || busy} /> I attest that I intend to sign this document and am authorized to use the selected signature.</label>
            <button type="button" disabled={!confirmed || !placements.length || busy} onClick={saveChanges} className={`${button} border-amber-300 bg-amber-100`}><Save className="h-4 w-4" /> {busy ? "Saving…" : "Save signed document"}</button>
          </footer>}
        </> : <div className="min-h-0 space-y-4 overflow-auto p-5">
          {saved && <>
            <label className="block text-sm font-semibold">
              Signature account
              <select className="mt-1 block w-full rounded-lg border border-slate-300 p-2 font-normal" value={ownerKey} onChange={(event) => setAccount(event.target.value)} disabled={busy}>
                {saved.accounts.map((entry) => <option key={entry.ownerKey} value={entry.ownerKey}>{entry.label}{entry.ownerKey === saved.ownerKey ? " (you)" : ""}</option>)}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={busy} onClick={() => { setEditingSignature(null); setPad("type"); }}>Type signature</button>
              <button type="button" className={button} disabled={busy} onClick={() => { setEditingSignature(null); setPad("draw"); }}>Draw signature</button>
              <button type="button" className={button} disabled={busy} onClick={() => updateSavedSignature("POST", { ownerKey })}>Add blank profile</button>
            </div>
          </>}
          <ul className="divide-y divide-slate-100">
            {signatureOptions.map((signature) => <li key={signature.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="text-sm">{signature.title}</span>
              {signature.image ? <SignatureImage value={signature.image} label={signature.title} /> : <span className="text-sm text-slate-500">No signature added</span>}
              <button type="button" className={button} disabled={busy} aria-label={`Edit ${signature.title}`} onClick={() => { setEditingSignature(signature); setPad("draw"); }}>Edit signature</button>
              <button type="button" className={button} disabled={busy || !signature.image} aria-label={`Copy ${signature.title}`} onClick={() => copySignature({
                value: signature.image, signatureId: signature.id, signatureVersion: signature.version,
              })}>Copy</button>
              <button type="button" className={button} disabled={busy} aria-label={`Remove ${signature.title}`} onClick={() => {
                if (window.confirm(`Remove ${signature.title}?`)) updateSavedSignature("DELETE", { id: signature.id });
              }}>Remove</button>
            </li>)}
          </ul>
          {saved && !signatureOptions.length && <p className="text-sm text-slate-600">No saved signatures yet.</p>}
        </div>}
        </div>
        {targetField && !pad && <div className="absolute inset-0 z-[225] grid place-items-center bg-slate-950/50 p-4">
          <div role="group" aria-label="Choose a signature" className="max-h-full w-full max-w-md overflow-auto rounded-xl bg-white p-5 shadow-xl">
            <h3 className="text-lg font-semibold">Choose a signature</h3>
            <p className="mb-4 break-words text-sm text-slate-600">{targetField.label} · Page {targetField.pageIndex + 1}</p>
            <ul className="mb-4 space-y-2">
              {usableSignatures.map((signature, index) => <li key={signature.id}>
                <button type="button" autoFocus={index === 0} className={`${button} w-full justify-between`} onClick={() => chooseSavedSignature(signature)}>
                  <span>{signature.title}</span><SignatureImage value={signature.image} label="" />
                </button>
              </li>)}
            </ul>
            <div className="flex flex-wrap gap-2">
              {hasCopiedSignature && <button type="button" className={button} onClick={pasteSignature}>Paste signature</button>}
              <button type="button" className={button} autoFocus={!signatureOptions.length} onClick={() => setPad("type")}>Type signature</button>
              <button type="button" className={button} onClick={() => setPad("draw")}>Draw signature</button>
              <button type="button" className={button} onClick={() => setTargetField(null)}>Cancel</button>
            </div>
          </div>
        </div>}
        {pad && <SignatureDialog initialMode={pad === "type" ? "type" : "draw"} saveLabel={file ? "Use signature" : "Save signature"} overlayClass="z-[230]" onClose={() => { setEditingSignature(null); setPad(false); }} onAdd={(signature) => {
          setPad(false);
          if (file) select(signature);
          else if (editingSignature) updateSavedSignature("PATCH", { id: editingSignature.id, version: editingSignature.version, value: signature.value });
          else updateSavedSignature("POST", { value: signature.value, ownerKey });
        }} />}
    </dialog>, window.document.body);
}
