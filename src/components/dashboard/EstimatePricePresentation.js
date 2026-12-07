"use client";

import { useState } from "react";
import { calculateEstimateTotals, calculateMonthlyPayment, paymentScheduleAmounts } from "@/lib/estimator-calculations";
import { showsEstimateField } from "@/lib/estimate-visibility";
import { estimateFinanceOffers } from "@/lib/estimate-financing";
import WorkWindow from "./WorkWindow";

export default function EstimatePricePresentation({
  settings, pricingVisibility, lines, rates, discountOptions, selectedDiscounts, schedules, schedule,
  financingOptions, downPaymentRate, state, legacy = false, onClose, onApply,
}) {
  const [index, setIndex] = useState(0);
  const slides = settings.slides.filter((slide) => slide.enabled);
  const slide = slides[index];
  const discounts = settings.promotions && slide
    ? [...new Map([...selectedDiscounts, ...discountOptions.filter((option) => slide.discountIds.includes(option.id))]
        .map((option) => [option.id, option])).values()]
    : selectedDiscounts;
  const paymentSchedule = schedules.find((item) => item.id === slide?.scheduleId) ?? schedule;
  const totals = calculateEstimateTotals(lines, { ...rates, discountOptions: discounts });
  const terms = calculateMonthlyPayment({ total: totals.total, downPaymentRate, apr: 0, termMonths: 1 });
  const offers = estimateFinanceOffers(financingOptions, { total: totals.total, downPaymentRate, state });
  const money = new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD",
    maximumFractionDigits: settings.round ? 0 : 2,
    minimumFractionDigits: settings.round ? 0 : 2,
  });
  const titles = settings.titles;
  return <WorkWindow title={legacy ? titles.investment : "Price presentation"} onClose={onClose} wide>
    <div className="space-y-4 p-5">
      {!legacy && slide && <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{slide.title}</h3>
        <div className="flex items-center gap-2 text-sm">
          <button type="button" className="rounded border px-2 py-1 disabled:opacity-40" disabled={!index} onClick={() => setIndex(index - 1)}>Previous</button>
          <span>{index + 1} of {slides.length}</span>
          <button type="button" className="rounded border px-2 py-1 disabled:opacity-40" disabled={index + 1 >= slides.length} onClick={() => setIndex(index + 1)}>Next</button>
        </div>
      </div>}
      {legacy && <table className="w-full text-sm">
        <thead><tr><th className="text-left">{titles.description}</th><th className="text-right">{titles.investment}</th></tr></thead>
        <tbody>
          <tr><td>{titles.subtotal}</td><td className="text-right">{money.format(totals.subtotal)}</td></tr>
          {totals.optionsSubtotal > 0 && <tr><td>{titles.options}</td><td className="text-right">{money.format(totals.optionsSubtotal)}</td></tr>}
          <tr><th className="text-left">{titles.total}</th><td className="text-right">{money.format(totals.total)}</td></tr>
        </tbody>
      </table>}
      <dl className="divide-y text-sm">
        <div className="flex justify-between py-2"><dt>{titles.cash}</dt><dd>{money.format(totals.total)}</dd></div>
        <div className="flex justify-between py-2"><dt>{titles.downPayment}</dt><dd>{money.format(terms.cashDown)}</dd></div>
        {settings.maximumFactor > 0 && <div className="flex justify-between py-2"><dt>{titles.range}</dt>
          <dd>{money.format(terms.principal * settings.minimumFactor / 100)}–{money.format(terms.principal * settings.maximumFactor / 100)} / mo</dd></div>}
        {settings.sameAsCashMonths.map((months) => <div key={months} className="flex justify-between py-2">
          <dt>{titles.sameAsCash} · {months} months</dt><dd>{money.format(terms.principal / months)} / mo</dd>
        </div>)}
        {offers.map((offer) => <div key={offer.id} className="flex justify-between py-2"><dt>{offer.name}</dt><dd>{money.format(offer.monthly)} / mo</dd></div>)}
      </dl>
      {paymentSchedule && <section>
        <h3 className="font-semibold">{paymentSchedule.name}</h3>
        <ul className="divide-y text-sm">{paymentScheduleAmounts(totals.total, paymentSchedule).map((item, position) =>
          <li key={position} className="flex justify-between py-2"><span>{item.label}</span>{showsEstimateField(pricingVisibility, "paymentTermDisplay", "presentation") && <span>{money.format(item.calculatedAmount)}</span>}</li>
        )}</ul>
      </section>}
      <p className="text-xs text-slate-600">Monthly payments are estimates. Provider terms and approval apply.</p>
      {!legacy && slide && <button type="button" className="rounded-lg border px-3 py-2 text-sm"
        onClick={() => onApply({ discounts, scheduleId: paymentSchedule?.id ?? "" })}>Apply slide to estimate</button>}
    </div>
  </WorkWindow>;
}
