"use client";
import AccountingNextPage from "./AccountingNextPage";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { MEASURES, PERIODS, DIMENSIONS } from "@/lib/qbo/dashboard-catalog";
import { calculateMeasure, measureText, orderedRows } from "@/lib/qbo/chart-options";
const Plot = lazy(() => import("./AccountingPlot"));
const inflight = new Map();

function load(url) {
  if (!inflight.has(url)) {
    const result = fetch(url, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw Error("Unable to load chart data.");
        return response.json();
      })
      .finally(() => inflight.delete(url));
    inflight.set(url, result);
  }
  return inflight.get(url);
}
function download(rows, config) {
  const keys = [config.first, config.second].filter(Boolean);
  const csvCell = (value) => {
    const safe = typeof value === "string" && /^[=+@\-\t\r]/.test(value) ? "'" + value : String(value ?? "");
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const lines = [
    [DIMENSIONS[config.dimension], ...keys.map((k) => MEASURES[k])],
    ...rows.map((r) => [r.label, ...keys.map((k) => r[k])]),
  ];
  const url = URL.createObjectURL(
    new Blob([lines.map((row) => row.map(csvCell).join(",")).join("\r\n")], {
      type: "text/csv;charset=utf-8",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = config.title + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function ChartRecords({ bucket, url, inspect, close }) {
  const [records, setRecords] = useState([]),
    [cursor, setCursor] = useState(""),
    [more, setMore] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true);
  useEffect(() => {
    let active = true;
    load(url + "&bucket=" + encodeURIComponent(bucket) + (cursor ? "&cursor=" + cursor : ""))
      .then((data) => {
        if (!active) return;
        const page = data.rows?.[0]?.records || [];
        setRecords((old) => (cursor ? [...old, ...page.slice(0, 50)] : page.slice(0, 50)));
        setMore(page.length > 50);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [url, bucket, cursor]);
  return (
    <section>
      <header>
        <h4>{bucket}</h4>
        <button onClick={close}>Back to chart</button>
      </header>
      {error && <p role="alert">{error}</p>}
      {records.map((r) => (
        <button className="accounting-chart-record" key={r.id} onClick={() => inspect(r.id)}>
          <span>
            {r.entityType} {r.docNumber}
          </span>
          <span>{r.date}</span>
        </button>
      ))}
      {busy && <p>Loading records…</p>}
      {more && (
        <AccountingNextPage loading={busy} cursor={records.at(-1)?.id} onLoad={()=>{setBusy(true);setCursor(records.at(-1).id);}}/>
      )}
    </section>
  );
}
export default function AccountingAnalysis({ config, period, inspect, revision }) {
  const selectedPeriod = config.period === "global" ? period : config.period;
  const url =
    "/api/dashboard/accounting/analytics?" +
    new URLSearchParams({
      dimension: config.dimension,
      period: selectedPeriod,
      entity: config.entity || "",
      currency: config.currency,
      distribution: config.chart === "box" ? "1" : "0",
    });
  return (
    <AnalysisBody
      key={url + revision}
      config={config}
      selectedPeriod={selectedPeriod}
      inspect={inspect}
      url={url}
    />
  );
}
function AnalysisBody({ config, selectedPeriod, inspect, url }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [table, setTable] = useState(false),
    [bucket, setBucket] = useState(null);
  useEffect(() => {
    let active = true;
    load(url)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [url]);
  const rows = useMemo(() => orderedRows(data?.rows || [], config), [data, config]);
  const keys = [config.first, config.second].filter(Boolean);
  const totals = keys.map((k) => rows.reduce((n, r) => n + Number(r[k] || 0), 0));
  const calculated = calculateMeasure(totals[0], totals[1] || 0, config.operation);
  const isRatio = config.chart === "formula" && config.operation === "ratio";
  const nonNegative = ["donut", "treemap", "sunburst", "pareto", "sankey"].includes(config.chart);
  const invalidParts = nonNegative && rows.some((row) => row[config.first] < 0);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading chart…</p>;
  if (!rows.length)
    return (
      <p className="text-sm text-slate-500">
        {data.connected === false
          ? "Connect QuickBooks to populate this chart."
          : "No indexed records match these filters."}
      </p>
    );
  if (bucket)
    return (
      <ChartRecords
        key={bucket + url}
        bucket={bucket}
        url={url}
        inspect={inspect}
        close={() => setBucket(null)}
      />
    );
  return (
    <div className="accounting-analysis">
      <p className="text-xs text-slate-600">
        {PERIODS[selectedPeriod]} · {config.currency} · {config.entity || "All document types"}
      </p>
      {config.chart === "formula" && (
        <>
          <strong className="accounting-figure">
            {isRatio
              ? calculated == null
                ? "—"
                : calculated.toFixed(1) + "%"
              : measureText(calculated, config.first, config.currency)}
          </strong>
          <p className="text-xs">
            {MEASURES[config.first]} {{ difference: "−", sum: "+", ratio: "÷" }[config.operation]}{" "}
            {config.operation !== "single" && MEASURES[config.second]}
          </p>
        </>
      )}
      {invalidParts && (
        <p className="text-sm">
          This breakdown includes negative values. The signed amounts are shown below.
        </p>
      )}
      {table || config.chart === "table" || invalidParts ? (
        <div className="overflow-auto">
          <table className="accounting-values">
            <thead>
              <tr>
                <th>{DIMENSIONS[config.dimension]}</th>
                {keys.map((k) => (
                  <th key={k}>{MEASURES[k]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label}>
                  <td>
                    <button onClick={() => setBucket(row.label)}>{row.label}</button>
                  </td>
                  {keys.map((k) => (
                    <td key={k}>{measureText(row[k], k, config.currency)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        config.chart !== "formula" && (
          <div className="accounting-chart-plot">
            <Suspense fallback={<p>Loading visualization…</p>}>
              <Plot rows={rows} config={config} onSelect={setBucket} />
            </Suspense>
          </div>
        )
      )}
      <footer className="mt-auto flex justify-between gap-3 pt-2 text-xs">
        {config.chart !== "table" && (
          <button onClick={() => setTable(!table)}>{table ? "Show chart" : "View underlying data"}</button>
        )}
        <button onClick={() => download(rows, config)}>Export CSV</button>
      </footer>
    </div>
  );
}
