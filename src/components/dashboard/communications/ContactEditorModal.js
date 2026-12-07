"use client";
import DateInput from "@/components/ui/DateTimeSelector";

import SiteSelect from "@/components/ui/Selector";


import { X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  CONTACT_PRIORITY_VALUES,
  CONTACT_STATUS_VALUES,
  CONTACT_TAG_SUGGESTIONS,
  normalizeContactTags,
} from "@/lib/communications/contact-meta";
import { normalizePhoneToE164 } from "@/lib/communications/normalizePhone";

const EMPTY_FORM = {
  name: "",
  company: "",
  role: "",
  phone: "",
  email: "",
  address: "",
  accessScope: "everyone",
  status: "new",
  priority: "normal",
  tagsText: "",
  relationshipOwnerUserId: "",
  accountId: "",
  customPropertiesJson: {},
  callerIdentityJson: {},
};

const fieldClass = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-teal-500 focus:ring-4 focus:ring-teal-500/10";
const labelClass = "space-y-1.5 text-sm font-medium text-slate-700";


function updateCustomFieldValue(setDraft, key, value) {
  setDraft((current) => ({
    ...current,
    customPropertiesJson: {
      ...(current.customPropertiesJson || {}),
      [key]: value,
    },
  }));
}

function renderCustomField(field, draft, setDraft) {
  const value = draft.customPropertiesJson?.[field.key] ?? "";
  const commonClass = `${fieldClass} py-2`;

  if (field.fieldType === "textarea") {
    return (
      <textarea
        value={value}
        onChange={(event) => updateCustomFieldValue(setDraft, field.key, event.target.value)}
        className={`${commonClass} min-h-24 resize-y`}
      />
    );
  }

  if (field.fieldType === "select") {
    return (
      <SiteSelect
        value={value}
        onChange={(event) => updateCustomFieldValue(setDraft, field.key, event.target.value)}
        className={commonClass}
      >
        <option value="">Select…</option>
        {(field.optionsJson || []).map((option) => (
          <option key={`${field.id}-${option}`} value={option}>
            {option}
          </option>
        ))}
      </SiteSelect>
    );
  }

  return (
    <DateInput
      type={
        field.fieldType === "number" ? "number"
        : field.fieldType === "date" ? "date"
        : field.fieldType === "email" ? "email"
        : field.fieldType === "phone" ? "tel"
        : "text"
      }
      value={value}
      onChange={(event) => updateCustomFieldValue(setDraft, field.key, event.target.value)}
      className={commonClass}
    />
  );
}

export function ContactEditorModal({
  open = false,
  initialContact = null,
  canWrite = false,
  teamMembers = [],
  accounts = [],
  customFieldDefinitions = [],
  onClose = null,
  onSave = null,
}) {
  const [draft, setDraft] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    if (!open) return;
    setFormError("");
    setDraft({
      name: initialContact?.name || "",
      company: initialContact?.company || "",
      role: initialContact?.role || "",
      phone: initialContact?.phone || "",
      email: initialContact?.email || "",
      address: initialContact?.address || "",
      accessScope: initialContact?.accessScope || "everyone",
      status: initialContact?.status || "new",
      priority: initialContact?.priority || "normal",
      tagsText: (initialContact?.tags || []).join(", "),
      relationshipOwnerUserId: initialContact?.relationshipOwnerUserId || "",
      accountId: initialContact?.accountId || "",
      customPropertiesJson: initialContact?.customPropertiesJson || {},
      callerIdentityJson: initialContact?.callerIdentityJson || {},
    });
  }, [initialContact, open]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !saving) onClose?.();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose, open, saving]);

  if (!open) return null;

  async function handleSubmit(event) {
    event.preventDefault();
    if (!canWrite || saving) return;

    const name = String(draft.name || "").trim();
    const phone = String(draft.phone || "").trim();
    if (!name) {
      setFormError("Enter a contact name.");
      return;
    }
    if (phone && !normalizePhoneToE164(phone)) {
      setFormError("Enter a valid phone number, or leave the phone field blank.");
      return;
    }

    setFormError("");
    setSaving(true);
    try {
      const ok = await onSave?.({
        ...draft,
        name,
        phone,
        relationshipOwnerUserId: draft.relationshipOwnerUserId || null,
        accountId: draft.accountId || null,
        tags: normalizeContactTags(draft.tagsText),
      });
      if (ok !== false) {
        onClose?.();
      }
    } finally {
      setSaving(false);
    }
  }

  function toggleSuggestedTag(tag) {
    setDraft((current) => {
      const currentTags = normalizeContactTags(current.tagsText);
      const hasTag = currentTags.some((item) => item.toLowerCase() === tag.toLowerCase());
      const nextTags = hasTag
        ? currentTags.filter((item) => item.toLowerCase() !== tag.toLowerCase())
        : [...currentTags, tag];
      return {
        ...current,
        tagsText: nextTags.join(", "),
      };
    });
  }

  const activeCustomFields = (customFieldDefinitions || [])
    .filter((field) => field.isActive !== false && field.key)
    .sort((left, right) => Number(left.sortOrder || 0) - Number(right.sortOrder || 0));
  const selectedTags = normalizeContactTags(draft.tagsText);

  const textFields = [
    { key: "name", label: "Name", required: true, fullWidth: true, placeholder: "First and last name", autoComplete: "name" },
    { key: "phone", label: "Phone", type: "tel", autoComplete: "tel" },
    { key: "email", label: "Email", type: "email", autoComplete: "email" },
    { key: "company", label: "Company", autoComplete: "organization" },
    { key: "role", label: "Role", autoComplete: "organization-title" },
    { key: "address", label: "Address", fullWidth: true, autoComplete: "street-address" },
  ];
  const selections = [
    { key: "status", label: "Status", options: CONTACT_STATUS_VALUES.map(value => ({ value, label: value.charAt(0).toUpperCase()+value.slice(1) })) },
    { key: "priority", label: "Priority", options: CONTACT_PRIORITY_VALUES.map(value => ({ value, label: value.charAt(0).toUpperCase()+value.slice(1) })) },
    { key: "relationshipOwnerUserId", label: "Owner", options: [{ value: "", label: "Unassigned" }, ...teamMembers.map(member => ({ value: member.id, label: member.name }))] },
    { key: "accountId", label: "Account", options: [{ value: "", label: "No grouped account" }, ...accounts.map(account => ({ value: account.id, label: account.name }))] },
    { key: "accessScope", label: "Access", fullWidth: true, options: [{ value: "everyone", label: "Everyone" }, { value: "private", label: "Private to creator" }, { value: "specific_users", label: "Specific staff users" }] },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-3 backdrop-blur-sm sm:p-6" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose?.(); }}>
      <form onSubmit={handleSubmit} aria-label={initialContact ? "Edit contact" : "Create contact"} className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <header className="flex items-center justify-between gap-4 border-b border-slate-100 px-5 py-4 sm:px-6">
          <h3 className="text-xl font-semibold tracking-tight text-slate-950">{initialContact ? "Edit contact" : "Create contact"}</h3>
          <button type="button" onClick={() => onClose?.()} aria-label="Close contact editor" className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"><X className="h-5 w-5" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          <div className="grid gap-4 sm:grid-cols-2">
            {textFields.map(field => <label key={field.key} className={`${labelClass} ${field.fullWidth ? "sm:col-span-2" : ""}`}>
              <span>{field.label}</span>
              <input type={field.type || "text"} required={field.required} autoComplete={field.autoComplete} placeholder={field.placeholder} value={draft[field.key]} onChange={event => setDraft(current => ({ ...current, [field.key]: event.target.value }))} className={fieldClass} />
            </label>)}
            {selections.map(field => <label key={field.key} className={`${labelClass} ${field.fullWidth ? "sm:col-span-2" : ""}`}>
              <span>{field.label}</span>
              <SiteSelect value={draft[field.key]} onChange={event => setDraft(current => ({ ...current, [field.key]: event.target.value }))} className={fieldClass}>
                {field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </SiteSelect>
            </label>)}
            <div className="space-y-2 sm:col-span-2">
              <label className={`block ${labelClass}`}><span>Tags</span><input value={draft.tagsText} onChange={event => setDraft(current => ({ ...current, tagsText: event.target.value }))} className={fieldClass} placeholder="Comma-separated tags" /></label>
              <div className="flex flex-wrap gap-2">{CONTACT_TAG_SUGGESTIONS.map(tag => {
                const active = selectedTags.some(item => item.toLowerCase() === tag.toLowerCase());
                return <button key={tag} type="button" aria-pressed={active} onClick={() => toggleSuggestedTag(tag)} className={`rounded-full border px-2 py-1 text-xs font-medium ${active ? "border-blue-200 bg-blue-50 text-blue-800" : "border-slate-200 bg-slate-50 text-slate-600"}`}>{tag}</button>;
              })}</div>
            </div>
            {activeCustomFields.map(field => <label key={field.id} className={`${labelClass} ${field.fieldType === "textarea" ? "sm:col-span-2" : ""}`}>
              <span>{field.label}{field.isRequired ? " *" : ""}</span>
              {renderCustomField(field, draft, setDraft)}
            </label>)}
          </div>
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-5 py-4 sm:px-6">
          {formError ? <p role="alert" className="mr-auto text-sm font-medium text-rose-700">{formError}</p> : null}
          <button type="button" onClick={() => onClose?.()} className="h-10 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={!canWrite || saving} className="h-10 rounded-lg bg-teal-600 px-5 text-sm font-semibold text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:bg-slate-300">{saving ? "Saving…" : initialContact ? "Save contact" : "Create contact"}</button>
        </div>
      </form>
    </div>
  );
}
