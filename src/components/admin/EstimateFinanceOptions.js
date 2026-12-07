"use client";

import { AdminDisclosure } from "./AdminDisclosure";

import { pricePresentationTitles } from "@/lib/estimate-financing";
import { estimateDiscountTypes } from "@/lib/estimate-discounts";

const field = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";

export function EstimateFinanceOptions({ plans = [], onChange }) {
  function update(index, patch) {
    onChange(plans.map((plan, position) => position === index ? { ...plan, ...patch } : plan));
  }
  return <fieldset className="space-y-3">
    <legend className="font-semibold">Financing options</legend>
    {plans.map((plan, index) => <AdminDisclosure key={plan.id} className="rounded-lg border p-3">
      <summary className="rounded font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600">{plan.name || "New financing option"}</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {[["name", "Name"], ["provider", "Service provider"], ["applicationUrl", "Application URL"], ["merchantFee", "Merchant fee (%)", "number"]].map(([key, label, type]) => (
          <label key={key} className="text-sm">{label}
            <input className={field} type={type || "text"} min="0" step=".01" value={plan[key] ?? ""}
              onChange={(event) => update(index, { [key]: event.target.value })} />
          </label>
        ))}
        <label className="text-sm">Calculation
          <select className={field} value={plan.type || "term"} onChange={(event) => update(index, { type: event.target.value })}>
            <option value="term">Rate and term</option><option value="factor">Monthly payment factor</option>
          </select>
        </label>
        {(plan.type === "factor" ? [["factor", "Monthly factor (%)"]] : [["apr", "APR (%)"], ["months", "Term (months)"]]).map(([key, label]) => (
          <label key={key} className="text-sm">{label}
            <input className={field} type="number" min="0" step={key === "months" ? "1" : ".01"} value={plan[key] ?? ""}
              onChange={(event) => update(index, { [key]: event.target.value })} />
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-1"><input type="checkbox" checked={plan.active !== false} onChange={(event) => update(index, { active: event.target.checked })} />Active</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={plan.filters === true} onChange={(event) => update(index, { filters: event.target.checked })} />Filter financing options</label>
      </div>
      {plan.filters && <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {[["minimum", "Minimum financed amount"], ["maximum", "Maximum financed amount"], ["minimumPayment", "Minimum monthly payment"], ["states", "State codes (comma separated)"]].map(([key, label]) => (
          <label key={key} className="text-sm">{label}
            <input className={field} type={key === "states" ? "text" : "number"} min="0" step=".01" value={plan[key] ?? ""}
              onChange={(event) => update(index, { [key]: event.target.value })} />
          </label>
        ))}
      </div>}
      <button type="button" className="mt-3 rounded-lg border px-3 py-2 text-sm" onClick={() => onChange(plans.filter((_, position) => position !== index))}>Remove option</button>
    </AdminDisclosure>)}
    {plans.length < 100 && <button type="button" className="rounded-lg border px-3 py-2 text-sm"
      onClick={() => onChange([...plans, { id: crypto.randomUUID(), name: "New financing option", active: true, type: "term", months: 120 }])}>Add financing option</button>}
  </fieldset>;
}


export function EstimateDiscountOptions({ options = [], onChange }) {
  const update = (index, patch) => onChange(options.map((option, position) => position === index ? { ...option, ...patch } : option));
  return <fieldset className="space-y-3">
    <legend className="font-semibold">Discounts</legend>
    {options.map((option, index) => <div key={option.id} className="grid items-end gap-2 border-b pb-3 sm:grid-cols-3">
      <label className="text-sm">Discount code
        <input className={field} value={option.code} onChange={(event) => update(index, { code: event.target.value })} />
      </label>
      <label className="text-sm">Description
        <input className={field} value={option.description ?? ""} onChange={(event) => update(index, { description: event.target.value })} />
      </label>
      <label className="text-sm">Discount type
        <select className={field} value={option.type} onChange={(event) => update(index, { type: event.target.value })}>
          {Object.entries(estimateDiscountTypes).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select>
      </label>
      <label className="text-sm">{option.type === "fixed" ? "Amount ($)" : "Percentage (%)"}
        <input className={field} type="number" min="0" step=".01" value={option.value ?? ""} onChange={(event) => update(index, { value: event.target.value })} />
      </label>
      {option.type === "capped" && <label className="text-sm">Maximum amount ($)
        <input className={field} type="number" min="0" step=".01" value={option.limit ?? ""} onChange={(event) => update(index, { limit: event.target.value })} />
      </label>}
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => onChange(options.filter((_, position) => position !== index))}>Remove discount</button>
    </div>)}
    {options.length < 100 && <button type="button" className="rounded-lg border px-3 py-2 text-sm"
      onClick={() => onChange([...options, { id: crypto.randomUUID(), code: "New discount", type: "percent", value: 0 }])}>Add discount</button>}
  </fieldset>;
}


export function EstimatePricePresentation({ value = {}, schedules = [], discounts = [], onChange }) {
  const slides = value.slides ?? [];
  const set = (patch) => onChange({ ...value, ...patch });
  const update = (index, patch) => set({ slides: slides.map((slide, position) => position === index ? { ...slide, ...patch } : slide) });
  function move(index, direction) {
    const next = [...slides];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    set({ slides: next });
  }
  return <fieldset className="space-y-3">
    <legend className="font-semibold">Price presentation</legend>
    <div className="flex flex-wrap gap-4">
      {[["enabled", "Show price presentation"], ["legacy", "Show legacy price comparison"], ["round", "Round displayed payments"], ["promotions", "Allow slide discounts"]].map(([key, label]) => (
        <label key={key} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={value[key] === true}
          onChange={(event) => set({ [key]: event.target.checked })} />{label}</label>
      ))}
    </div>
    {(value.enabled || value.legacy) && <>
      <div className="grid gap-2 sm:grid-cols-3">
        {Object.entries(pricePresentationTitles).map(([key, label]) => (
          <label key={key} className="text-sm">{label} title
            <input className={field} value={value.titles?.[key] ?? label}
              onChange={(event) => set({ titles: { ...value.titles, [key]: event.target.value } })} />
          </label>
        ))}
        {[["minimumFactor", "Minimum payment factor (%)"], ["maximumFactor", "Maximum payment factor (%)"]].map(([key, label]) => (
          <label key={key} className="text-sm">{label}
            <input className={field} type="number" min="0" max="100" step=".01" value={value[key] ?? 0}
              onChange={(event) => set({ [key]: event.target.value })} />
          </label>
        ))}
      </div>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="mb-1 text-sm font-medium">Same-as-cash terms</legend>
        {[6, 12, 18, 24, 36, 48].map((months) => <label key={months} className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={value.sameAsCashMonths?.includes(months) === true} onChange={(event) => set({
            sameAsCashMonths: event.target.checked ? [...(value.sameAsCashMonths ?? []), months] : value.sameAsCashMonths.filter((item) => item !== months),
          })} />{months} months
        </label>)}
      </fieldset>
      <h4 className="font-medium">Pricing slides</h4>
      {slides.map((slide, index) => <div key={slide.id} className="space-y-2 border-b pb-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-sm">Slide title<input className={field} value={slide.title}
            onChange={(event) => update(index, { title: event.target.value })} /></label>
          <label className="text-sm">Payment schedule
            <select className={field} value={slide.scheduleId ?? ""} onChange={(event) => update(index, { scheduleId: event.target.value })}>
              <option value="">Use estimate schedule</option>
              {schedules.map((schedule) => <option key={schedule.id} value={schedule.id}>{schedule.name}</option>)}
            </select>
          </label>
        </div>
        {value.promotions && <div className="flex flex-wrap gap-3">
          {discounts.map((option) => <label key={option.id} className="flex items-center gap-1 text-sm">
            <input type="checkbox" checked={slide.discountIds?.includes(option.id) === true}
              onChange={(event) => update(index, { discountIds: event.target.checked
                ? [...(slide.discountIds ?? []), option.id] : slide.discountIds.filter((id) => id !== option.id) })} />{option.code}
          </label>)}
        </div>}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-1"><input type="checkbox" checked={slide.enabled !== false}
            onChange={(event) => update(index, { enabled: event.target.checked })} />Enabled</label>
          <button type="button" className="rounded border px-2 py-1 disabled:opacity-40" disabled={!index} onClick={() => move(index, -1)}>Move up</button>
          <button type="button" className="rounded border px-2 py-1 disabled:opacity-40" disabled={index === slides.length - 1} onClick={() => move(index, 1)}>Move down</button>
          <button type="button" className="rounded border px-2 py-1" onClick={() => set({ slides: slides.filter((item) => item.id !== slide.id) })}>Remove slide</button>
        </div>
      </div>)}
      {slides.length < 40 && <button type="button" className="rounded border px-3 py-2 text-sm"
        onClick={() => set({ slides: [...slides, { id: crypto.randomUUID(), title: "New pricing slide", enabled: true }] })}>Add slide</button>}
    </>}
  </fieldset>;
}


export function EstimateCommissionSettings({ value = {}, onChange }) {
  const steps = value.steps ?? [];
  const set = (patch) => onChange({ ...value, ...patch });
  const updateStep = (index, patch) => set({ steps: steps.map((step, position) => position === index ? { ...step, ...patch } : step) });
  return <fieldset className="space-y-3">
    <legend className="font-semibold">Commission</legend>
    <label className="block max-w-sm text-sm">Commission method
      <select className={field} value={value.method ?? "off"} onChange={(event) => set({ method: event.target.value })}>
        <option value="off">Off</option><option value="formula">Formula</option><option value="custom">Custom steps</option>
      </select>
    </label>
    {["formula", "custom"].includes(value.method) && <>
      <div className="grid gap-2 sm:grid-cols-3">
        {[["commissionRate", "Commission rate (%)"], ["overheadRate", "Overhead rate (%)"], ["greenlinePercentage", "Greenline percentage (%)"]].map(([key, label]) =>
          <label key={key} className="text-sm">{label}
            <input type="number" className={field} min="0" max="100" step=".01" value={value[key] ?? 0} onChange={(event) => set({ [key]: event.target.value })} />
          </label>)}
      </div>
      <label className="block text-sm">Calculation name<input className={field} value={value.name ?? "Commission"} onChange={(event) => set({ name: event.target.value })} /></label>
      {value.method === "formula"
        ? <label className="block text-sm">Formula
            <input className={field} value={value.formula ?? ""} onChange={(event) => set({ formula: event.target.value })} placeholder="sale_price * commission_rate" />
          </label>
        : <>
          {steps.map((step, index) => <div key={index} className="grid gap-2 border-b pb-3 sm:grid-cols-2">
            {[["name", "Variable name"], ["title", "Display title"], ["formula", "Formula"]].map(([key, label]) =>
              <label key={key} className="text-sm">{label}
                <input className={field} value={step[key] ?? ""} onChange={(event) => updateStep(index, { [key]: event.target.value })} />
              </label>)}
            <label className="text-sm">Display format
              <select className={field} value={step.display ?? "number"} onChange={(event) => updateStep(index, { display: event.target.value })}>
                <option value="number">Number</option><option value="currency">Currency</option><option value="percent">Percent</option><option value="hidden">Hidden</option>
              </select>
            </label>
            <button type="button" className="w-fit rounded border px-3 py-2 text-sm"
              onClick={() => set({ steps: steps.filter((_, position) => position !== index) })}>Remove step</button>
          </div>)}
          {steps.length < 30 && <button type="button" className="rounded border px-3 py-2 text-sm"
            onClick={() => set({ steps: [...steps, { name: "", title: "", formula: "", display: "currency" }] })}>Add commission step</button>}
        </>}
      <p className="text-xs text-slate-600">Use sale_price, commission_rate, overhead_rate, cost, or a previous step’s variable.</p>
    </>}
  </fieldset>;
}

