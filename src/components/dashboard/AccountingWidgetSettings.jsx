"use client";
import SiteSelect from "@/components/ui/Selector";
import { useEffect, useRef, useState } from "react";
import { CHARTS, DIMENSIONS, MEASURES, OPERATIONS, PERIODS } from "@/lib/qbo/dashboard-catalog";
import { QBO_TRANSACTION_ENTITY_TYPES } from "@/lib/qbo/constants";

function Choice({ label, value, options, onChange }) {
  return (
    <label>
      {label}
      <SiteSelect aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(options).map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </SiteSelect>
    </label>
  );
}
export default function AccountingWidgetSettings({ widget, onSave, onClose }) {
  const [draft, setDraft] = useState(widget);
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    node.showModal?.();
    return () => node.close?.();
  }, []);
  const change = (key, value) => setDraft((old) => ({ ...old, [key]: value }));
  function chart(value) {
    setDraft((old) => {
      const next = { ...old, chart: value };
      if (value === "calendar")
        Object.assign(next, { dimension: "day", first: "count", second: "", period: "90" });
      if (value === "box") Object.assign(next, { dimension: "month", first: "amount", second: "" });
      if (value === "control") Object.assign(next, { dimension: "week", first: "count", second: "" });
      if (value === "variance") Object.assign(next, { dimension: "month", first: "margin", second: "" });
      if (value === "schedule")
        Object.assign(next, {
          dimension: "due",
          first: "receivables",
          entity: "Invoice",
          second: "",
          period: "all",
        });
      if (value === "network") Object.assign(next, { dimension: "entity", first: "count", second: "" });
      if (value === "aging")
        Object.assign(next, {
          dimension: "aging",
          period: "all",
          first: "receivables",
          second: "",
          entity: "Invoice",
        });
      if (value === "histogram") Object.assign(next, { dimension: "amountBand", first: "count", second: "" });
      if (["gauge", "bullet"].includes(value) && !next.target) next.target = 100;
      if (["scatter", "bubble"].includes(value) && !next.second) next.second = "count";
      return next;
    });
  }
  return (
    <dialog ref={dialog} onCancel={onClose} aria-label="Widget settings" className="accounting-config">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(draft);
        }}
      >
        <header>
          <h3>Widget settings</h3>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </header>
        <label>
          Title
          <input
            required
            maxLength={90}
            value={draft.title}
            onChange={(e) => change("title", e.target.value)}
          />
        </label>
        {draft.source === "analytics" && (
          <>
            <Choice label="Visualization" value={draft.chart} options={CHARTS} onChange={chart} />
            <Choice
              label="Group by"
              value={draft.dimension}
              options={DIMENSIONS}
              onChange={(v) => change("dimension", v)}
            />
            <Choice
              label="First measure"
              value={draft.first}
              options={MEASURES}
              onChange={(v) => change("first", v)}
            />
            <Choice
              label="Second measure"
              value={draft.second}
              options={{ "": "None", ...MEASURES }}
              onChange={(v) => change("second", v)}
            />
            {["formula", "waterfall"].includes(draft.chart) && (
              <Choice
                label="Calculation"
                value={draft.operation}
                options={OPERATIONS}
                onChange={(v) => change("operation", v)}
              />
            )}
            {["bullet", "gauge"].includes(draft.chart) && (
              <label>
                Target
                <input
                  type="number"
                  required
                  min=".01"
                  step="any"
                  value={draft.target}
                  onChange={(e) => change("target", Number(e.target.value))}
                />
              </label>
            )}
            <Choice
              label="Reporting window"
              value={draft.period}
              options={{ global: "Use dashboard period", ...PERIODS }}
              onChange={(v) => change("period", v)}
            />
            <Choice
              label="Document type"
              value={draft.entity}
              options={{
                global: "Use dashboard document filter",
                "": "All document types",
                ...Object.fromEntries(QBO_TRANSACTION_ENTITY_TYPES.map((v) => [v, v])),
              }}
              onChange={(v) => change("entity", v)}
            />
            <Choice
              label="Currency source"
              value={draft.currency === "global" ? "global" : "custom"}
              options={{ global: "Use dashboard currency", custom: "Choose currency" }}
              onChange={(v) => change("currency", v === "global" ? "global" : "USD")}
            />
            {draft.currency !== "global" && (
              <label>
                Currency code
                <input
                  required
                  pattern="[A-Z]{3}"
                  maxLength={3}
                  value={draft.currency}
                  onChange={(e) => change("currency", e.target.value.toUpperCase())}
                />
              </label>
            )}
          </>
        )}
        <label>
          Width
          <SiteSelect aria-label="Width" value={draft.width} onChange={(e) => change("width", Number(e.target.value))}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n} column{n === 1 ? "" : "s"}
              </option>
            ))}
          </SiteSelect>
        </label>
        <label>
          Height
          <SiteSelect aria-label="Height" value={draft.height} onChange={(e) => change("height", Number(e.target.value))}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} row{n === 1 ? "" : "s"}
              </option>
            ))}
          </SiteSelect>
        </label>
        <button
          className="accounting-primary"
          disabled={
            !draft.title.trim() ||
            (draft.second && draft.second === draft.first) ||
            (draft.source === "analytics" &&
              draft.chart === "formula" &&
              draft.operation !== "single" &&
              !draft.second)
          }
        >
          Apply settings
        </button>
      </form>
    </dialog>
  );
}
