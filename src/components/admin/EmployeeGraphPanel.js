"use client";
import { motion, useReducedMotion } from "framer-motion";
import Link from "next/link";
import SiteSelect from "@/components/ui/Selector";


import { ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { EmployeeAvatar } from "@/components/shared/EmployeeAvatar";
import { employeeDisplayName, employeePosition } from "@/lib/employee-identity";

const ACLS = [
  ["courseAuthorEnabled", "Academy author", "boolean"],
  ["recruitmentEnabled", "Recruiting", "boolean"],
  ["inventoryAccessRole", "Inventory", "inventory"],
  ["profileVisibleToHr", "HR profile visibility", "boolean"],
];

const NODE_WIDTH = 220;
const NODE_HEIGHT = 154;
const COLUMN_GAP = 64;
const ROW_GAP = 120;
const CANVAS_PADDING = 72;

function graphLayout(items) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const memo = new Map();
  const level = (item, path = new Set()) => {
    if (memo.has(item.id)) return memo.get(item.id);
    if (path.has(item.id)) return 0;
    const supervisors = (item.supervisorUserIds || []).map((id) => byId.get(id)).filter(Boolean);
    const result = supervisors.length ? 1 + Math.min(...supervisors.map((supervisor) => level(supervisor, new Set([...path, item.id])))) : 0;
    memo.set(item.id, result); return result;
  };
  const levels = [];
  for (const item of items) (levels[level(item)] ||= []).push(item);
  const widestLevel = Math.max(1, ...levels.map((people) => people.length));
  const canvasWidth = Math.max(960, CANVAS_PADDING * 2 + widestLevel * NODE_WIDTH + (widestLevel - 1) * COLUMN_GAP);
  const positions = new Map();
  levels.forEach((people, levelIndex) => {
    const rowWidth = people.length * NODE_WIDTH + Math.max(0, people.length - 1) * COLUMN_GAP;
    const rowLeft = (canvasWidth - rowWidth) / 2;
    people.forEach((person, personIndex) => positions.set(person.id, {
      x: rowLeft + personIndex * (NODE_WIDTH + COLUMN_GAP),
      y: CANVAS_PADDING + levelIndex * (NODE_HEIGHT + ROW_GAP),
    }));
  });
  const canvasHeight = CANVAS_PADDING * 2 + levels.length * NODE_HEIGHT + Math.max(0, levels.length - 1) * ROW_GAP;
  const edges = items.flatMap((person) => (person.supervisorUserIds || [])
    .filter((supervisorId) => positions.has(supervisorId) && positions.has(person.id))
    .map((supervisorId) => ({ from: supervisorId, to: person.id })));
  return { positions, edges, canvasWidth, canvasHeight };
}

function capabilitySummary(person) {
  if (person.role === "admin") return ["Administrator · all capabilities"];
  return [
    person.canWriteLmsCourses && "Academy author",
    person.canAccessRecruitment && "Recruiting",
    person.governmentProjectsAccessLevel !== "disabled" && `Government · ${person.governmentProjectsAccessLevel}`,
    person.marketingAccessLevel && person.marketingAccessLevel !== "disabled" && `Marketing · ${person.marketingAccessLevel}`,
    person.accountingAccessLevel !== "disabled" && `Accounting · ${person.accountingAccessLevel}`,
    person.inventoryAccessRole !== "none" && `Inventory · ${person.inventoryAccessRole}`,
    person.profileVisibleToHr && "HR profile visible",
  ].filter(Boolean);
}

export function EmployeeGraphPanel({ items, onClose, onEmployeeUpdated }) {
  const reduce=useReducedMotion();
  const [activeId, setActiveId] = useState("");
  const closeTimerRef = useRef(null);
  const [savingKey, setSavingKey] = useState("");
  const [error, setError] = useState("");
  const activePeople = useMemo(() => items.filter((item)=>item.status === "active"), [items]);
  const layout = useMemo(() => graphLayout(activePeople), [activePeople]);
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  function keepCapabilityPanelOpen(personId) {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
    setActiveId(personId);
  }

  function scheduleCapabilityPanelClose() {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setActiveId("");
      closeTimerRef.current = null;
    }, 250);
  }

  useEffect(() => () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
  }, []);

  async function updateAcl(person, key, value) {
    setSavingKey(`${person.id}:${key}`); setError("");
    try {
      const response = await fetch(`/api/admin/employees/${person.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [key]: value }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to update capability.");
      onEmployeeUpdated(data.item);
    } catch (cause) { setError(String(cause?.message || "Unable to update capability.")); }
    finally { setSavingKey(""); }
  }

  return <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:reduce?0:.14}} className="fixed inset-0 z-[120] bg-white p-3 backdrop-blur-sm sm:p-4" role="presentation" onMouseDown={onClose}>
    <motion.section initial={{opacity:0,y:reduce?0:4}} animate={{opacity:1,y:0}} exit={{opacity:0,y:reduce?0:4}} transition={{duration:reduce?0:.14}} className="relative mx-auto flex h-full max-w-[1500px] flex-col overflow-hidden rounded-lg bg-[#f7f8fa] shadow-2xl" role="dialog" aria-modal="true" aria-label="Employee graph" onMouseDown={(event)=>event.stopPropagation()}>
      <button type="button" onClick={onClose} className="absolute right-3 top-3 z-50 rounded-full border border-slate-200 bg-white p-2 text-slate-500  hover:bg-slate-100" aria-label="Close employee graph"><X className="h-5 w-5" /></button>
      {error ? <p role="alert" className="border-b border-rose-200 bg-rose-50 px-5 py-2 text-sm text-rose-700">{error}</p> : null}
      <div className="flex-1 overflow-auto bg-[radial-gradient(circle_at_center,_#cbd5e1_1px,_transparent_1px)] bg-[length:24px_24px]">
        <div className="relative" style={{ width: layout.canvasWidth, height: layout.canvasHeight }}>
          <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            {layout.edges.map((edge) => {
              const from = layout.positions.get(edge.from);
              const to = layout.positions.get(edge.to);
              const x1 = from.x + NODE_WIDTH / 2;
              const y1 = from.y + NODE_HEIGHT;
              const x2 = to.x + NODE_WIDTH / 2;
              const y2 = to.y;
              const middle = y1 + (y2 - y1) / 2;
              return <path key={`${edge.from}-${edge.to}`} d={`M ${x1} ${y1} C ${x1} ${middle}, ${x2} ${middle}, ${x2} ${y2}`} fill="none" stroke="#a3a3a3" strokeWidth="2" strokeLinecap="round" opacity="0.7" />;
            })}
          </svg>
          {activePeople.map((person) => {
              const position = layout.positions.get(person.id);
              const active = activeId === person.id; const capabilities = capabilitySummary(person);
              return <div key={person.id} data-testid={`employee-graph-person-${person.id}`} className="absolute" style={{ left: position.x, top: position.y, width: NODE_WIDTH, height: NODE_HEIGHT }} onMouseEnter={()=>keepCapabilityPanelOpen(person.id)} onMouseLeave={scheduleCapabilityPanelClose} onBlur={(event)=>{if(!event.currentTarget.contains(event.relatedTarget))scheduleCapabilityPanelClose();}}>
                <button type="button" onFocus={()=>keepCapabilityPanelOpen(person.id)} onClick={()=>keepCapabilityPanelOpen(person.id)} className={`flex h-full w-full flex-col items-center justify-center rounded-lg border bg-white px-4 text-center shadow-[0_8px_24px_rgba(15,23,42,0.08)] transition ${active ? "border-amber-400 ring-4 ring-amber-100" : "border-slate-200 hover:-translate-y-0.5 hover:border-slate-300 hover:"}`}>
                  <EmployeeAvatar person={person} size="lg" />
                  <strong className="mt-3 text-sm text-slate-950">{employeeDisplayName(person.name, person.email)}</strong>
                  <span className="mt-0.5 text-xs text-slate-400">{employeePosition(person)}</span>
                  {(person.supervisorUserIds || []).length ? <span className="mt-3 text-[10px] text-slate-400">Reports to {(person.supervisorUserIds || []).map((id)=>employeeDisplayName(byId.get(id)?.name)).join(", ")}</span> : null}
                </button>
                {active ? <div data-testid={`employee-capabilities-${person.id}`} onMouseEnter={()=>keepCapabilityPanelOpen(person.id)} onMouseLeave={scheduleCapabilityPanelClose} className={`absolute top-0 z-30 w-72 rounded-md border border-slate-200 bg-white p-4 text-left shadow-xl ${position.x > layout.canvasWidth / 2 ? "right-full mr-3" : "left-full ml-3"}`}>
                  <div className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-amber-600" /><b className="text-sm text-slate-900">Specialist settings</b></div>
                  <div className="mt-2 flex flex-wrap gap-1">{capabilities.length ? capabilities.map((value)=><span key={value} className="rounded-md bg-slate-100 px-2 py-1 text-[10px] font-medium text-slate-600">{value}</span>) : <span className="text-xs text-slate-400">No additional capabilities</span>}</div>
                  <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
                    <Link href={`/admin/access?userId=${person.id}`} className="block py-2 text-sm text-neutral-600 underline">Manage department access</Link>
                    {ACLS.map(([key,label,type]) => {const checked=key === "courseAuthorEnabled" ? Boolean(person.canWriteLmsCourses) : key === "recruitmentEnabled" ? Boolean(person.canAccessRecruitment) : Boolean(person[key]);return <label key={key} className="flex items-center justify-between gap-3 text-xs text-slate-600"><span>{label}</span>{type === "boolean" ? <input type="checkbox" checked={checked} disabled={person.role === "admin" || savingKey===`${person.id}:${key}`} onChange={(event)=>updateAcl(person,key,event.target.checked)} /> : type === "inventory" ? <SiteSelect value={person.inventoryAccessRole || "none"} disabled={person.role === "admin" || savingKey===`${person.id}:${key}`} onChange={(event)=>updateAcl(person,key,event.target.value)} className="rounded-md border border-slate-200 bg-white px-2 py-1"><option value="none">Off</option><option value="installer">Installer</option><option value="manager">Manager</option></SiteSelect> : <SiteSelect value={person.role === "admin" ? "full" : person[key] || "disabled"} disabled={person.role === "admin" || savingKey===`${person.id}:${key}`} onChange={(event)=>updateAcl(person,key,event.target.value)} className="rounded-md border border-slate-200 bg-white px-2 py-1"><option value="disabled">None</option><option value="read">Read</option><option value="full">Read and write</option></SiteSelect>}</label>;})}
                  </div>
                </div> : null}
              </div>;
            })}
        </div>
      </div>
    </motion.section>
  </motion.div>;
}
