"use client";

import { useState } from "react";
import { ChevronDown, Landmark, Receipt, Coins, Percent, Home, PanelLeftClose, PanelLeftOpen, Search, Table2 } from "lucide-react";
import { accountingPages } from "@/lib/qbo/accounting-pages";
import { booksWorkspaces } from "@/lib/qbo/books-workspaces";

const sections = [
  { name: "Accounting", pages: accountingPages.map(({ id, label }) => [id, label]) },
  ...booksWorkspaces,
];

export default function AccountingWorkspaceSidebar({ active, navigate }) {
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState({});
  const query = search.trim().toLowerCase();
  if (collapsed) return <button type="button" className="work-flow-workspace-panel__open" aria-label="Open Accounting navigation"
    onClick={() => setCollapsed(false)}><PanelLeftOpen size={16}/></button>;

  return <aside className="work-flow-workspace-panel accounting-workspace-panel">
    <div className="flex items-center gap-1 p-2"><div className="work-flow-workspace-panel__search !m-0 flex-1"><Search size={15}/><input aria-label="Search Accounting pages" placeholder="Search pages" value={search} onChange={event=>setSearch(event.target.value)}/></div>
      <button className="work-flow-icon-button" aria-label="Collapse Accounting navigation" onClick={()=>setCollapsed(true)}><PanelLeftClose size={16}/></button></div>
    <nav aria-label="Financial workspaces"><button onClick={() => navigate(null)}><Home size={16}/>Accounting home</button>
      {sections.map((group,index) => {
        const Icon = [Landmark,Receipt,Coins,Percent][index];
        const pages = group.pages.filter(([,label]) => (group.name+" "+label).toLowerCase().includes(query));
        if (!pages.length) return null;
        const open = Boolean(query) || (expanded[group.name] ?? group.pages.some(([id]) => id === active));
        return <div key={group.name} className="work-flow-sidebar-folder">
          <div className="work-flow-sidebar-folder-row"><button aria-expanded={open}
            onClick={() => setExpanded(current => ({...current, [group.name]: !open}))}>
            <ChevronDown className={open ? "size-4" : "size-4 -rotate-90"}/><span className={`grid size-6 place-items-center rounded-full ${["bg-indigo-100 text-indigo-700","bg-amber-100 text-amber-800","bg-emerald-100 text-emerald-700","bg-sky-100 text-sky-700"][index]}`}><Icon size={14}/></span>{group.name}
          </button></div>
          {open && pages.map(([id,label]) => <button key={id} className={id===active ? "is-active" : undefined}
            aria-current={id===active ? "page" : undefined} style={{paddingLeft:27}} onClick={() => navigate(id)}>
            <Table2 size={16}/><span className="truncate">{label}</span></button>)}
        </div>;
      })}
    </nav>
  </aside>;
}
