"use client";
import { decodePhoto } from "@/lib/profile-photo-client";
import { useEffect, useRef, useState } from "react";
import {
  Camera,
  Check,
  Fuel,
  ImagePlus,
  Package,
  Plus,
  Shapes,
  Utensils,
  X,
} from "lucide-react";
import { categories, receiptItems } from "@/lib/reimbursements/model";
import dialog from "./WorkDialogs.module.css";
import css from "./Reimbursements.module.css";

const icons = [Fuel, Utensils, Package, Shapes];
const blank = () => ({ name: "", price: "" });
export function ItemFields({ items, setItems }) {
  function update(index, key, value) {
    setItems(
      items.map((item, i) => (i === index ? { ...item, [key]: value } : item)),
    );
  }
  return (
    <div className={css.stack}>
      {items.map((item, i) => (
        <div key={i} className={css.item}>
          <label className={dialog.field}>
            Item {i + 1}
            <input
              required
              maxLength={160}
              value={item.name}
              placeholder="Water bottles"
              onChange={(e) => update(i, "name", e.target.value)}
            />
          </label>
          <label className={dialog.field}>
            Price ($)
            <input
              required
              type="number"
              inputMode="decimal"
              min=".01"
              max="1000000"
              step=".01"
              value={item.price}
              onChange={(e) => update(i, "price", e.target.value)}
            />
          </label>
          {items.length > 1 && (
            <button
              type="button"
              aria-label={"Remove item " + (i + 1)}
              onClick={() => setItems(items.filter((_, j) => j !== i))}
            >
              <X size={17} />
            </button>
          )}
        </div>
      ))}
      {items.length < 100 && (
        <button
          type="button"
          className={dialog.button}
          onClick={() => setItems([...items, blank()])}
        >
          <Plus size={15} /> Add another item
        </button>
      )}
    </div>
  );
}

async function normalize(file) {
  if (!file || file.size > 32 * 1024 * 1024)
    throw Error("Choose a photo smaller than 32 MB.");
  const image = await decodePhoto(file);
  const scale = Math.min(1, 2400 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.86, 0.72, 0.55]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.length < 2800000) return url;
  }
  throw Error("Try a closer photo of the receipt.");
}

export default function ReimbursementEditor({
  shiftId,
  installer,
  onDone,
  onCancel,
}) {
  const [category, choose] = useState(""),
    [photo, setPhoto] = useState(""),
    [items, setItems] = useState([blank()]),
    [notes, setNotes] = useState("");
  const [error, setError] = useState(""),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  const [id] = useState(() => crypto.randomUUID()),
    camera = useRef(null),
    upload = useRef(null),
    active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function read(file) {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    setStatus("Opening photo…");
    let worker;
    try {
      const image = await normalize(file);
      if (!active.current) return;
      setPhoto(image);
      setItems([blank()]);
      setStatus("Reading your receipt on this device…");
      const { createWorker } = await import("tesseract.js");
      worker = await createWorker("eng", 1, {
        workerPath: "/receipt-ocr/worker.min.js",
        corePath: "/receipt-ocr/core.js",
        langPath: "/receipt-ocr",
        workerBlobURL: false,
      });
      const result = await worker.recognize(image);
      const found = receiptItems(result.data.text);
      if (active.current) {
        if (found.length)
          setItems(
            found.map((line) => ({
              name: line.name,
              price: (line.cents / 100).toFixed(2),
            })),
          );
        setStatus(
          found.length
            ? "Check the items and prices below."
            : "Enter the items you want to claim.",
        );
      }
    } catch (e) {
      if (active.current) {
        setError(
          e.message?.includes("photo")
            ? e.message
            : "Enter your items by hand, or choose another photo.",
        );
        setStatus("");
      }
    } finally {
      if (worker) await worker.terminate();
      if (active.current) setBusy(false);
    }
  }
  async function save(e) {
    e.preventDefault();
    if (busy || !photo) return;
    setBusy(true);
    setError("");
    const claim = {
      id,
      shiftId: String(shiftId),
      category,
      notes,
      photo: photo.split(",")[1],
      items: items.map((i) => ({
        name: i.name.trim(),
        cents: Math.round(Number(i.price) * 100),
      })),
    };
    try {
      const response = await fetch(
        installer
          ? "/api/installers/reimbursements/"
          : "/api/dashboard/time/reimbursements/",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(claim),
        },
      );
      if (!response.ok)
        throw Error(
          (await response.json()).error || "Could not save. Try again.",
        );
      onDone(category);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className={css.editor}>
      <h3>What did you buy?</h3>
      <fieldset disabled={busy} className={css.choices}>
        {categories.map((name, i) => {
          const Icon = icons[i];
          return (
            <button
              key={name}
              className={dialog.button}
              type="button"
              aria-pressed={category === name}
              onClick={() => choose(name)}
            >
              <Icon size={17} />
              {name}
            </button>
          );
        })}
      </fieldset>
      {category === "Miscellaneous" && (
        <small>Staff will review this purchase.</small>
      )}
      {category && (
        <div
          className={css.stack}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void read(e.dataTransfer.files[0]);
          }}
        >
          <h3>Your receipt</h3>
          {photo && (
            <img className={css.preview} src={photo} alt="Your receipt" />
          )}
          <div className={css.buttons}>
            <button
              disabled={busy}
              className={dialog.button}
              type="button"
              onClick={() => camera.current.click()}
            >
              <Camera size={16} /> Take a photo
            </button>
            <button
              disabled={busy}
              className={dialog.button}
              type="button"
              onClick={() => upload.current.click()}
            >
              <ImagePlus size={16} /> Choose a photo
            </button>
          </div>
          <small>Or drop a receipt photo here.</small>
          {[camera, upload].map((ref, i) => (
            <input
              key={i}
              hidden
              ref={ref}
              type="file"
              accept="image/*,.heic,.heif"
              capture={i === 0 ? "environment" : undefined}
              onChange={(e) => {
                const file = e.target.files[0];
                e.target.value = "";
                void read(file);
              }}
            />
          ))}
        </div>
      )}
      {status && <p role="status">{status}</p>}
      {photo && (
        <fieldset disabled={busy} className={css.stack}>
          <ItemFields items={items} setItems={setItems} />
          <label className={dialog.field}>
            Note (optional)
            <textarea
              value={notes}
              maxLength={1000}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      <div className={css.buttons}>
        <button
          type="button"
          className={dialog.button}
          disabled={busy}
          onClick={onCancel}
        >
          Back
        </button>
        {photo && (
          <button className={dialog.primary} disabled={busy}>
            <Check size={16} /> Save reimbursement
          </button>
        )}
      </div>
    </form>
  );
}
