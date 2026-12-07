"use client";
import FilterPopover from "@/components/ui/FilterPopover";
import selectorStyles from "@/components/ui/Selector.module.css";
import PMDigestIcon from "./PMDigestIcon";
import MenuDisclosure from "@/components/ui/MenuDisclosure";

import AnimatedMenu from "@/components/ui/AnimatedMenu";
import { AnimatePresence } from "framer-motion";

import SiteSelect from "@/components/ui/Selector";


import { useEffect, useMemo, useState } from "react";
import { Archive, ArchiveRestore, Folder, MoreHorizontal, Pencil, Plus, Search, SquarePen, Star, X } from "lucide-react";

export default function AIChatSidebar({ conversations, activeId, onSelect, onNew, onRename, onClose, renderChatActions, onRestore, onFolderContextChange, folderRevision = 0 }) {

  const [editingId, setEditingId] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [folders, setFolders] = useState([]);
  const [placements, setPlacements] = useState([]);
  const [folderEdit, setFolderEdit] = useState(null);
  const [folderName, setFolderName] = useState("");
  async function loadFolders() {
    const response = await fetch("/api/ai/folders", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load folders.");
    setFolders(data.folders || []);
    setPlacements(data.placements || []);
  }
  useEffect(() => { let active = true;
    fetch("/api/ai/folders", { cache: "no-store" }).then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load folders.");
      if (active) { setFolders(data.folders || []); setPlacements(data.placements || []); }
    }).catch((cause) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [folderRevision]);
  useEffect(() => {
    if (!activeId) return;
    const folderId = placements.find(item => item.conversationId === activeId)?.folderId;
    onFolderContextChange?.(folders.find(folder => folder.id === folderId) || null);
  }, [activeId, folders, placements, onFolderContextChange]);
  async function folderAction(payload) {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/ai/folders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to update folder.");
      await loadFolders(); setFolderEdit(null); setFolderName(""); return true;
    } catch (cause) { setError(cause.message); } finally { setBusy(false); }
  }
  const groups = useMemo(() => {
    const visible = conversations.filter(chat => !chat.archivedAt);
    const placement = new Map(placements.map((item) => [item.conversationId, item.folderId]));
    return [{ label: "Pinned", chats: visible.filter((chat) => chat.starred).sort((a,b)=>Number(Boolean(b.state?.pmDigest))-Number(Boolean(a.state?.pmDigest))||String(b.state?.pmDigest?.day||"").localeCompare(String(a.state?.pmDigest?.day||""))) },
      ...folders.map((folder) => ({ label: folder.name, folderId: folder.id, chats: visible.filter((chat) => !chat.starred && placement.get(chat.id) === folder.id) })),
      { label: "Recent", chats: visible.filter((chat) => !chat.starred && !placement.has(chat.id)) }];
  }, [conversations, folders, placements]);

  async function saveTitle(event) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await onRename(editingId, title.trim());
      setEditingId("");
    } catch (cause) {
      setError(cause.message || "Unable to rename chat.");
    } finally {
      setBusy(false);
    }
  }

  return <aside aria-label="Chat history" className="flex h-full ai-history-sidebar shrink-0 flex-col border-r border-neutral-200 bg-[#fafafa]">
    <header className="relative flex flex-wrap items-center gap-1 px-2 py-2">
      <button type="button" onClick={() => onNew()} className="ai-sidebar-command mr-auto"><SquarePen size={15}/>New chat</button>
      {[false,true].map(archived=><FilterPopover key={String(archived)} iconOnly icon={archived?Archive:Search} label={archived?"Archived chats":"Search chats"} menuClassName="absolute inset-x-2 top-full z-40 border p-1.5">
        {close=><ChatPicker chats={conversations.filter(chat=>Boolean(chat.archivedAt)===archived)} archived={archived} onChoose={async chat=>{
          if(archived) await onRestore(chat); else onSelect(chat.id);
          close();
        }}/>}
      </FilterPopover>)}
      <FilterPopover iconOnly icon={Folder} label="New folder" menuClassName="absolute inset-x-2 top-full z-40 border p-2">
        {close=><form onSubmit={async event=>{event.preventDefault();const name=new FormData(event.currentTarget).get("name").trim();if(name && await folderAction({action:"create",name}))close();}}>
          <label className={selectorStyles.search}><Folder size={14}/><input autoFocus required maxLength={160} name="name" aria-label="Folder name" placeholder="Folder name"/></label>
          <button disabled={busy} className={selectorStyles.option}><Plus size={14}/>Create folder</button>
        </form>}
      </FilterPopover>
      {onClose && <button aria-label="Close chat history" onClick={onClose}><X size={16}/></button>}
    </header>
    {folderEdit ? <form className="mx-4 flex gap-2 py-2" onSubmit={(event) => {event.preventDefault();folderAction({...folderEdit,name:folderName});}}><input autoFocus aria-label="Folder name" required maxLength={160} value={folderName} onChange={(event) => setFolderName(event.target.value)} className="min-w-0 flex-1 rounded border px-2 py-1 text-sm"/><button disabled={busy} className="text-xs">Save</button><button type="button" aria-label="Cancel folder edit" onClick={() => setFolderEdit(null)}><X size={14}/></button></form> : null}
    {error ? <p role="alert" className="px-4 text-sm text-rose-700">{error}</p> : null}
    <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-5">{groups.map((group) => (group.chats.length || group.folderId) ? <section key={group.folderId || group.label} className="mt-4"><div className="flex items-center justify-between px-3 pb-2"><h2 className="text-xs font-medium text-slate-500">{group.folderId ? <button type="button" title={`New chat in ${group.label}`} onClick={() => onNew({id:group.folderId,name:group.label})} className="flex items-center gap-2 hover:text-neutral-900"><Folder size={14}/>{group.label}</button> : group.label}</h2>{<AnimatePresence>{group.folderId ? <MenuDisclosure className="relative"><summary aria-label={`Folder actions for ${group.label}`} className="cursor-pointer list-none"><MoreHorizontal size={14}/></summary><AnimatedMenu className="absolute right-0 z-30 w-44 rounded-lg border bg-white p-2 shadow-lg"><button type="button" onClick={() => {setFolderEdit({action:"rename",folderId:group.folderId});setFolderName(group.label);}} className="block w-full px-2 py-2 text-left text-xs">Rename folder</button><button type="button" disabled={busy} onClick={() => folderAction({action:"delete",folderId:group.folderId})} className="block w-full px-2 py-2 text-left text-xs">Remove folder, keep chats</button></AnimatedMenu></MenuDisclosure> : null}</AnimatePresence>}</div>{group.chats.map((chat) => <div key={chat.id} className={`group flex items-center rounded-xl ${activeId === chat.id ? "bg-slate-200/70" : "hover:bg-slate-200/50"}`}>
      {<AnimatePresence>{editingId === chat.id ? <form onSubmit={saveTitle} className="flex min-w-0 flex-1 gap-1 p-2"><input autoFocus aria-label="Chat title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-sm"/><button disabled={busy} className="text-xs font-semibold">Save</button><button type="button" aria-label="Cancel rename" onClick={() => setEditingId("")}><X size={14}/></button></form> : <><button type="button" aria-current={activeId === chat.id ? "page" : undefined} disabled={Boolean(chat.archivedAt)} onClick={() => onSelect(chat.id)} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-sm">{chat.state?.pmDigest ? <PMDigestIcon size={17} className="shrink-0 text-[#9b7a2f]"/> : chat.starred ? <Star size={14} className="shrink-0 text-[#9b7a2f]"/> : null}<span className="truncate">{chat.title || "New chat"}</span></button><MenuDisclosure className="relative mr-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"><summary aria-label={`Actions for ${chat.title || "New chat"}`} className="cursor-pointer list-none rounded p-1.5 text-slate-500 hover:bg-slate-300"><MoreHorizontal size={16}/></summary><AnimatedMenu className="absolute right-0 z-30 w-40 rounded-lg border bg-white p-1 shadow-lg">{chat.archivedAt ? <button type="button" onClick={() => onRestore(chat)} className="flex w-full items-center gap-2 rounded px-3 py-1.5 text-left text-sm hover:bg-slate-100"><ArchiveRestore size={14}/>Restore chat</button> : <><button type="button" disabled={!chat.isOwner} onClick={() => {setEditingId(chat.id);setTitle(chat.title || "New chat");}} className="flex w-full items-center gap-2 rounded px-3 py-1.5 text-left text-sm hover:bg-slate-100"><Pencil size={14}/>Rename</button>{renderChatActions?.(chat)}<label className="block px-2 py-2 text-xs">Move to folder<SiteSelect aria-label={`Folder for ${chat.title || "New chat"}`} disabled={busy} value={placements.find((item) => item.conversationId === chat.id)?.folderId || ""} onChange={(event) => folderAction({action:"move",conversationId:chat.id,folderId:event.target.value})} className="mt-1 w-full rounded border p-1"><option value="">Recent chats</option>{folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}</SiteSelect></label></>}</AnimatedMenu></MenuDisclosure></>}</AnimatePresence>}
    </div>)}</section> : null)}{!groups.some((group) => group.chats.length) ? <p className="px-3 py-6 text-sm text-slate-500">Your chats will appear here.</p> : null}</nav>
  </aside>;
}

function ChatPicker({chats, archived, onChoose}) {
  const [query,setQuery]=useState("");
  const matches=chats.filter(chat=>(chat.title || "New chat").toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <label className={selectorStyles.search}><Search size={14}/><input autoFocus aria-label={archived?"Search archived chats":"Find chat"} placeholder={archived?"Search archived chats":"Search chats"} value={query} onChange={event=>setQuery(event.target.value)}/></label>
    <div className="max-h-64 overflow-y-auto">{matches.map(chat=><button type="button" className={selectorStyles.option} key={chat.id} onClick={()=>onChoose(chat)}>{archived&&<ArchiveRestore size={14}/>}<span>{archived?"Restore ":""}{chat.title || "New chat"}</span></button>)}
    {!matches.length&&<p className={selectorStyles.empty}>{archived&&!query?"No archived chats.":"No matching chats."}</p>}</div>
  </>;
}
