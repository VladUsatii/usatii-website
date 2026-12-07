"use client";
import { createPortal } from "react-dom";
import { AnimatePresence } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { DiscussionDrawer, DiscussionDrawerHeader } from "./RecordDiscussionUI";
import { CellEditor, GroupSummaryCell } from "./WorkflowBoardTab";
import { WorkFlowGridTable, WorkFlowItemRow, WorkCount, celebrateCells, ripplePress } from "./WorkFlowMotion";
import WorkFlowBufferedRows from "./WorkFlowBufferedRows";
import WorkFlowFilePreview from "./WorkFlowFilePreview";
import { useEffect, useState } from "react";
import { categories, statuses } from "@/lib/reimbursements/model";
import { ItemFields } from "./ReimbursementEditor";
import layout from "./TimecardLayout.module.css";
import workspace from "./SalesTab.module.css";
import dialog from "./WorkDialogs.module.css";
import css from "./Reimbursements.module.css";

import WorkSelect from "./WorkSelect";
import { TimecardDateRange } from "./TimecardDateRange";
import { zonedDateTime } from "@/lib/calendar-time";

const api = "/api/dashboard/accounting/reimbursements/";
const key = (row) => row.worker_kind + ":" + row.worker_id;
const money = (cents) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

const boardId = "timecard-reimbursements";
const statusColors = { Submitted: "#579bfc", Approved: "#a25ddc", Declined: "#e2445c", Paid: "#00c875" };
const statusColumn = { id: "status", type: "status", label: "Reimbursement", required: true,
  settings: { options: statuses.map(id => ({id, label:id, color:statusColors[id], completion:id === "Paid"})) } };

function ReceiptCell({ row }) {
  const name = `Receipt for ${row.worker_name}.jpg`;
  const asset = {id:row.id, logicalName:name, createdAt:row.created_at, author:row.worker_name,
    version:{originalFilename:name, contentType:"image/jpeg", scanStatus:"clean", downloadUrl:row.receiptUrl, previewMethod:"GET"}};
  function download() {
    const link = document.createElement("a");
    link.href = row.receiptUrl;
    link.download = name;
    link.click();
  }
  return <WorkFlowFilePreview asset={asset} thumbnailUrl={row.receiptUrl} anchoredClick hideVersion onDownload={download}/>;
}

export default function ReimbursementAccounting({ zoneControl, timeZone, fromDay, throughDay, setFromDay, setThroughDay }) {
  const [rows, setRows] = useState(null),
    [canEdit, setCanEdit] = useState(false),
    [worker, setWorker] = useState(""),
    [draft, setDraft] = useState(null);
  const editingId = draft?.id;
  useEffect(() => {
    if (!editingId) return;
    const opener = document.activeElement;
    document.getElementById("reimbursement-editor")?.querySelector("button")?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, [editingId]);
  const [collapsed, setCollapsed] = useState(false);
  const [selected, setSelected] = useState([]);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [revision, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const response = await fetch(api, {
        cache: "no-store",
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      setRows(data.claims);
      setCanEdit(data.canEdit);
    }
    load().catch((e) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, [revision]);
  async function update(row, remove, inlineStatus) {
    if (remove && !window.confirm("Delete this reimbursement and its receipt?"))
      return;
    setBusy(true);
    setError("");
    try {
      const body = remove
        ? { id: row.id, version: row.version }
        : inlineStatus ? {...row, status:inlineStatus} : {
            ...draft,
            items: draft.items.map((i) => ({
              name: i.name,
              cents: Math.round(Number(i.price) * 100),
            })),
          };
      const response = await fetch(api, {
        method: remove ? "DELETE" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw Error((await response.json()).error);
      const savedStatus = inlineStatus || draft?.status;
      if (!remove) {
        setRows(current => current.map(claim => claim.id === row.id ? {...claim, ...body, version:Number(row.version) + 1} : claim));
        if (savedStatus === "Paid" && rows.find(claim => claim.id === row.id)?.status !== "Paid") celebrateCells(boardId, statusColumn, [row]);
      }
      setDraft(null);
      reload((v) => v + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const workers = [
    ...new Map((rows || []).map((row) => [key(row), row])).values(),
  ].sort((a, b) => a.worker_name.localeCompare(b.worker_name));
  const visible = (rows || []).filter(row => {
    const day = zonedDateTime(row.created_at, timeZone).slice(0, 10);
    return (!worker || key(row) === worker) && day >= fromDay && day <= throughDay;
  });
  return (
    <>
      <header className={`${workspace.header} ${layout.header}`}>
        <h2>Reimbursements</h2>{zoneControl}
      </header>
      <div className={`${layout.toolbar} ${layout.filterStrip}`}>
        <TimecardDateRange fromDay={fromDay} throughDay={throughDay} setFromDay={setFromDay} setThroughDay={setThroughDay}/>
        <WorkSelect label="Worker" value={worker} onChange={value => { setWorker(value); setDraft(null); }}
          options={[{value:"", label:"All workers"}, ...workers.map(row => ({value:key(row), label:row.worker_name + " · " + row.worker_kind}))]}/>
      </div>
      {error && (
        <p role="alert" className={layout.toolbar}>
          {error}{" "}
          <button
            onClick={() => {
              setDraft(null);
              setError("");
              reload((v) => v + 1);
            }}
          >
            Reload
          </button>
        </p>
      )}
      <section className={`${workspace.panel} ${layout.panel}`}>
        {!visible.length && (
          <p className={layout.empty}>
            {rows
              ? "No reimbursements for this selection."
              : "Loading reimbursements…"}
          </p>
        )}
        {visible.length > 0 && (
          <div className="work-flow-group accounting-grid-scroll" data-motion-board={boardId} onPointerDown={ripplePress} style={{"--group-color":"#579bfc"}}>
            <div className="work-flow-group__heading">
              <button type="button" aria-label={collapsed ? "Expand claims" : "Collapse claims"} aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}><ChevronDown className={`size-4 ${collapsed ? "-rotate-90" : ""}`}/></button>
              <h2>Claims</h2><span><WorkCount value={visible.length}/> {visible.length === 1 ? "claim" : "claims"}</span>
            </div>
            {!collapsed && <div className="work-flow-grid-wrap">
              <WorkFlowGridTable aria-label="Reimbursements" className={css.claims}>
                <colgroup><col style={{width:34}}/><col style={{width:180}}/>{[120,125,220,95,120,220,82,...(canEdit?[150]:[])].map((width,index)=><col key={index} style={{width}}/>)}</colgroup>
                <thead><tr>
                  <th className="work-flow-grid__select"><input type="checkbox" aria-label="Select all claims" checked={visible.every(row => selected.includes(row.id))} onChange={event=>setSelected(event.target.checked ? visible.map(row=>row.id) : [])}/></th>
                  {["Worker", "Submitted", "Category", "Items", "Total", "Status", "Note", "Receipt", ...(canEdit ? ["Actions"] : [])].map(label => (
                    <th key={label} scope="col" className={label === "Worker" ? "work-flow-grid__task" : undefined}>{label}</th>
                  ))}
                </tr></thead>
                <WorkFlowBufferedRows rows={visible} columnCount={canEdit ? 10 : 9} pinnedItemId={editingId} renderRow={row => (
                    <WorkFlowItemRow key={row.id} itemId={row.id} className={selected.includes(row.id) ? "is-selected" : ""}>
                      <td className="work-flow-grid__select"><input type="checkbox" aria-label={`Select claim for ${row.worker_name}`} checked={selected.includes(row.id)} onChange={event=>setSelected(event.target.checked ? [...selected,row.id] : selected.filter(id=>id!==row.id))}/></td>
                      <td className="work-flow-grid__task"><div className="work-flow-grid__task-content flex items-center px-2">{row.worker_name}</div></td>
                      <td>{new Date(row.created_at).toLocaleDateString(undefined, { timeZone })}</td>
                      <td>{row.category}</td>
                      <td><ul>{row.items.map((item, index) => (
                        <li key={index}>{item.name} · {money(item.cents)}</li>
                      ))}</ul></td>
                      <td>{money(row.items.reduce((sum, item) => sum + item.cents, 0))}</td>
                      <td data-column-id="status"><CellEditor column={statusColumn} value={row.status} disabled={!canEdit || busy || Boolean(draft)} onCommit={status=>{if (status !== row.status) void update(row,false,status);}}/></td>
                      <td>{row.notes || "—"}</td>
                      <td className="text-center"><ReceiptCell row={row}/></td>
                      {canEdit && (
                        <td>
                          <div className={css.buttons}>
                            <button
                              className={dialog.button}
                              disabled={busy}
                              onClick={() =>
                                setDraft({
                                  ...row,
                                  items: row.items.map((i) => ({
                                    name: i.name,
                                    price: (i.cents / 100).toFixed(2),
                                  })),
                                })
                              }
                            >
                              Edit
                            </button>
                            <button
                              className={dialog.button}
                              disabled={busy}
                              onClick={() => update(row, true)}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      )}
                    </WorkFlowItemRow>
                  )}/>
                <tbody>
                  <tr className="work-flow-grid__summary"><td colSpan={5}/><td className="text-center">{money(visible.reduce((sum,row)=>sum+row.items.reduce((total,item)=>total+item.cents,0),0))}</td>
                    <td data-summary-column="status"><GroupSummaryCell column={statusColumn} items={visible.map(row=>({values:{status:row.status}}))}/></td><td colSpan={canEdit ? 3 : 2}/></tr>
                </tbody>
              </WorkFlowGridTable>
            </div>}
          </div>
        )}
        {typeof document !== "undefined" && createPortal(<AnimatePresence>{canEdit && draft && (
          <DiscussionDrawer id="reimbursement-editor" key={draft.id} role="dialog" aria-label="Edit reimbursement" onKeyDown={event=>{if(event.key === "Escape" && !event.defaultPrevented && !busy) setDraft(null);}}>
            <DiscussionDrawerHeader title={`Edit reimbursement for ${draft.worker_name}`} closeLabel="Close reimbursement editor" onClose={()=>{if(!busy)setDraft(null);}}/>
            <div className="min-h-0 flex-1 overflow-y-auto border-t border-[#d0d4e4] px-5 py-4">
            {error && <p role="alert">{error}</p>}
            <form id="reimbursement-edit-form"
              className={css.stack}
              onSubmit={(e) => {
                e.preventDefault();
                void update(draft, false);
              }}
            >
              <label className={dialog.field}>
                Category{" "}
                <WorkSelect label="Category" value={draft.category} onChange={category => setDraft({...draft, category})} options={categories.map(value => ({value, label:value}))}/>
              </label>
              <ItemFields
                items={draft.items}
                setItems={(items) => setDraft({ ...draft, items })}
              />
              <label className={dialog.field}>
                Note
                <textarea
                  value={draft.notes}
                  maxLength={1000}
                  onChange={(e) =>
                    setDraft({ ...draft, notes: e.target.value })
                  }
                />
              </label>
              <label className={dialog.field}>
                Status{" "}
                <WorkSelect label="Status" value={draft.status} onChange={status => setDraft({...draft, status})} options={statuses.map(value => ({value, label:value}))}/>
              </label>
            </form></div>
            <footer className="flex justify-end gap-2 border-t border-slate-200 p-4">
                <button type="submit" form="reimbursement-edit-form" className="rounded-md bg-[#0073ea] px-4 py-2 text-sm font-medium text-white disabled:opacity-50" disabled={busy}>
                  Save changes
                </button>
                <button
                  className={dialog.button}
                  type="button"
                  disabled={busy}
                  onClick={() => setDraft(null)}
                >
                  Cancel
                </button>
            </footer>
          </DiscussionDrawer>
        )}</AnimatePresence>,document.body)}
      </section>
    </>
  );
}
