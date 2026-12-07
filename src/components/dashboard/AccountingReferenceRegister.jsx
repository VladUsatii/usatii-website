"use client";
import {useEffect,useState} from "react";
import { Search } from "lucide-react";
import SiteSelect from "@/components/ui/Selector";
import {AccountingRecordRow} from "./AccountingInspector";

export function ReferenceRegister({view,revision,canSync}) {
  const [search,setSearch]=useState("");
  const [history,setHistory]=useState([null]);
  const cursor=history.at(-1);
  const [category,setCategory]=useState("");
  const [result,setResult]=useState(null),[error,setError]=useState("");
  const [itemType,setItemType]=useState("");
  const tax=view==="taxCategories";
  const [syncState,setSyncState]=useState("");
  async function syncItems() {
    setSyncState("Queuing…");
    try {
      const response=await fetch("/api/qbo/sync/manual",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({entityTypes:["Item"]})});
      if(!response.ok) throw Error("Unable to queue product sync.");
      setSyncState("Product sync queued");
    } catch (error) {setSyncState("");setError(error.message);}
  }
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(async()=>{
      try {
        const query=new URLSearchParams({register:view,search,itemType,category});
        if(cursor) query.set("cursor",cursor);
        const response=await fetch("/api/dashboard/accounting/entities?"+query,{signal:controller.signal,cache:"no-store"});
        if(!response.ok) throw Error("Unable to load records.");
        const data=await response.json();
        if(!controller.signal.aborted){setResult(data);setError("");}
      } catch(e){if(!controller.signal.aborted)setError(e.message);}
    },150);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[cursor,view,search,revision,itemType,category]);
  return <section className="books-reference">{view==="forms1099" && <h3>Vendors tracked for 1099 reporting</h3>}
    <div className="books-filterbar">
      <label><span>Search</span><span className="books-search-field"><Search size={16}/><input aria-label="Search records" type="search" placeholder="Search by name" value={search} onChange={e=>{setSearch(e.target.value);setHistory([null]);}}/></span></label>
      {tax && <>
        <label><span>Type</span><SiteSelect aria-label="Type" value={itemType} onChange={e=>{setItemType(e.target.value);setHistory([null]);}}>
          <option value="">All types</option>
          {["Service","Inventory","NonInventory","Group"].map(type=><option key={type} value={type}>{({NonInventory:"Non-inventory",Group:"Bundle"})[type] || type}</option>)}
        </SiteSelect></label>
        <label><span>Current sales tax category</span><SiteSelect aria-label="Current sales tax category" value={category} onChange={e=>{setCategory(e.target.value);setHistory([null]);}}>
          <option value="">All</option>
          {(result?.categories || []).map(name=><option key={name} value={name}>{name}</option>)}
        </SiteSelect></label>
      </>}
      {tax && canSync && <button type="button" disabled={Boolean(syncState)} className="books-sync" onClick={syncItems}>{syncState || "Sync products and services"}</button>}
    </div>
    {error ? <p role="alert">{error}</p> : <div className="accounting-grid-scroll"><table className="accounting-grid books-reference-grid"><thead><tr>{(tax?["Name","Type","Current sales tax category","Taxable"]:["Name","Company","1099 tracking"]).map(label=><th key={label} className="border-b p-2">{label}</th>)}</tr></thead>
      <tbody>{result?.items?.map(row=><AccountingRecordRow key={row.id} record={row} className="border-b">
        <td className="p-2">{row.displayName}</td>
        {tax ? <td>{row.type}</td> : <td>{row.company}</td>}
        <td>{tax ? row.category || "—" : "Enabled"}</td>
        {tax && <td>{row.taxable==null?"—":row.taxable==="true"?"Yes":"No"}</td>}
      </AccountingRecordRow>)}</tbody></table></div>}
    {!error && !result?.items?.length && <p>{result?"No matching records.":"Loading records…"}</p>}
    <nav aria-label="Record pages" className="mt-4 flex items-center justify-end gap-4 text-sm">
      {result?.items?.length > 0 && <span>{(history.length-1)*10+1}–{(history.length-1)*10+result.items.length} of {result.total} items</span>}
      <button disabled={!cursor} onClick={()=>setHistory(current=>current.slice(0,-1))}>Previous page</button>
      <span>Page {history.length}</span>
    <button disabled={!result?.nextCursor || result.nextCursor===cursor} onClick={()=>setHistory(current=>[...current,result.nextCursor])}>Next page</button>
    </nav>
  </section>;
}
