"use client";

import { useState } from "react";

export default function FilePreviewContent({ preview, name }) {
  const [sheetIndex, setSheetIndex] = useState(0);
  const sheet = preview.sheets?.[sheetIndex];
  return <div className="flex h-full w-full min-w-0 flex-col bg-white text-left text-xs">
    {preview.sheets?.length > 0 && <>
      <label className="flex items-center gap-2 border-b p-2">Worksheet
        <select className="min-w-0 rounded border bg-white p-1" value={sheetIndex} onChange={(event) => setSheetIndex(Number(event.target.value))}>
          {preview.sheets.map(({ name: sheetName }, index) => <option key={sheetName} value={index}>{sheetName}</option>)}
        </select>
      </label>
      {sheet.rows.length ? <div className="min-h-0 flex-1 overflow-auto" tabIndex={0} data-file-arrow-controls aria-label="Worksheet data">
        <table aria-label={sheet.name} className="w-max min-w-full border-separate border-spacing-0 whitespace-nowrap">
          <thead className="sticky top-0 bg-slate-100"><tr><th scope="col" className="border-b border-r px-2 py-1">Row</th>
            {sheet.columns.map((column) => <th key={column} scope="col" className="border-b border-r px-3 py-1">{column}</th>)}
          </tr></thead>
          <tbody>{sheet.rows.map((row, index) => <tr key={index}>
            <th scope="row" className="border-b border-r bg-slate-50 px-2 py-1 text-right font-normal">{sheet.firstRow + index}</th>
            {row.map((cell, column) => <td key={column} className="max-w-xs truncate border-b border-r px-2 py-1" title={cell}>{cell}</td>)}
          </tr>)}</tbody>
        </table>
      </div> : <p className="p-3">This worksheet is empty.</p>}
    </>}
    {preview.sheets?.length === 0 && <p className="p-3">This workbook has no visible worksheets.</p>}
    {preview.text !== undefined && <pre tabIndex={0} aria-label={name} className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-3">{preview.text || "This file has no previewable text."}</pre>}
    {preview.entries && <ul tabIndex={0} aria-label="Archive contents" className="min-h-0 flex-1 divide-y overflow-auto">{preview.entries.map((entry) => <li key={entry} className="break-all px-3 py-2">{entry}</li>)}</ul>}
    {(preview.limited || sheet?.limited) && <p className="border-t px-2 py-1 text-slate-600">Preview is limited. Download to see the full file.</p>}
  </div>;
}
