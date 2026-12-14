import { canMergeStart, mergeStart, paymentScheduleAmounts, scheduleError } from "@/lib/payment-schedule";

const usd = value => Number(value).toLocaleString("en-US", {style:"currency",currency:"USD"});
const input = "min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const typeOf = row => row.remainingBalance ? "balance" : row.paymentType === "fixed" || row.amount > 0 ? "fixed" : "percent";

export default function EstimatePayments({total, schedule, presets, onChange}) {
  const rows = schedule?.milestones || [];
  const payments = paymentScheduleAmounts(total, schedule);
  const error = scheduleError(total, schedule);
  const edit = milestones => onChange({id:"estimate-custom", name:"Custom schedule", ...(schedule?.startPayments && milestones[0] === rows[0] ? {startPayments:schedule.startPayments} : {}), milestones});
  const patch = (index, values) => edit(rows.map((row,i) => i === index ? {...row,...values} : row));
  const options = presets.filter(item => item.id !== schedule?.id);
  if (schedule) options.unshift(schedule);
  function addPayment() {
    if (!rows.length) return edit([{label:"Deposit", paymentType:"fixed", amount:0},{label:"On delivery",remainingBalance:true}]);
    const next = [...rows];
    const index = next.at(-1)?.remainingBalance ? next.length - 1 : next.length;
    next.splice(index,0,{label:"",paymentType:"fixed",amount:0});
    edit(next);
  }
  return <section className="mt-5 rounded-xl border border-slate-200 p-4">
    <div className="flex flex-wrap items-center gap-3">
      <h3 className="mr-auto font-bold">Payment schedule</h3>
      <select className={input} aria-label="Payment schedule" value={schedule?.id || ""}
        onChange={e=>onChange(options.find(item=>item.id===e.target.value) || null)}>
        <option value="">Single payment</option>
        {options.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <button type="button" className={input} onClick={()=>edit([{label:"Deposit",percent:50},{label:"On delivery",remainingBalance:true}])}>50 / 50</button>
      <button type="button" className={input} disabled={rows.length>=30} onClick={addPayment}>+ Add payment</button>
    </div>
    <p className="my-3 text-sm text-slate-600">Shown on the proposal and agreement. Changes apply only to this estimate.</p>
    {(schedule?.startPayments || canMergeStart(schedule)) && (
      <label className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" checked={Boolean(schedule.startPayments)} className="accent-purple-700"
          onChange={event => onChange(mergeStart(schedule, event.target.checked))}/>
        Merge deposit and project start
      </label>
    )}
    {payments.map((row,i)=>{
      const type = typeOf(row);
      return <div key={i} className="mb-2 grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_145px_100px_100px_65px]">
        <input className={input} aria-label={`Payment ${i+1} milestone`} placeholder="When is it due?" maxLength={160} value={row.label} onChange={e=>patch(i,{label:e.target.value})}/>
        <select className={input} aria-label={`Payment ${i+1} type`} value={type} onChange={e=>patch(i,{paymentType:e.target.value,remainingBalance:e.target.value==="balance",amount:0,percent:0,maxAmount:0})}>
          <option value="percent">% of total</option><option value="fixed">Fixed ($)</option><option value="balance">Remainder</option>
        </select>
        {type==="balance" ? <span/> : <input className={input} type="number" min="0" step="0.01" aria-label={`Payment ${i+1} ${type==="fixed"?"dollars":"percent"}`} value={type==="fixed"?row.amount:row.percent} onChange={e=>patch(i,{[type==="fixed"?"amount":"percent"]:e.target.value,maxAmount:0})}/>}
        <strong className="text-right text-sm">{usd(row.calculatedAmount)}</strong>
        <button type="button" className="text-xs text-red-700" onClick={()=>rows.length===1?onChange(null):edit(rows.filter((_,j)=>j!==i))}>Remove</button>
      </div>;
    })}
    <div className="flex flex-wrap justify-between gap-2 border-t pt-3 text-sm font-bold">
      <span>{schedule?"Scheduled":"Single payment"} {usd(schedule?payments.reduce((sum,row)=>sum+row.calculatedAmount,0):total)}</span>
      <span>Estimate total {usd(total)}</span>
    </div>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
  </section>;
}
