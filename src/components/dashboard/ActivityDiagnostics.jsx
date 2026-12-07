"use client";
import { useState } from "react";
import { Activity } from "lucide-react";
import WorkWindow from "./WorkWindow";
import AIActivityDisclosure from "./AIActivityDisclosure";

function Detail({ value }) {
  if (value && typeof value === "object")
    return (
      <dl className="space-y-1">
        {Object.entries(value)
          .filter(
            ([key]) =>
              !/password|secret|token|credential|authorization|cookie|private.reason/i.test(
                key,
              ),
          )
          .map(([key, item]) => (
            <div key={key}>
              {item && typeof item === "object" ? (
                <AIActivityDisclosure label={key.replaceAll("_", " ")}>
                  <Detail value={item} />
                </AIActivityDisclosure>
              ) : (
                <>
                  <dt className="text-xs text-neutral-500">
                    {key.replaceAll("_", " ")}
                  </dt>
                  <dd className="whitespace-pre-wrap break-words">
                    <Detail value={item} />
                  </dd>
                </>
              )}
            </div>
          ))}
      </dl>
    );
  const text = String(value ?? "—");
  return /^(https?:\/\/|\/(?!\/))/.test(text) ? (
    <a className="underline" href={text} target="_blank" rel="noreferrer">
      {text}
    </a>
  ) : (
    text
  );
}
export default function ActivityDiagnostics({ data, children }) {
  const [menu, setMenu] = useState(null),
    [open, setOpen] = useState(false);
  return (
    <div
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setMenu({
          left: Math.min(event.clientX, innerWidth - 180),
          top: Math.min(event.clientY, innerHeight - 45),
        });
      }}
    >
      {children}
      {menu && (
        <>
          <button
            aria-label="Dismiss activity menu"
            className="fixed inset-0 z-50 cursor-default"
            onClick={() => setMenu(null)}
          />
          <button
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Escape") setMenu(null);
            }}
            className="fixed z-[51] flex gap-2 rounded-lg border bg-white px-3 py-2 text-sm shadow-lg"
            style={menu}
            onClick={() => {
              setMenu(null);
              setOpen(true);
            }}
          >
            <Activity size={16} />
            Diagnose an issue
          </button>
        </>
      )}
      {open && (
        <WorkWindow title="Activity diagnostics" onClose={() => setOpen(false)}>
          <div className="overflow-auto p-5 text-sm text-neutral-700">
            <Detail value={data} />
          </div>
        </WorkWindow>
      )}
    </div>
  );
}
