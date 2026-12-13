"use client";
import { AdminDisclosure } from "@/components/admin/AdminDisclosure";
import Link from "next/link";
import SiteSelect from "@/components/ui/Selector";


import { AnimatePresence } from "framer-motion";
import { useCallback, useEffect, useMemo, useState } from "react";
import { INVENTORY_ACCESS_ROLE_OPTIONS } from "@/lib/inventory-shared";
import { AdminIcon } from "./AdminIcon";
import { EmployeeGraphPanel } from "@/components/admin/EmployeeGraphPanel";
import { EmployeeAvatar } from "@/components/shared/EmployeeAvatar";
import { employeeDisplayName, employeePosition } from "@/lib/employee-identity";

const SECTION_KEYS = ["identity", "experience", "prerequisites", "availability", "references", "acknowledgements"];

function safeJsonStringify(value) {
  try {
    return JSON.stringify(value || {}, null, 2);
  } catch {
    return "{}";
  }
}

function formatDateTime(value) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleString();
}

function buildDraft(item) {
  const sections = item?.application?.sections || {};
  const sectionEditors = {};
  for (const key of SECTION_KEYS) {
    sectionEditors[key] = safeJsonStringify(sections?.[key] || {});
  }

  return {
    name: item?.name || "",
    email: item?.email || "",
    role: item?.role || "employee",
    status: item?.status || "active",
    inventoryAccessRole: item?.inventoryAccessRole || "none",
    creditAmount: Number.isSafeInteger(item?.creditAmount) ? item.creditAmount : 0,
    creditsUnlimited: Boolean(item?.creditsUnlimited),
    department: item?.department || "",
    profileVisibleToHr: item?.profileVisibleToHr !== false,
    courseAuthorEnabled: Boolean(item?.canWriteLmsCourses),
    recruitmentEnabled: Boolean(item?.canAccessRecruitment),
    supervisorUserIds: item?.supervisorUserIds || (item?.supervisorUserId ? [item.supervisorUserId] : []),
    applicationReviewStatus: item?.application?.reviewStatus || "pending",
    applicationReviewNotes: item?.application?.reviewNotes || "",
    sections: sectionEditors,
  };
}

export function EmployeeDirectoryPanel() {
  const [items, setItems] = useState([]);
  const [supervisors, setSupervisors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [savingId, setSavingId] = useState("");
  const [draftById, setDraftById] = useState({});
  const [searchQuery, setSearchQuery] = useState("");
  const [graphOpen, setGraphOpen] = useState(false);

  const visibleItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return items;
    return items.filter((item) => [item.name, item.email, item.department, item.role, item.status].some((value) => String(value || "").toLowerCase().includes(query)));
  }, [items, searchQuery]);

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/admin/employees", {
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to load employees."));
      }

      const nextItems = Array.isArray(data?.items) ? data.items : [];
      const nextSupervisors = Array.isArray(data?.supervisors) ? data.supervisors : [];

      setItems(nextItems);
      setSupervisors(nextSupervisors);
      setDraftById((current) => {
        const next = { ...current };
        for (const item of nextItems) {
          if (!(item.id in next)) {
            next[item.id] = buildDraft(item);
          }
        }
        return next;
      });
    } catch (loadError) {
      setError(String(loadError?.message || "Unable to load employees."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadEmployees();
    window.addEventListener('staff-directory-updated', loadEmployees);
    return () => window.removeEventListener('staff-directory-updated', loadEmployees);
  }, [loadEmployees]);

  function updateDraft(id, key, value) {
    setDraftById((current) => ({
      ...current,
      [id]: {
        ...current[id],
        [key]: value,
      },
    }));
  }

  function updateSectionDraft(id, sectionKey, value) {
    setDraftById((current) => ({
      ...current,
      [id]: {
        ...current[id],
        sections: {
          ...(current[id]?.sections || {}),
          [sectionKey]: value,
        },
      },
    }));
  }

  async function saveEmployee(item) {
    if (!item?.id) return;
    const draft = draftById[item.id];
    if (!draft) return;

    let parsedSections;
    try {
      parsedSections = {};
      for (const key of SECTION_KEYS) {
        const raw = String(draft.sections?.[key] || "").trim();
        parsedSections[key] = raw ? JSON.parse(raw) : {};
      }
    } catch {
      setError(`Invalid JSON in one of the section editors for ${item.name || item.email}.`);
      return;
    }

    setSavingId(item.id);
    setError("");

    try {
      const response = await fetch(`/api/admin/employees/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: draft.name,
            email: draft.email,
            role: draft.role,
            status: draft.status,
            inventoryAccessRole: draft.inventoryAccessRole,
            creditAmount: Number(draft.creditAmount),
            creditsUnlimited: Boolean(draft.creditsUnlimited),
            department: draft.department,
            supervisorUserIds: draft.supervisorUserIds || [],
            profileVisibleToHr: Boolean(draft.profileVisibleToHr),
            courseAuthorEnabled: Boolean(draft.courseAuthorEnabled),
            recruitmentEnabled: Boolean(draft.recruitmentEnabled),
            applicationReviewStatus: draft.applicationReviewStatus,
          applicationReviewNotes: draft.applicationReviewNotes || "",
          sections: parsedSections,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(String(data?.error || "Unable to update employee."));
      }

      if (data?.item) {
        setItems((current) => current.map((existing) => (existing.id === item.id ? data.item : existing)));
        setDraftById((current) => ({
          ...current,
          [item.id]: buildDraft(data.item),
        }));
      } else {
        await loadEmployees();
      }
    } catch (saveError) {
      setError(String(saveError?.message || "Unable to update employee."));
    } finally {
      setSavingId("");
    }
  }

  return (
    <section className="max-w-4xl space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <label className="block min-w-0 flex-1">
        <span className="sr-only">Search employees</span>
        <input type="search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search employees…" className="h-7 w-full rounded-md border border-slate-200 bg-white px-4 text-sm text-slate-900 outline-none focus:border-[#D1B064]" />
      </label>
      <button type="button" onClick={()=>setGraphOpen(true)} className="inline-flex h-7 shrink-0 items-center justify-center gap-2 rounded-md bg-[#D1B064] px-3 text-xs font-semibold text-slate-950 hover:bg-[#c4a354]"><AdminIcon name="graph" size={15} />Employee graph</button>
      </div>

      {loading ? <p className="text-sm text-slate-500">Loading employees...</p> : null}
      {error ? <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : null}

      <div className="divide-y divide-neutral-200">
        {items.length === 0 ? (
          <p className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-500 xl:col-span-2">
            No employees found.
          </p>
        ) : (
          visibleItems.map((item) => {
            const draft = draftById[item.id] || buildDraft(item);
            const saving = savingId === item.id;

            return (
              <AdminDisclosure key={item.id} className="group bg-white">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-0 py-1.5 marker:hidden">
                  <div className="flex min-w-0 items-center gap-2">
                    <EmployeeAvatar person={item} size="sm" className="!h-6 !w-6" />
                    <div className="flex min-w-0 items-baseline gap-3"><h3 className="text-[13px] font-medium text-slate-950">{employeeDisplayName(item.name, item.email)}</h3>
                    <p className="truncate text-xs text-slate-400">{employeePosition(item)}</p></div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-neutral-600">{item.role === "admin" ? "Admin" : "Employee"}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${item.status === "active" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}`}>{item.status}</span>
                    <span className="text-[11px] text-neutral-500">{draft.department || "No department"}</span>
                  </div>
                </summary>
                <div className="space-y-4 border-t border-slate-100 px-4 py-5 sm:px-5">
                  <Link href={`/admin/access?userId=${item.id}`} className="inline-flex rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">Manage department access</Link>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-500">
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500"><span>Account {item.lockedAt ? "locked" : "unlocked"}</span><span>{item.failedLoginAttempts || 0} failed sign-ins</span><span>Updated {formatDateTime(item.updatedAt)}</span></div>
                  </div>

                <div className="grid gap-x-3 gap-y-4 md:grid-cols-2 lg:grid-cols-4">
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-500">Name</span>
                    <input
                      value={draft.name}
                      onChange={(event) => updateDraft(item.id, "name", event.target.value)}
                      className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-500">Email</span>
                    <input
                      type="email"
                      value={draft.email}
                      onChange={(event) => updateDraft(item.id, "email", event.target.value)}
                      className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-500">Role</span>
                    <SiteSelect
                      value={draft.role}
                      onChange={(event) => updateDraft(item.id, "role", event.target.value)}
                      className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    >
                      <option value="employee">Employee</option>
                      <option value="admin">Admin</option>
                    </SiteSelect>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-500">Status</span>
                    <SiteSelect
                      value={draft.status}
                      onChange={(event) => updateDraft(item.id, "status", event.target.value)}
                      className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    >
                      <option value="pending">Pending</option>
                      <option value="active">Active</option>
                      <option value="rejected">Rejected</option>
                      <option value="disabled">Disabled</option>
                    </SiteSelect>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-500">Course author</span>
                    <SiteSelect
                      value={draft.courseAuthorEnabled ? "enabled" : "disabled"}
                      onChange={(event) => updateDraft(item.id, "courseAuthorEnabled", event.target.value === "enabled")}
                      className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    >
                      <option value="disabled">Disabled</option>
                      <option value="enabled">Enabled</option>
                    </SiteSelect>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-500">Recruiting access</span>
                    <SiteSelect
                      value={draft.recruitmentEnabled ? "enabled" : "disabled"}
                      onChange={(event) => updateDraft(item.id, "recruitmentEnabled", event.target.value === "enabled")}
                      className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    >
                      <option value="disabled">Disabled</option>
                      <option value="enabled">Enabled</option>
                    </SiteSelect>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-500">Inventory access</span>
                    <SiteSelect
                      value={draft.inventoryAccessRole}
                      onChange={(event) => updateDraft(item.id, "inventoryAccessRole", event.target.value)}
                      className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    >
                      {INVENTORY_ACCESS_ROLE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </SiteSelect>
                  </label>
                  <div className="space-y-1 lg:col-span-2">
                    <span className="text-xs font-medium text-slate-500">Credits</span>
                    <div className="flex min-h-7 items-center gap-3 rounded-md border border-slate-200 bg-white px-3">
                      <input
                        type="number"
                        min="0"
                        max="1000000000"
                        step="1"
                        value={draft.creditAmount}
                        onChange={(event) => updateDraft(item.id, "creditAmount", event.target.value === "" ? "" : Number(event.target.value))}
                        disabled={draft.creditsUnlimited}
                        aria-label={`Credit amount for ${employeeDisplayName(item.name, item.email)}`}
                        className="h-8 min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none disabled:text-slate-400"
                      />
                      <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs font-medium text-slate-600">
                        <input
                          type="checkbox"
                          checked={draft.creditsUnlimited}
                          onChange={(event) => updateDraft(item.id, "creditsUnlimited", event.target.checked)}
                          className="h-4 w-4"
                        />
                        Unlimited
                      </label>
                    </div>
                    <span className="block text-[11px] leading-4 text-slate-500">Set the employee allowance or enable unlimited credits.</span>
                  </div>
                  <label className="space-y-1 lg:col-span-2">
                    <span className="text-xs font-medium text-slate-500">Department</span>
                    <input
                      value={draft.department || ""}
                      onChange={(event) => updateDraft(item.id, "department", event.target.value)}
                      maxLength={120}
                      className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    />
                  </label>
                  <fieldset className="space-y-2 lg:col-span-2">
                    <legend className="text-xs font-medium text-slate-500">Supervisors</legend>
                    <div className="grid max-h-36 gap-1 overflow-y-auto rounded-md border border-slate-200 bg-slate-50 p-2 sm:grid-cols-2">
                      {supervisors.filter((supervisor) => supervisor.id !== item.id).map((supervisor) => {
                        const selected = (draft.supervisorUserIds || []).includes(supervisor.id);
                        return (
                          <label key={supervisor.id} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 transition hover:bg-white">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => updateDraft(
                                item.id,
                                "supervisorUserIds",
                                selected
                                  ? (draft.supervisorUserIds || []).filter((id) => id !== supervisor.id)
                                  : [...(draft.supervisorUserIds || []), supervisor.id],
                              )}
                              className="mt-0.5 h-4 w-4 shrink-0"
                            />
                            <span className="min-w-0">
                              <span className="block font-medium text-slate-800">{employeeDisplayName(supervisor.name, supervisor.email)}</span>
                              <span className="block truncate text-xs text-slate-500">{supervisor.department || supervisor.role}</span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-slate-500">Select every person who should supervise this employee.</p>
                  </fieldset>
                  <label className="space-y-1 lg:col-span-2">
                    <span className="text-xs font-medium text-slate-500">HR profile visibility</span>
                    <SiteSelect
                      value={draft.profileVisibleToHr ? "enabled" : "disabled"}
                      onChange={(event) => updateDraft(item.id, "profileVisibleToHr", event.target.value === "enabled")}
                      className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    >
                      <option value="enabled">Visible to authorized HR, supervisors, and admins</option>
                      <option value="disabled">Admins only</option>
                    </SiteSelect>
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs font-medium text-slate-500">Application review</span>
                    <SiteSelect
                      value={draft.applicationReviewStatus}
                      onChange={(event) => updateDraft(item.id, "applicationReviewStatus", event.target.value)}
                      className="h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    >
                      <option value="pending">Pending</option>
                      <option value="approved">Approved</option>
                      <option value="rejected">Rejected</option>
                    </SiteSelect>
                  </label>
                  <label className="space-y-1 lg:col-span-4">
                    <span className="text-xs font-medium text-slate-500">Application review notes</span>
                    <textarea
                      rows={2}
                      value={draft.applicationReviewNotes}
                      onChange={(event) => updateDraft(item.id, "applicationReviewNotes", event.target.value)}
                      className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[#D1B064]"
                    />
                  </label>
                </div>

                <AdminDisclosure className="group rounded-md border border-slate-200 bg-slate-50">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-1.5 text-sm font-semibold text-slate-700 marker:hidden">
                    Advanced application data
                  </summary>
                  <div className="grid gap-3 border-t border-slate-200 p-4 lg:grid-cols-2">
                    {SECTION_KEYS.map((sectionKey) => (
                      <label key={`${item.id}-${sectionKey}`} className="space-y-1">
                        <span className="text-xs uppercase tracking-[0.08em] text-slate-500">{sectionKey} (JSON)</span>
                        <textarea
                          rows={8}
                          value={draft.sections?.[sectionKey] || "{}"}
                          onChange={(event) => updateSectionDraft(item.id, sectionKey, event.target.value)}
                          className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800"
                        />
                      </label>
                    ))}
                  </div>
                </AdminDisclosure>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => saveEmployee(item)}
                    disabled={saving}
                    className="inline-flex min-h-7 items-center rounded-md bg-[#D1B064] px-4 text-xs font-semibold text-slate-950 disabled:opacity-70"
                  >
                    {saving ? "Saving..." : "Save Employee Changes"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftById((current) => ({
                        ...current,
                        [item.id]: buildDraft(item),
                      }))
                    }
                    disabled={saving}
                    className="inline-flex min-h-7 items-center rounded-md border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-600 disabled:opacity-70"
                  >
                    Reset Draft
                  </button>
                  <p className="text-xs text-slate-500">
                    Approved {formatDateTime(item.approvedAt)} · Locked {formatDateTime(item.lockedAt)}
                  </p>
                </div>
                </div>
              </AdminDisclosure>
            );
          })
        )}
      </div>
      <AnimatePresence>{graphOpen ? <EmployeeGraphPanel items={items} onClose={()=>setGraphOpen(false)} onEmployeeUpdated={(item)=>{setItems((current)=>current.map((value)=>value.id===item.id?item:value));setDraftById((current)=>({...current,[item.id]:buildDraft(item)}));}} /> : null}</AnimatePresence>
    </section>
  );
}
