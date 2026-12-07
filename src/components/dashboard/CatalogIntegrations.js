"use client";

import SiteSelect from "@/components/ui/Selector";
import Image from "next/image";
import { useEffect, useState } from "react";
import { ChevronDown, Plus, Upload } from "lucide-react";

const brands = {
  "Home Depot":"homedepot.com", "ABC Supply":"abcsupply.com", "Lowe’s":"lowes.com",
  "BCI":"", "Marble Palace":"marblepalaceinc.com", "Floor & Decor":"flooranddecor.com",
  "Visa Flooring":"", "Sherwin-Williams":"sherwin-williams.com", "Fabuwood":"fabuwood.com"
};
const endpoint = "/api/dashboard/catalog/integrations";
const button = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50";
const sample = "sku,name,cost,unit,category\nSAMPLE-1,Example tile carton,60,carton,Flooring\n";

async function request(body) {
  const response = await fetch(endpoint, body ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)} : {cache:"no-store"});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to load suppliers.");
  return data;
}

export default function CatalogIntegrations({canManage,onProductsChanged,initialAdd=false,requestedAction=""}) {
  const [items,setItems] = useState(null);
  const [adding,setAdding] = useState(initialAdd);
  const [custom,setCustom] = useState(false);
  const [name,setName] = useState("");
  const [logo,setLogo] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [selected,setSelected] = useState("");
  const [key,setKey] = useState("");
  const [notice,setNotice] = useState("");
  async function refresh() { setItems((await request()).items); }
  useEffect(() => {refresh().catch(e=>setError(e.message));},[]);
  async function run(action) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); await refresh(); }
    catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }
  function add(event) {
    event.preventDefault();
    run(async()=>{
      let image;
      if (logo) {
        if (logo.size > 100000) throw new Error("Choose a logo under 100 KB.");
        image = await new Promise((resolve,reject)=>{
          const reader = new FileReader();
          reader.onload = ()=>resolve(reader.result);
          reader.onerror = ()=>reject(new Error("Unable to read logo."));
          reader.readAsDataURL(logo);
        });
      }
      const data = await request({name,logo:image});
      setLogo(null); setCustom(false);
      setSelected(data.id); setKey(data.token); setName(""); setAdding(false);
    });
  }
  async function upload(id,file) {
    if (!file) return;
    await run(async()=>{
      if (file.size > 4000000) throw new Error("Choose a price list under 4 MB.");
      const XLSX = await import("xlsx");
      const book = XLSX.read(await file.arrayBuffer(),{type:"array",raw:true});
      const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{raw:false});
      const products = rows.map(row=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k.trim().toLowerCase(),v])));
      const data = await request({id,products});
      setNotice(`Updated ${data.count} products. Find them in estimate search.`);
      onProductsChanged();
    });
  }
  return <section className="rounded-2xl border bg-white p-4 shadow-sm">
    <div className="flex items-center justify-between gap-4"><h2 className="text-lg font-semibold">Supplier integrations</h2>
      {canManage && <button type="button" className={button} onClick={()=>setAdding(!adding)}><Plus size={15} className="mr-1 inline"/>Add supplier</button>}</div>
    {canManage && adding && <form onSubmit={add} className="mt-4 flex flex-wrap gap-2">
      <SiteSelect aria-label="Supplier" value={custom ? "custom" : name} onChange={event=>{
        const choice = event.target.value;
        setCustom(choice === "custom");
        setName(choice === "custom" ? "" : choice);
      }}><option value="" disabled>Choose a supplier</option>{Object.keys(brands).map(brand=><option key={brand}>{brand}</option>)}<option value="custom">Other supplier</option></SiteSelect>
      {custom && <input autoFocus required maxLength={100} aria-label="Supplier name" placeholder="Supplier name" className={button} value={name} onChange={event=>setName(event.target.value)}/>}
      <label className={button}> {logo?.name || "Logo (optional)"}<input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={e=>setLogo(e.target.files[0])}/></label>
      <button disabled={busy || !name.trim()} className={button}>Add</button></form>}
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="mt-3 text-sm text-green-700">{notice}</p>}
    {!items && !error && <p className="mt-3 text-sm">Loading suppliers…</p>}
    {items?.length===0 && <p className="mt-3 text-sm text-slate-600">Add a supplier and its price list to find products while building an estimate.</p>}
    {items?.length>0 && !selected && ["supplier-upload","supplier-api"].includes(requestedAction) && <p className="mt-3 text-sm">Choose a supplier to {requestedAction==="supplier-api" ? "connect by API" : "upload its price list"}.</p>}
    <ul className="mt-3 divide-y">{items?.map(item=>{
      const normalize = s=>s.toLowerCase().replace(/[^a-z0-9]/g,"").replace(/^the/,"");
      const brand = Object.keys(brands).find(n=>normalize(n)===normalize(item.name));
      const open = selected===item.id;
      return <li key={item.id} className="py-2">
        <button type="button" disabled={busy} aria-expanded={open} className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-slate-50" onClick={()=>{setSelected(open?"":item.id);setKey("");}}>
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border bg-white text-xs font-bold">{item.logo || brands[brand] ? <Image unoptimized alt="" src={item.logo || `/images/suppliers/${brands[brand]}.png`} width="28" height="28"/> : item.name.slice(0,3).toUpperCase()}</span>
          <span className="flex-1"><strong className="block text-sm">{item.name}</strong><span className="text-xs text-slate-600">{item.products ? `Ready · ${item.products} products · Updated ${new Date(item.updated_at).toLocaleDateString()}` : "Needs products"}</span></span><ChevronDown size={16}/></button>
        {open && <div className="mb-2 ml-2 mt-2 space-y-3 sm:ml-16">
          {canManage ? <><p className="text-sm text-slate-600">Upload a price list with a SKU, name, and cost for each product. Matching SKUs update existing prices.</p>
            <div className="flex flex-wrap items-center gap-4"><label className={button+" cursor-pointer"}><Upload size={14} className="mr-2 inline"/>Upload price list<input type="file" disabled={busy} accept=".csv,.xlsx" className="sr-only" onChange={e=>{const file=e.target.files[0];e.target.value="";upload(item.id,file);}}/></label>
            <a className="text-sm underline" download="supplier-price-list.csv" href={"data:text/csv;charset=utf-8,"+encodeURIComponent(sample)}>Download example</a></div>
            <details open={requestedAction==="supplier-api" || undefined}><summary className="cursor-pointer text-sm">Connect by API</summary><div className="mt-2 space-y-2 text-sm">
              <p>Send products to <code>{typeof window!=="undefined"?window.location.origin:""}/api/supplier-catalog</code> with POST. Set Content-Type to application/json and Authorization to Bearer followed by your key.</p>
              <pre className="overflow-auto rounded bg-slate-50 p-2">{'{"products":[{"sku":"T-1","name":"Tile carton","cost":60,"unit":"carton"}]}'}</pre>
              {key ? <label className="block">Copy your private connection key<input readOnly value={key} onFocus={e=>e.target.select()} className="block w-full rounded border p-2 font-mono"/></label> :
              <button disabled={busy} className={button} onClick={()=>{if(confirm("Replace this supplier’s connection key? The previous key will stop working.")) run(async()=>setKey((await request({id:item.id,action:"replaceKey"})).token));}}>Replace connection key</button>}</div></details></> :
            <p className="text-sm text-slate-600">{item.products?"Search for this supplier in your estimate.":"A catalog administrator can add this supplier’s products."}</p>}
        </div>}
      </li>;
    })}</ul></section>;
}
