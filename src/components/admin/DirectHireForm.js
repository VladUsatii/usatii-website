"use client";

import { PageAccessFields } from "@/components/admin/PageAccessMatrix";
import { inferPagePermissions, resolvePagePermissions } from "@/lib/dashboard-acl-policy";
import Selector from "@/components/ui/Selector";
import Link from "next/link";
import { useRef, useState } from "react";

export function DirectHireForm({ supervisors, canSetPageAccess = false }) {
  const [setupUrl, setSetupUrl] = useState("");
  const dialog = useRef(null);
  const [confirmation, setConfirmation] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [department, setDepartment] = useState("");
  const [email, setEmail] = useState("");
  const [overrides, setOverrides] = useState({});
  const [reviewed, setReviewed] = useState(false);
  const employee = { role: "employee", status: "active", department, email: email.trim().toLowerCase() };
  const defaults = inferPagePermissions(employee);
  const effective = resolvePagePermissions(employee, {}, overrides);

  async function submit(event) {
    event.preventDefault();
    if (!reviewed || busy) return;
    const form = event.currentTarget;
    const details = Object.fromEntries(new FormData(form));
    if (canSetPageAccess) details.pageAccess = overrides;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/dashboard/direct-hires/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(details),
      });
      const result = await response.json();
      if (response.ok) {
        setSetupUrl(result.data.setupUrl || "");
        setConfirmation(result.data.message);
        window.dispatchEvent(new Event("staff-directory-updated"));
        setEmployeeId(result.data.employeeId);
        form.reset();
        setDepartment("");
        setEmail("");
        setOverrides({});
        setReviewed(false);
        dialog.current.close();
        return;
      }
      setMessage(result.data?.message || result.error?.message || result.error || "Unable to add employee.");
    } catch {
      setMessage("Could not confirm whether the employee was added. Check the employee list before retrying.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="rounded bg-slate-950 px-4 py-2 font-semibold text-white" onClick={() => {
        setSetupUrl(""); setMessage(""); setConfirmation(""); setReviewed(false); dialog.current.showModal();
      }}>Add new hire</button>
      {confirmation && <div role="status">
        <p>{confirmation}</p>
        {setupUrl && <label className="block text-sm">One-time setup link<input aria-label="One-time setup link" className="mt-1 block w-full rounded border p-2" readOnly onFocus={e=>e.target.select()} value={setupUrl}/></label>}
        {canSetPageAccess && employeeId && <Link className="text-sm underline" href={`/admin/access?userId=${encodeURIComponent(employeeId)}`}>View saved page access</Link>}
      </div>}
      <dialog ref={dialog} aria-labelledby="hire-heading" onCancel={event => { if (busy) event.preventDefault(); }}
        className="fixed inset-0 m-auto max-h-[90dvh] w-[min(52rem,94vw)] overflow-auto rounded-xl bg-white p-6 shadow-xl backdrop:bg-black/50">
        <h2 id="hire-heading" className="text-xl font-semibold">Add new hire</h2>
        <form onSubmit={submit} className="mt-4 grid gap-4">
          <label>Full name<input className="mt-1 block w-full rounded border p-2" name="name" required maxLength={160} /></label>
          <label>Email address<input className="mt-1 block w-full rounded border p-2" name="email" value={email} onChange={event => { setEmail(event.target.value); setReviewed(false); }} type="email" required maxLength={254} /></label>
          <label>Job title<input className="mt-1 block w-full rounded border p-2" name="position" required maxLength={120} /></label>
          <label>Department<input className="mt-1 block w-full rounded border p-2" name="department" value={department} onChange={event => { setDepartment(event.target.value); setReviewed(false); }} required maxLength={120} /></label>
          <div>Supervisor (optional)
            <Selector name="supervisorId" label="Supervisor" options={[{value:"",label:"Assign later"}, ...supervisors]} />
          </div>
          <fieldset className="min-w-0 border-t pt-3">
            <legend className="font-semibold">Page access</legend>
            <p className="mb-2 text-sm text-slate-600">{canSetPageAccess ? "Choose access for each section before you activate the account." : "Review the employee’s default access. A full-access administrator can customize it."}</p>
            <PageAccessFields defaults={defaults} overrides={overrides} effective={effective} disabled={busy || !canSetPageAccess} onChange={value => { setOverrides(value); setReviewed(false); }} />
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" required checked={reviewed} onChange={event => setReviewed(event.target.checked)} />
            I reviewed the employee’s page access.
          </label>
          <p className="text-sm text-slate-600">We’ll email the employee a password setup link after saving their access.</p>
          {message && <p role="alert">{message}</p>}
          <div className="flex justify-end gap-3">
            <button type="button" disabled={busy} onClick={() => dialog.current.close()}>Cancel</button>
            <button disabled={busy || !reviewed} className="rounded bg-slate-950 px-4 py-2 text-white">{busy ? "Adding…" : "Add employee"}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
