"use client";

import { AdminDisclosure } from "./AdminDisclosure";
import { EstimateCommissionSettings, EstimateDiscountOptions, EstimateFinanceOptions, EstimatePricePresentation } from "./EstimateFinanceOptions";
import { validateCommissionSettings } from "@/lib/estimate-commission";
import { measurementCategories } from "@/lib/estimate-measurements";
import FilePicker from "@/components/files/FilePicker";
import { estimateTaxBases } from "@/lib/estimate-sales-tax";
import { estimateVisibilityFields, estimateVisibilityModes } from "@/lib/estimate-visibility";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-950";
const newId = () => `schedule-${crypto.randomUUID()}`;

const activityMetrics = [
  ["jobs", "Jobs created"], ["estimates", "Estimates created"], ["appointments", "Appointments created"],
  ["documents", "Documents added"], ["images", "Images added"], ["signedAgreements", "Signed agreements filed"],
  ["estimateAmount", "Estimate value", true], ["signedAmount", "Signed agreement value", true],
];

function EstimateActivity() {
  const [month, setMonth] = useState(() => new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit",
  }).format(new Date()));
  const [report, setReport] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function load(event) {
    event.preventDefault();
    setError("");
    setReport(null);
    setLoading(true);
    try {
      const response = await fetch(`/api/dashboard/estimate-settings?activityMonth=${encodeURIComponent(month)}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load activity.");
      setReport({ month, activity: result.activity });
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }
  function exportCsv() {
    const rows = activityMetrics.map(([key, title]) => [report.month, title, Number(report.activity[key]) || 0].join(","));
    const url = URL.createObjectURL(new Blob([["Month,Metric,Value", ...rows].join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `estimate-activity-${report.month}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  return <section>
    <p className="text-sm text-slate-600">REBUILDIT activity by creation date in Pacific time.</p>
    <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={load}>
      <label className="text-sm">Reporting month
        <input className={field} type="month" value={month} onChange={(event) => { setMonth(event.target.value); setReport(null); }} required />
      </label>
      <button className="rounded-lg border px-3 py-2 text-sm" type="submit" disabled={loading}>{loading ? "Loading…" : "View activity"}</button>
      {report && <button className="rounded-lg border px-3 py-2 text-sm" type="button" onClick={exportCsv}>Download CSV</button>}
    </form>
    {error && <p className="mt-2 text-sm text-rose-700" role="alert">{error}</p>}
    {report && <table className="mt-3 w-full text-sm">
      <thead><tr><th className="text-left">Activity</th><th className="text-right">{report.month}</th></tr></thead>
      <tbody>{activityMetrics.map(([key, title, money]) => <tr key={key} className="border-t">
        <th scope="row" className="py-2 text-left font-normal">{title}</th>
        <td className="py-2 text-right">{money ? currency.format(Number(report.activity[key])) : Number(report.activity[key]).toLocaleString()}</td>
      </tr>)}</tbody>
    </table>}
  </section>;
}

function SettingsSection({ title, children, disabled = false }) {
  const selected = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("settingsSection") === title;
  useEffect(() => { if (selected) document.getElementById(title)?.scrollIntoView?.({block:"start"}); }, [selected,title]);
  return <AdminDisclosure open={selected} className="rounded-lg border border-slate-200">
    <summary id={title} className="rounded-lg px-4 py-3 text-sm font-semibold hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600">{title}</summary>
    <fieldset disabled={disabled} className="space-y-4 border-t border-slate-100 px-4 py-4 disabled:opacity-60">
      {children}
    </fieldset>
  </AdminDisclosure>;
}

export function EstimateGlobalSettings() {
  const [choosingDocument, setChoosingDocument] = useState(null);
  const [settings, setSettings] = useState(null);
  const [canManage, setCanManage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => { fetch("/api/dashboard/estimate-settings", { cache: "no-store" }).then(async (response) => { const payload = await response.json(); if (!response.ok) throw new Error(payload.error); setSettings(payload.settings); setCanManage(Boolean(payload.canManage)); }).catch((error) => setMessage(error.message)); }, []);
  const set = (key, value) => setSettings((current) => ({ ...current, [key]: value }));
  const documentRules = settings?.documentRules ?? [];
  function updateDocumentRule(index, patch) {
    set("documentRules", documentRules.map((rule, position) => position === index ? { ...rule, ...patch } : rule));
  }
  const updateSchedules = (updater) => set("paymentSchedules", updater(settings.paymentSchedules));
  const updateSchedule = (scheduleIndex, updater) => updateSchedules((schedules) => schedules.map((schedule, index) => index === scheduleIndex ? updater(schedule) : schedule));
  const updateMilestone = (scheduleIndex, milestoneIndex, patch) => updateSchedule(scheduleIndex, (schedule) => ({ ...schedule, milestones: schedule.milestones.map((milestone, index) => index === milestoneIndex ? { ...milestone, ...patch } : milestone) }));
  const addSchedule = () => updateSchedules((schedules) => [...schedules, { id: newId(), name: "New payment schedule", milestones: [{ label: "Payment", percent: 0, amount: 0 }] }]);
  const removeSchedule = (scheduleIndex) => updateSchedules((schedules) => schedules.filter((schedule, index) => index !== scheduleIndex || schedule.requiredByLaw));
  const addMilestone = (scheduleIndex) => updateSchedule(scheduleIndex, (schedule) => ({ ...schedule, milestones: [...schedule.milestones, { label: "Payment", percent: 0, amount: 0 }] }));
  const removeMilestone = (scheduleIndex, milestoneIndex) => updateSchedule(scheduleIndex, (schedule) => ({ ...schedule, milestones: schedule.milestones.filter((_, index) => index !== milestoneIndex) }));
  async function save() { setSaving(true); setMessage(""); try { validateCommissionSettings(settings.commission); const response = await fetch("/api/dashboard/estimate-settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) }), payload = await response.json(); if (!response.ok) throw new Error(payload.error); setSettings(payload.settings); setMessage("Estimate settings saved."); } catch (error) { setMessage(error.message); } finally { setSaving(false); } }
  if (!settings) return <section className="rounded-md border border-slate-200 bg-white p-3 text-slate-700"><p>{message || "Loading estimate settings…"}</p></section>;
  return <section className="rounded-md border border-slate-200 bg-white p-3 text-slate-950">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-base font-semibold">Global settings</h2><p className="mt-1 text-sm text-slate-600">Defaults and guardrails used by customer estimates.</p></div>{canManage ? <button type="button" onClick={save} disabled={saving} className="rounded-lg bg-[#D1B064] px-4 py-2 text-sm font-bold text-black disabled:opacity-50">{saving ? "Saving…" : "Save"}</button> : null}</header>
    {message ? <p role="status" className="mt-3 rounded-lg border border-slate-200 px-3 py-2 text-sm">{message}</p> : null}
    <div className="mt-5 space-y-2">
      <SettingsSection title="Estimator behavior" disabled={!canManage}>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={settings.editor?.showProductSelector === true}
            onChange={(event) => set("editor", { ...settings.editor, showProductSelector: event.target.checked })} />
          Open the product selector for new estimates
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={settings.editor?.showEstimatedDates === true}
            onChange={(event) => set("editor", { ...settings.editor, showEstimatedDates: event.target.checked })} />
          Show estimated dates in the editor
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={settings.editor?.showPaymentEstimator !== false}
            onChange={(event) => set("editor", { ...settings.editor, showPaymentEstimator: event.target.checked })} />
          Show the payment estimator in the editor
        </label>
        <label className="block max-w-sm text-sm">
          When applying a product preset
          <select className={field} value={settings.editor?.presetBehavior ?? "merge"}
            onChange={(event) => set("editor", { ...settings.editor, presetBehavior: event.target.value })}>
            <option value="merge">Add to existing items</option>
            <option value="replace">Replace existing items</option>
            <option value="ask">Ask each time</option>
          </select>
        </label>
      </SettingsSection>
      <SettingsSection title="Pricing visibility" disabled={!canManage}>
      <div className="grid gap-3 sm:grid-cols-2">
        {Object.entries(estimateVisibilityFields).map(([key, label]) => (
          <label key={key} className="block text-sm">
            {label}
            <select className={field} value={settings.pricingVisibility?.[key] ?? "always"}
              onChange={(event) => set("pricingVisibility", { ...settings.pricingVisibility, [key]: event.target.value })}>
              {Object.entries(estimateVisibilityModes).map(([mode, title]) => <option key={mode} value={mode}>{title}</option>)}
            </select>
          </label>
        ))}
      </div>
      </SettingsSection>
      <SettingsSection title="Markup and discounts" disabled={!canManage}>
      <div className="grid gap-4 md:grid-cols-2"><label className="text-sm font-semibold">Standard markup multiplier <span className="float-right text-[#A77A21]">{Number(settings.markupMultiplier).toFixed(2)}×</span><input aria-label="Standard markup multiplier" type="range" min="2.5" max="10" step=".05" value={settings.markupMultiplier} onChange={(event) => set("markupMultiplier", Number(event.target.value))} className="mt-3 w-full accent-[#D1B064]"/><span className="text-xs font-normal text-slate-500">Minimum 2.50× for eligible product and labor lines.</span></label><label className="text-sm font-semibold">Maximum estimate discount <span className="float-right text-[#A77A21]">{settings.maximumDiscountRate}%</span><input aria-label="Maximum estimate discount" type="range" min="0" max="100" step="1" value={settings.maximumDiscountRate} onChange={(event) => set("maximumDiscountRate", Number(event.target.value))} className="mt-3 w-full accent-[#D1B064]"/></label></div>
      <div className="grid gap-3 sm:grid-cols-2"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.allowEstimateMarkup} onChange={(event) => set("allowEstimateMarkup", event.target.checked)}/>Allow markup on eligible lines</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.allowEstimateDiscounts} onChange={(event) => set("allowEstimateDiscounts", event.target.checked)}/>Allow discounts on eligible lines</label></div>
      <fieldset className="space-y-3">
        <legend className="font-semibold">Product and labor markup</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={settings.percentMarkup?.enabled === true}
            onChange={(event) => set("percentMarkup", { ...settings.percentMarkup, enabled: event.target.checked })} />
          Apply percent markup to new catalog lines
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          {["product", "labor"].map((type) => <fieldset key={type}>
            <legend className="font-medium capitalize">{type}</legend>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {[["minimum", "Minimum"], ["defaultRate", "Default"], ["maximum", "Maximum"]].map(([key, title]) => (
                <label key={key} className="text-xs">{title} (%)
                  <input className={field} type="number" min="-100" max="1000" step=".01"
                    aria-label={`${type} markup ${title.toLowerCase()}`}
                    value={settings.percentMarkup?.[type]?.[key] ?? (key === "maximum" ? 1000 : 0)}
                    onChange={(event) => set("percentMarkup", {
                      ...settings.percentMarkup,
                      [type]: { ...settings.percentMarkup?.[type], [key]: event.target.value },
                    })} />
                </label>
              ))}
            </div>
          </fieldset>)}
        </div>
      </fieldset>
      <EstimateDiscountOptions options={settings.discountOptions} onChange={(options) => set("discountOptions", options)} />
      </SettingsSection>
      <SettingsSection title="Sales tax" disabled={!canManage}>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={settings.salesTax?.enabled === true}
            onChange={(event) => set("salesTax", { ...settings.salesTax, enabled: event.target.checked })} />
          Use sales tax on new estimates
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            Sales tax rate (%)
            <input className={field} type="number" min="0" max="100" step="0.01" value={settings.salesTax?.rate ?? 0}
              onChange={(event) => set("salesTax", { ...settings.salesTax, rate: event.target.value })} />
          </label>
          <label className="text-sm">
            Sales tax basis
            <select className={field} value={settings.salesTax?.basis ?? "none"}
              onChange={(event) => set("salesTax", { ...settings.salesTax, basis: event.target.value })}>
              {Object.entries(estimateTaxBases).map(([basis, label]) => <option key={basis} value={basis}>{label}</option>)}
            </select>
          </label>
        </div>
      </SettingsSection>
      <SettingsSection title="Measurements" disabled={!canManage}>
        <label className="block max-w-sm text-sm">Measurement system
          <select className={field} value={settings.measurements?.units ?? "imperial"}
            onChange={(event) => set("measurements", { ...settings.measurements, units: event.target.value })}>
            <option value="imperial">Imperial</option><option value="metric">Metric</option>
          </select>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          {[["customerCategories", "Customer Measurements"], ["estimateCategories", "Estimate line items"]].map(([key, title]) => (
            <fieldset key={key}>
              <legend className="text-sm font-semibold">{title}</legend>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {Object.entries(measurementCategories).map(([category, label]) => {
                  const selected = settings.measurements?.[key] ?? Object.keys(measurementCategories);
                  return <label key={category} className="flex items-center gap-1 text-sm">
                    <input type="checkbox" checked={selected.includes(category)}
                      onChange={(event) => set("measurements", {
                        ...settings.measurements, [key]: event.target.checked
                          ? [...selected, category] : selected.filter((item) => item !== category),
                      })} />{label}
                  </label>;
                })}
              </div>
            </fieldset>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {[["levels", "Levels"], ["locations", "Locations"]].map(([key, title]) => (
            <label key={key} className="text-sm">{title} (one per line)
              <textarea className={field} rows={3} value={(settings.measurements?.[key] ?? []).join("\n")}
                onChange={(event) => set("measurements", { ...settings.measurements, [key]: event.target.value.split("\n") })} />
            </label>
          ))}
        </div>
      </SettingsSection>
      <SettingsSection title="Product documents" disabled={!canManage}>
        <p className="text-sm text-slate-600">Suggest shared Library files when an estimate contains a matching catalog product.</p>
        {documentRules.map((rule, index) => (
          <div key={index} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
            <label className="text-sm">Catalog category
              <input className={field} value={rule.category} onChange={(event) => updateDocumentRule(index, { category: event.target.value })} />
            </label>
            <label className="text-sm">Exact product ID (optional)
              <input className={field} value={rule.productId} onChange={(event) => updateDocumentRule(index, { productId: event.target.value })} />
            </label>
            <button type="button" className={field} onClick={() => setChoosingDocument(index)}>{rule.fileName || "Choose Library file"}</button>
            <button type="button" className="rounded-lg border px-3 py-2 text-sm"
              onClick={() => set("documentRules", documentRules.filter((_, position) => position !== index))}>Remove rule</button>
          </div>
        ))}
        {documentRules.length < 100 && <button type="button" className="rounded-lg border px-3 py-2 text-sm"
          onClick={() => set("documentRules", [...documentRules, { category: "", productId: "", fileRef: "", fileName: "" }])}>
          Add document rule
        </button>}
        {choosingDocument !== null && <FilePicker libraryOnly title="Choose a shared Library file"
          onClose={() => setChoosingDocument(null)}
          onChoose={(file) => updateDocumentRule(choosingDocument, { fileRef: file.ref, fileName: file.name })} />}
      </SettingsSection>
      <SettingsSection title="Financing and payment schedules" disabled={!canManage}>
      <div><h3 className="font-semibold">Financing defaults</h3><div className="mt-3 grid gap-3 sm:grid-cols-3"><label className="text-xs font-semibold text-slate-600">Down payment %<input aria-label="Default down payment %" type="number" min="0" max="100" value={settings.defaultDownPaymentRate} onChange={(event) => set("defaultDownPaymentRate", Number(event.target.value))} className={field}/></label><label className="text-xs font-semibold text-slate-600">APR %<input aria-label="Default APR %" type="number" min="0" step=".01" value={settings.defaultApr} onChange={(event) => set("defaultApr", Number(event.target.value))} className={field}/></label><label className="text-xs font-semibold text-slate-600">Term in months<input aria-label="Default term months" type="number" min="1" value={settings.defaultTermMonths} onChange={(event) => set("defaultTermMonths", Number(event.target.value))} className={field}/></label></div></div>
      <EstimateFinanceOptions plans={settings.financeOptions} onChange={(plans) => set("financeOptions", plans)} />
      <div><div><h3 className="font-semibold">Payment schedules</h3><p className="mt-1 text-xs text-slate-500">Choose how an estimate is split into customer payments.</p></div>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-3"><div><h4 className="font-semibold">Your schedules</h4><p className="mt-1 text-xs text-slate-500">Create reusable payment plans. Set each milestone as a percentage, fixed amount, or remaining balance.</p></div><button type="button" onClick={addSchedule} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold"><Plus className="h-4 w-4"/>New schedule</button></div>
        {settings.paymentSchedules.filter((schedule) => !schedule.requiredByLaw).length === 0 ? <p className="mt-3 rounded-lg border border-dashed border-slate-300 p-3 text-center text-sm text-slate-500">No custom schedules yet.</p> : null}
        {settings.paymentSchedules.map((schedule, scheduleIndex) => !schedule.requiredByLaw ? <div key={schedule.id} className="mt-3 rounded-md border border-slate-200 p-4">
          <div className="flex items-center gap-2"><label className="w-full text-xs font-semibold text-slate-600">Schedule name<input aria-label={`Payment schedule ${scheduleIndex + 1} name`} value={schedule.name} onChange={(event) => updateSchedule(scheduleIndex, (item) => ({ ...item, name: event.target.value }))} className={field}/></label><button type="button" onClick={() => removeSchedule(scheduleIndex)} aria-label={`Remove ${schedule.name} schedule`} className="mt-5 rounded-lg border border-rose-200 p-2 text-rose-700"><Trash2 className="h-4 w-4"/></button></div>
          <label className="mt-3 block text-xs font-semibold text-slate-600">
            Schedule description
            <input className={field} value={schedule.description ?? ""}
              onChange={(event) => updateSchedule(scheduleIndex, (item) => ({ ...item, description: event.target.value }))} />
          </label>
          <div className="mt-4 space-y-3">
            {schedule.milestones.map((milestone, milestoneIndex) => (
              <div key={`${schedule.id}-${milestoneIndex}`} className="grid items-end gap-2 sm:grid-cols-[1fr_145px_115px_auto_38px]">
                <label className="text-xs font-semibold text-slate-600">
                  Milestone
                  <input className={field} aria-label={`Milestone ${milestoneIndex + 1} label`} value={milestone.label}
                    onChange={(event) => updateMilestone(scheduleIndex, milestoneIndex, { label: event.target.value })} />
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Payment type
                  <select className={field} aria-label={`Milestone ${milestoneIndex + 1} payment type`}
                    value={milestone.remainingBalance ? "remaining" : milestone.amount > 0 || milestone.paymentType === "fixed" ? "fixed" : "percent"}
                    onChange={(event) => updateMilestone(scheduleIndex, milestoneIndex, {
                      paymentType: event.target.value,
                      remainingBalance: event.target.value === "remaining",
                      amount: event.target.value === "fixed" ? milestone.amount : 0,
                      percent: event.target.value === "percent" ? milestone.percent : 0,
                    })}>
                    <option value="percent">Percentage</option>
                    <option value="fixed">Fixed amount</option>
                    <option value="remaining">Remaining balance</option>
                  </select>
                </label>
                {milestone.remainingBalance ? <span /> : (
                  milestone.amount > 0 || milestone.paymentType === "fixed" ? (
                    <label className="text-xs font-semibold text-slate-600">
                      Amount ($)
                      <input className={field} type="number" min="0" step=".01" value={milestone.amount || ""}
                        onChange={(event) => updateMilestone(scheduleIndex, milestoneIndex, { amount: Number(event.target.value) })} />
                    </label>
                  ) : (
                    <label className="text-xs font-semibold text-slate-600">
                      Percent (%)
                      <input className={field} type="number" min="0" max="100" step=".01" value={milestone.percent || ""}
                        onChange={(event) => updateMilestone(scheduleIndex, milestoneIndex, { percent: Number(event.target.value) })} />
                    </label>
                  )
                )}
                <label className="flex min-h-10 items-center gap-1 text-xs font-semibold">
                  <input type="checkbox" checked={milestone.financed === true}
                    onChange={(event) => updateMilestone(scheduleIndex, milestoneIndex, { financed: event.target.checked })} />
                  Financed
                </label>
                <button type="button" onClick={() => removeMilestone(scheduleIndex, milestoneIndex)}
                  aria-label={`Remove milestone ${milestoneIndex + 1}`} className="h-10 rounded-lg border border-rose-200 p-2 text-rose-700">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => addMilestone(scheduleIndex)} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold"><Plus className="h-4 w-4"/>Add payment milestone</button>
        </div> : null)}
      </div>
      </SettingsSection>
      <SettingsSection title="Price presentation" disabled={!canManage}>
      <EstimatePricePresentation value={settings.pricePresentation} schedules={settings.paymentSchedules}
        discounts={settings.discountOptions} onChange={(value) => set("pricePresentation", value)} />
      </SettingsSection>
      <SettingsSection title="Commission" disabled={!canManage}>
      <EstimateCommissionSettings value={settings.commission} onChange={(value) => set("commission", value)} />
      </SettingsSection>
      {canManage && <SettingsSection title="Monthly activity"><EstimateActivity /></SettingsSection>}
    </div>
    {!canManage ? <p className="mt-4 text-xs text-slate-500">Read-only. Administrators can grant “Manage estimator catalog” access from user permissions.</p> : null}
  </section>;
}
