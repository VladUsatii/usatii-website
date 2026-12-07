"use client";

import { ArrowLeft, Printer } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { buildInventoryPrintJobStorageKey, INVENTORY_PRINT_PRESET } from "@/lib/inventory-print";
import { normalizeInventoryQrValue } from "@/lib/inventory-barcodes";

function readPrintJob(jobId) {
  if (!jobId || typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(buildInventoryPrintJobStorageKey(jobId));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function LabelSheet({ item, project }) {
  const qrValue = normalizeInventoryQrValue(item?.barcodeValue || "");
  const itemName = item?.itemName || "Inventory Item";
  const projectName = project?.displayName || project?.projectCode || "Inventory";
  const projectCode = project?.projectCode || "Project";

  return (
    <article
      className="inventory-print-sheet flex flex-col overflow-hidden border border-slate-300 bg-white shadow-sm"
      style={{
        width: INVENTORY_PRINT_PRESET.pageWidthCss,
        height: INVENTORY_PRINT_PRESET.pageHeightCss,
        padding: INVENTORY_PRINT_PRESET.contentPaddingCss,
      }}
    >
      <div>
        <div className="min-w-0">
          <p className="truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
            Item Code
          </p>
          <p className="mt-1 break-all font-mono text-[22px] font-semibold leading-[1.05] tracking-[0.04em] text-black">
            {qrValue}
          </p>
          <p className="mt-2 line-clamp-2 text-[15px] font-semibold leading-[1.08] text-slate-700">
            {itemName}
          </p>
        </div>
      </div>

      <div className="mt-[0.16in] flex flex-1 items-center justify-center border-y border-slate-300 py-[0.14in]">
        <QRCodeSVG
          value={qrValue}
          size={256}
          level="M"
          marginSize={1}
          bgColor="#FFFFFF"
          fgColor="#000000"
          title={`QR code ${qrValue}`}
          className="block"
          style={{
            width: INVENTORY_PRINT_PRESET.qrSizeCss,
            height: INVENTORY_PRINT_PRESET.qrSizeCss,
            imageRendering: "pixelated",
          }}
        />
      </div>

      <div className="mt-[0.14in] space-y-2">
        <div className="grid grid-cols-[minmax(0,1fr)_0.7in] gap-3 border-t-2 border-black pt-2 text-[11px] text-slate-600">
          <div className="min-w-0 space-y-0.5">
            <p className="uppercase tracking-[0.08em]">Project</p>
            <p className="truncate text-[22px] font-bold leading-none text-black">{projectName}</p>
            <p className="truncate font-mono text-[13px] font-semibold tracking-[0.05em] text-slate-600">{projectCode}</p>
          </div>
          <div className="min-w-0 text-right">
            <p className="uppercase tracking-[0.08em]">Qty</p>
            <p className="text-[18px] font-bold leading-none text-black">{Number(item?.quantity || 1).toLocaleString()}</p>
          </div>
        </div>
      </div>
    </article>
  );
}

export function InventoryPrintClient() {
  const searchParams = useSearchParams();
  const [printJob, setPrintJob] = useState(null);
  const [loadError, setLoadError] = useState("");
  const jobId = String(searchParams?.get("job") || "").trim();

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const handle = window.setTimeout(() => {
      const nextJob = readPrintJob(jobId);
      if (!nextJob) {
        setPrintJob(null);
        setLoadError("The print job could not be found on this device.");
        return;
      }
      setPrintJob(nextJob);
      setLoadError("");
    }, 0);

    return () => window.clearTimeout(handle);
  }, [jobId]);

  useEffect(() => {
    if (!printJob || typeof window === "undefined") return undefined;
    const handle = window.setTimeout(() => {
      window.print();
    }, 180);
    return () => window.clearTimeout(handle);
  }, [printJob]);

  const items = useMemo(() => (Array.isArray(printJob?.items) ? printJob.items : []), [printJob]);
  const project = printJob?.project || null;
  const labelSizeText = `${INVENTORY_PRINT_PRESET.labelWidthMm}x${INVENTORY_PRINT_PRESET.labelHeightMm}mm`;

  function handleBack() {
    if (typeof window === "undefined") return;
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    window.location.assign("/dashboard/?tab=inventory");
  }

  return (
    <>
      <style jsx global>{`
        @page {
          size: ${INVENTORY_PRINT_PRESET.pageWidthCss} ${INVENTORY_PRINT_PRESET.pageHeightCss};
          margin: 0;
        }

        @media print {
          * {
            box-sizing: border-box !important;
          }

          html {
            width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            min-width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            max-width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
          }

          html,
          body {
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
          }

          body {
            width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            min-width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            max-width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }

          .inventory-print-toolbar {
            display: none !important;
          }

          .inventory-print-page {
            width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            min-width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            max-width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            min-height: 0 !important;
            height: auto !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            overflow: visible !important;
          }

          .inventory-print-stack {
            display: block !important;
            width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            max-width: none !important;
            margin: 0 !important;
            gap: 0 !important;
          }

          .inventory-print-sheet {
            display: flex !important;
            width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            min-width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            max-width: ${INVENTORY_PRINT_PRESET.pageWidthCss} !important;
            height: ${INVENTORY_PRINT_PRESET.pageHeightCss} !important;
            min-height: ${INVENTORY_PRINT_PRESET.pageHeightCss} !important;
            max-height: ${INVENTORY_PRINT_PRESET.pageHeightCss} !important;
            margin: 0 !important;
            padding: ${INVENTORY_PRINT_PRESET.contentPaddingCss} !important;
            border: none !important;
            box-shadow: none !important;
            overflow: hidden !important;
            page-break-inside: avoid;
            break-inside: avoid;
            page-break-after: always;
            break-after: page;
          }

          .inventory-print-sheet:last-child {
            page-break-after: auto;
            break-after: auto;
          }
        }
      `}</style>

      <main className="inventory-print-page min-h-screen bg-[#F4EFE4] px-4 py-4 sm:px-6">
        <div className="inventory-print-toolbar mx-auto mb-4 flex max-w-5xl flex-wrap items-center justify-between gap-3 border border-slate-300 bg-white px-3 py-3">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.08em] text-slate-900">
              {INVENTORY_PRINT_PRESET.printerName} Label Print
            </p>
            <p className="mt-1 text-sm text-slate-600">
              {INVENTORY_PRINT_PRESET.labelName} preset ({labelSizeText})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex min-h-10 items-center rounded-full border border-slate-300 bg-white px-4 text-xs font-semibold uppercase tracking-[0.08em] text-slate-700"
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-10 items-center rounded-full border border-[#D1B064] bg-[#FFF8E5] px-4 text-xs font-semibold uppercase tracking-[0.08em] text-slate-950 hover:bg-[#F7EAC2]"
            >
              <Printer className="mr-2 h-4 w-4" />
              Print
            </button>
          </div>
        </div>

        {loadError ? (
          <div className="mx-auto max-w-3xl border border-rose-300 bg-rose-50 px-4 py-4 text-sm text-rose-700">{loadError}</div>
        ) : (
          <div className="inventory-print-stack mx-auto flex max-w-5xl flex-wrap justify-center gap-4">
            {items.map((item) => (
              <LabelSheet key={`${item.id || item.barcodeValue}-${item.itemName}`} item={item} project={project} />
            ))}
          </div>
        )}
      </main>
    </>
  );
}
