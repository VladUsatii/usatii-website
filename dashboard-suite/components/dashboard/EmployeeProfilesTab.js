"use client";

import { Camera, Loader2, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { EmployeeAvatar } from "@/components/shared/EmployeeAvatar";
import { employeeDisplayName, employeePosition } from "@/lib/employee-identity";
import { saveProfilePhoto, profilePhotoTypes } from "@/lib/profile-photo-client";

export function EmployeeProfilesTab() {
  const [items, setItems] = useState([]), [currentUserId, setCurrentUserId] = useState("");
  const [error, setError] = useState(""), [loading, setLoading] = useState(true), [uploading, setUploading] = useState(false);
  useEffect(() => { let active = true; fetch("/api/dashboard/employee-profiles", { cache: "no-store" }).then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.error || "Unable to load employee profiles."); if (active) { setItems(data.items || []); setCurrentUserId(data.currentUserId || ""); } }).catch((cause) => active && setError(cause.message)).finally(() => active && setLoading(false)); return () => { active = false; }; }, []);
  async function uploadPhoto(file) { if (!file) return; setUploading(true); setError(""); try { const profilePhotoUrl = await saveProfilePhoto(file); setItems((current)=>current.map((person)=>person.id===currentUserId?{...person,profilePhotoUrl}:person)); } catch (cause) { setError(String(cause?.message || "Unable to upload profile photo.")); } finally { setUploading(false); } }
  useEffect(()=>{if(items.length){const id=new URLSearchParams(location.search).get("employeeId");if(id)document.getElementById("employee-"+id)?.scrollIntoView({block:"center"});}},[items]);
  async function printProfile(person) {
    const sheet = window.open("", "_blank");
    if (!sheet) { setError("Allow pop-ups to print a profile."); return; }
    sheet.opener = null;
    sheet.document.title = person.name || "Employee profile";
    sheet.document.body.textContent = "Preparing employee profile…";
    try {
      const response = await fetch("/api/dashboard/employee-profiles?employee=" + encodeURIComponent(person.id), {cache:"no-store"});
      const data = await response.json();
      if (!response.ok || !data.items?.[0]) throw new Error("Unable to load employee metadata.");
      const heading = sheet.document.createElement("h1");
      heading.textContent = person.name;
      const doc=sheet.document;
      const style=doc.createElement("style");
      style.textContent="@page{margin:16mm}body{font:12px/1.5 system-ui;color:#172032}h1{font-size:24px}h2{font-size:15px;margin:20px 0 5px;break-after:avoid}dl{margin:0}dl>div{display:grid;grid-template-columns:35% 1fr;gap:10px;border-bottom:1px solid #ddd;padding:4px 0;break-inside:avoid}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}dt{color:#465363}";
      doc.head.append(style);
      const report=doc.createDocumentFragment();
      function section(title,object){
        const h=doc.createElement("h2"), list=doc.createElement("dl");
        h.textContent=title;report.append(h,list);
        for(const [key,value] of Object.entries(object)){
          const label=key.replace(/([a-z])([A-Z])/g,"$1 $2").replaceAll("_"," ");
          if(value && typeof value==="object" && Object.keys(value).length){section(title+" / "+label,value);continue;}
          const row=doc.createElement("div"),term=doc.createElement("dt"),description=doc.createElement("dd");
          term.textContent=label;description.textContent=value==null || value===""?"—":typeof value==="object"?"None":String(value);
          row.append(term,description);list.append(row);
        }
      }
      section("Employee profile",data.items[0]);
      doc.body.replaceChildren(heading,report);
      sheet.print();
    } catch (cause) { sheet.close(); setError(cause.message); }
  }
  if (loading) return <div className="min-h-48 animate-pulse rounded-2xl bg-white" aria-label="Loading employee profiles" />;
  return <section className="space-y-4">{error?<p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>:null}<div className="grid gap-4 lg:grid-cols-2">{items.map((person)=><article id={"employee-"+person.id} key={person.id} className="relative rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><button type="button" className="absolute right-3 top-3 rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label={`Print profile for ${person.name}`} onClick={()=>printProfile(person)}><Printer size={16}/></button><div className="flex flex-col items-center text-center"><div className="relative"><EmployeeAvatar person={person} size="xl" />{person.id===currentUserId?<label className="absolute -bottom-1 -right-1 grid h-8 w-8 cursor-pointer place-items-center rounded-full bg-[#F5EBCF] text-[#806421] shadow-sm ring-2 ring-white transition hover:bg-[#ECDDAD] focus-within:ring-[#D1B064]" title="Upload profile photo">{uploading?<Loader2 className="h-4 w-4 animate-spin"/>:<Camera className="h-4 w-4"/>}<input type="file" accept={profilePhotoTypes} className="sr-only" disabled={uploading} onChange={(event)=>uploadPhoto(event.target.files?.[0])}/></label>:null}</div><h3 className="mt-3 font-semibold text-slate-950">{employeeDisplayName(person.name,person.email)}</h3><p className="text-sm text-slate-400">{employeePosition(person)}</p><p className="mt-1 text-xs text-slate-500">{person.email}</p></div><dl className="mt-5 grid grid-cols-2 gap-3 text-sm"><div><dt className="text-slate-500">Department</dt><dd className="font-medium">{person.department||"Not set"}</dd></div><div><dt className="text-slate-500">Trade</dt><dd className="font-medium">{person.application?.summaryTrade||"Not set"}</dd></div><div><dt className="text-slate-500">Experience</dt><dd className="font-medium">{person.application?.summaryYearsExperience==null?"Not set":`${person.application.summaryYearsExperience} years`}</dd></div><div><dt className="text-slate-500">Availability</dt><dd className="font-medium">{person.application?.summaryAvailability||"Not set"}</dd></div></dl></article>)}</div></section>;
}
