"use client";

import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ripplePress,WorkCount} from './WorkFlowMotion';

export function useTableSelection(ids) {
  const [selected,setSelected]=useState(new Set()),[menu,setMenu]=useState(null);
  const drag=useRef(null), suppress=useRef(false);
  const visible=ids.filter(id=>selected.has(id));
  useEffect(()=>{
    const end=()=>{drag.current=null;};
    const close=event=>{if(!event.target.closest?.('[data-table-actions]'))setMenu(null);};
    const escape=event=>{if(event.key==='Escape'){setMenu(null);setSelected(new Set());}};
    window.addEventListener('pointerup',end);
    window.addEventListener('pointercancel',end);
    window.addEventListener('pointerdown',close);
    window.addEventListener('keydown',escape);
    return ()=>{
      window.removeEventListener('pointerup',end);
      window.removeEventListener('pointercancel',end);
      window.removeEventListener('pointerdown',close);
      window.removeEventListener('keydown',escape);
    };
  },[]);
  function context(event,id){
    if(event.shiftKey)return;
    event.preventDefault();
    const targets=visible.includes(id)?visible:[id];
    setSelected(new Set(targets));
    setMenu({x:event.clientX,y:event.clientY,targets});
  }
  function row(id){
    return {
      'data-managed-table-row':true,
      'data-table-selected':selected.has(id)||undefined,
      onContextMenu:event=>context(event,id),
      onPointerDown:event=>{
        suppress.current=false;
        if(event.button!==0 || event.pointerType==='touch' || event.target.closest('button,a,input,select,textarea,[contenteditable],[role="combobox"]'))return;
        drag.current={id,base:event.ctrlKey||event.metaKey?visible:[],y:event.clientY};
        event.preventDefault();
      },
      onPointerMove:event=>{
        const from=drag.current;
        if(!from || !(event.buttons&1) || (!suppress.current && Math.abs(event.clientY-from.y)<5))return;
        suppress.current=true;
        const a=ids.indexOf(from.id),b=ids.indexOf(id);
        if(a>=0 && b>=0)setSelected(new Set([...from.base,...ids.slice(Math.min(a,b),Math.max(a,b)+1)]));
      },
      onClickCapture:event=>{
        if(!suppress.current)return;
        suppress.current=false;
        event.preventDefault();
        event.stopPropagation();
      },
    };
  }
  return {visible,menu,row,close:()=>setMenu(null),clear:()=>{setMenu(null);setSelected(new Set());},
    toggle:id=>setSelected(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;}),context};
}

export function TableActions({selection,actions}) {
  if(!selection.menu)return null;
  const {x,y,targets}=selection.menu;
  const menuActions=[...actions,{label:'Report bug',run:()=>window.dispatchEvent(new Event('rebuildit:report-bug'))}];
  return createPortal(<div data-table-actions aria-label="Selected row actions" className="fixed z-[1000] select-none text-slate-900 max-h-[80vh] w-52 overflow-auto rounded-lg border bg-white p-1 shadow-lg"
    style={{left:Math.max(4,Math.min(x,window.innerWidth-212)),top:Math.max(4,Math.min(y,window.innerHeight-Math.min(window.innerHeight*.8,42+menuActions.length*34)-4))}}
    onPointerDown={ripplePress} onContextMenu={event=>event.preventDefault()}>
    <p className="px-2 py-1 text-xs text-slate-500"><WorkCount value={targets.length}/> selected</p>
    {menuActions.map(({label,run,disabled})=><button type="button" key={label} disabled={disabled}
      className="block w-full rounded px-2 py-1.5 text-left text-sm text-slate-900 hover:bg-slate-100 focus-visible:bg-slate-100 disabled:opacity-40"
      onClick={()=>{selection.close();run(targets);}}>{label}</button>)}
  </div>,document.body);
}


// Read-only selection for ordinary dashboard tables. Feature-owned grids
// keep their own actions and selection state.
export function DashboardTableSelection() {
  const [menu,setMenu]=useState(null), [error,setError]=useState('');
  useEffect(()=>{
    const control='button,a,input,select,textarea,[contenteditable],[role="combobox"]';
    let selected=[],anchor=null,table=null,dragging=false,startY=0;
    function rowAt(event) {
      const row=event.target.closest?.('tbody tr');
      if(!row || row.closest('[data-managed-table-row],.work-flow-parity,[role="dialog"]') || !row.cells.length)return null;
      return row;
    }
    function select(rows){
      for(const row of selected)delete row.dataset.tableSelected;
      selected=rows;
      for(const row of rows)row.dataset.tableSelected='true';
    }
    function down(event){
      if(event.target.closest?.('[data-table-actions]'))return;
      setMenu(null);setError('');
      if(event.button!==0)return;
      dragging=false;
      const row=rowAt(event);
      if(!row){select([]);return;}
      if(event.pointerType==='touch' || event.target.closest(control))return;
      anchor=row;table=row.closest('table');startY=event.clientY;
    }
    function move(event){
      if(!anchor || !(event.buttons&1) || (!dragging && Math.abs(event.clientY-startY)<5))return;
      const row=rowAt(event);
      if(!row || row.closest('table')!==table)return;
      dragging=true;
      window.getSelection()?.removeAllRanges();
      const rows=Array.from(table.tBodies).flatMap(body=>Array.from(body.rows));
      const a=rows.indexOf(anchor),b=rows.indexOf(row);
      select(rows.slice(Math.min(a,b),Math.max(a,b)+1));
    }
    function up(){anchor=null;}
    function click(event){if(dragging){dragging=false;event.preventDefault();event.stopPropagation();}}
    function context(event){
      if(event.shiftKey || event.defaultPrevented)return;
      const row=rowAt(event);
      if(!row || event.target.closest(control))return;
      event.preventDefault();
      if(!selected.includes(row))select([row]);
      const text=selected.map(entry=>Array.from(entry.cells,cell=>cell.textContent.trim()).join('\t')).join('\n');
      setMenu({x:event.clientX,y:event.clientY,targets:selected,text});
    }
    function key(event){if(event.key==='Escape'){setMenu(null);select([]);}}
    document.addEventListener('pointerdown',down);
    document.addEventListener('pointermove',move);
    document.addEventListener('pointerup',up);
    document.addEventListener('pointercancel',up);
    document.addEventListener('click',click,true);
    document.addEventListener('contextmenu',context);
    document.addEventListener('keydown',key);
    return ()=>{
      select([]);
      document.removeEventListener('pointerdown',down);
      document.removeEventListener('pointermove',move);
      document.removeEventListener('pointerup',up);
      document.removeEventListener('pointercancel',up);
      document.removeEventListener('click',click,true);
      document.removeEventListener('contextmenu',context);
      document.removeEventListener('keydown',key);
    };
  },[]);
  return <>{error && <p role="alert" className="fixed bottom-4 left-4 z-[1000] rounded border bg-white p-3 text-sm">{error}</p>}
    <TableActions selection={{menu,close:()=>setMenu(null)}} actions={[
      {label:'Copy selected rows',run:async()=>{try{await navigator.clipboard.writeText(menu.text);}catch{setError('Unable to copy the selected rows.');}}},
    ]}/>
  </>;
}
