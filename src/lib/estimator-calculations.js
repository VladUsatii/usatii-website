import { calculateEstimateDiscounts } from "./estimate-discounts";

export function estimateLineTotal(line){return Number(line?.quantity||0)*Number(line?.unitPrice||0);}
export function isIncludedEstimateLine(line){return String(line?.group||"Included").trim().toLowerCase()!=="options"&&line?.optional!==true;}
export function calculateEstimateTotals(lines = [], { discountRate = 0, markupRate = 0, taxRate = 0, taxBasis, discountOptions, maximumDiscountRate = 100 } = {}) {
  const included = lines.filter(isIncludedEstimateLine);
  const options = lines.filter((line) => !isIncludedEstimateLine(line));
  const sum = (items) => items.reduce((total, line) => total + estimateLineTotal(line), 0);
  const discountable = included.filter((line) => line.discountable !== false);
  const subtotal = sum(included);
  const optionsSubtotal = sum(options);
  const discountableSubtotal = sum(discountable);
  const markupableSubtotal = sum(included.filter((line) => line.markupable !== false));
  const discount = discountOptions?.length
    ? calculateEstimateDiscounts(discountOptions, discountableSubtotal, maximumDiscountRate)
    : discountableSubtotal * Math.max(0, Number(discountRate) || 0) / 100;
  const discountShare = discountableSubtotal > 0 ? discount * Math.min(1, markupableSubtotal / discountableSubtotal) : 0;
  const markup = Math.max(0, markupableSubtotal - discountShare) * Math.max(0, Number(markupRate) || 0) / 100;
  const taxableLines = included.filter((line) => {
    if (line.taxable === false || taxBasis === "none") return false;
    if (taxBasis === "labor") return line.lineType === "labor";
    if (taxBasis === "product") return line.lineType !== "labor";
    return true;
  });
  const taxableSubtotal = sum(taxableLines);
  // The configured tax basis is the product or labor subtotal before adjustments.
  // Calls that supply only a rate retain the legacy discount treatment.
  const taxableDiscount = taxBasis ? 0 : discount;
  const rawTax = Math.max(0, taxableSubtotal - taxableDiscount) * Math.max(0, Number(taxRate) || 0) / 100;
  const tax = taxBasis ? Math.round((rawTax + Number.EPSILON) * 100) / 100 : rawTax;
  const total = subtotal - discount + markup + tax;
  return { subtotal, optionsSubtotal, discount, markup, tax, total };
}
export function paymentScheduleAmounts(total, schedule) {
  const balance = Number(total || 0);
  let allocated = 0;
  return (schedule?.milestones || []).map((milestone) => {
    const fixed = Number(milestone.amount || 0);
    const cap = Number(milestone.maxAmount || 0);
    let amount = fixed > 0 || milestone.paymentType === "fixed" ? fixed : balance * Number(milestone.percent || 0) / 100;
    if (milestone.remainingBalance) amount = Math.max(0, balance - allocated);
    if (cap > 0) amount = Math.min(amount, cap);
    allocated += amount;
    return { ...milestone, calculatedAmount: amount };
  });
}

export function calculateMonthlyPayment({total=0,downPaymentRate=0,apr=0,termMonths=1}={}){const principal=Math.max(0,Number(total)||0)*(1-Math.max(0,Math.min(100,Number(downPaymentRate)||0))/100),rate=Math.max(0,Number(apr)||0)/1200,months=Math.max(1,Number(termMonths)||1),monthly=rate?principal*rate*Math.pow(1+rate,months)/(Math.pow(1+rate,months)-1):principal/months;return {principal,cashDown:Math.max(0,Number(total)||0)-principal,monthly};}
const configuredCents=(item,key)=>{const pricing=item?.pricing||{};if(key==="price")return Number(pricing.msrp_cents||Number(pricing.product_price_cents||0)+Number(pricing.labor_price_cents||0)||0);return Number(pricing.cost_cents||0);};
export function calculateConfiguredCatalogPricing(product={},chosen=[]){const singles=chosen.filter(item=>item.selectionMode!=="multi"),multiples=chosen.filter(item=>item.selectionMode==="multi");const amount=key=>{const single=singles.reduce((highest,item)=>Math.max(highest,configuredCents(item,key)),0),multi=multiples.reduce((sum,item)=>sum+configuredCents(item,key),0);return single+multi;};const priceCents=amount("price"),costCents=amount("cost");return {unitPrice:priceCents>0?priceCents/100:Number(product.unitPrice||0),unitCost:costCents>0?costCents/100:Number(product.unitCost||0)};}
