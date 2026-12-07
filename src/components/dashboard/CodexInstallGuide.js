"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Check, Copy, Download } from "lucide-react";
import { useState } from "react";
import WorkWindow from "./WorkWindow";
import styles from "./WorkDialogs.module.css";

const downloadUrl = "/api/ai/codex-plugin/";
const steps = [
  {
    title: "Unzip the download",
    description: "Extract rebuildit-codex.zip in Downloads. Keep the extracted folder named rebuildit-codex.",
  },
  {
    title: "Install the plugin",
    description: "Open Terminal and run these commands. If you extracted the folder somewhere else, use that folder’s path in the first command.",
    code: 'codex plugin marketplace add "$HOME/Downloads/rebuildit-codex" &&\n  codex plugin add rebuildit@rebuildit-team',
  },
  {
    title: "Connect your REBUILDIT account",
    description: "Run this command. When your browser opens, sign in if prompted, then select the card with your name.",
    code: "codex mcp login rebuildit --oauth-client-registration dcr --scopes rebuildit:operations",
  },
  {
    title: "Try it in Codex",
    description: "Open a new Codex chat, select REBUILDIT from the @ picker, and ask it to list your Work Flow boards.",
  },
];

function CopyableCommand({ code }) {
  const [status, setStatus] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setStatus("Copied");
    } catch {
      setStatus("Select and copy the command manually.");
    }
  }

  return (
    <div className="mt-3 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <pre className="min-w-0 flex-1 overflow-x-auto text-xs leading-6 text-slate-900"><code>{code}</code></pre>
      <button type="button" onClick={copy} aria-label={status === "Copied" ? "Copied" : "Copy commands"} className="shrink-0 rounded-md border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-100">
        {status === "Copied" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
      </button>
      <span role="status" className={status === "Copied" ? "sr-only" : "text-xs text-slate-600"}>{status}</span>
    </div>
  );
}

export default function CodexInstallGuide() {
  const [open, setOpen] = useState(false);
  const reduceMotion = useReducedMotion();

  return (
    <>
      <a
        href={downloadUrl}
        download
        onClick={() => setOpen(true)}
        className="relative isolate inline-flex min-h-10 items-center gap-2 overflow-hidden rounded-full border border-[#b18217] bg-linear-to-b from-[#996900] to-[#755000] px-4 text-sm font-semibold text-[#fff]! shadow-[inset_0_1px_0_#ffe08a,0_2px_5px_#75500033] transition-shadow hover:shadow-[inset_0_1px_0_#ffe08a,0_3px_9px_#75500055] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#755000]"
      >
        {!reduceMotion && (
          <motion.span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 -z-10 w-full bg-linear-to-r from-transparent via-white/15 to-transparent"
            initial={{ x: "-110%", skewX: -20 }}
            animate={{ x: "110%" }}
            transition={{ duration: 1.1, ease: "easeInOut", repeat: Infinity, repeatDelay: 4 }}
          />
        )}
        <Download size={15} aria-hidden="true" />
        Install REBUILDIT for Codex
      </a>
      {open && (
        <WorkWindow title="Install REBUILDIT for Codex" onClose={() => setOpen(false)} wide maxWidth={620} footer={<a href={downloadUrl} download className={styles.button}>Download again</a>}>
          <div className={styles.body}>
            <p className="mb-6 text-sm text-slate-600">
              This setup uses the Codex command line once. If Terminal can’t find <code>codex</code>, <a href="https://learn.chatgpt.com/docs/cli" target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">install the Codex CLI</a> first.
            </p>
            <ol className="ml-3 space-y-6 border-l border-slate-200">
              {steps.map((step, index) => (
                <li key={step.title} className="relative pl-6">
                  <span aria-hidden="true" className="absolute -left-3 grid size-6 place-items-center rounded-full border border-slate-200 bg-white text-xs font-semibold text-slate-700">{index + 1}</span>
                  <h3 className="font-sans text-sm font-semibold tracking-normal text-slate-950">{step.title}</h3>
                  <p className="mt-1 text-sm text-slate-600">{step.description}</p>
                  {step.code && <CopyableCommand code={step.code} />}
                </li>
              ))}
            </ol>
          </div>
        </WorkWindow>
      )}
    </>
  );
}
