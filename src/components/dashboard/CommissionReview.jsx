"use client";
import { commissionCycle, payrollCsv } from "@/lib/commissions/model";
import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Download, RefreshCw } from "lucide-react";
import DateInput from "@/components/ui/DateTimeSelector";
import WorkSelect from "./WorkSelect";
import { TimecardDateRange } from "./TimecardDateRange";
import layout from "./TimecardLayout.module.css";
import workspace from "./SalesTab.module.css";
import styles from "./CommissionReview.module.css";
const api = "/api/dashboard/accounting/commission-review/";
const money = (c) =>
  c == null
    ? "Missing"
    : (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = () => new Date().toLocaleDateString("en-CA");
async function request(url, options) {
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok)
    throw Error(result.error || "Could not load the worksheet.");
  return result;
}
function allocations(row) {
  return (row.lines.length ? row.lines : row.allocations).map((l) => ({
    name: l.name,
    amount: (l.amount / 100).toFixed(2),
    paidDate: l.paidDate || "",
  }));
}
function Project({ row, comparison, save, busy }) {
  const [lines, setLines] = useState(() => allocations(row)),
    [note, setNote] = useState(row.note || ""),
    [verified, setVerified] = useState(false),
    [date, setDate] = useState(day);
  function change(index, key, value) {
    setLines(lines.map((l, i) => (i === index ? { ...l, [key]: value } : l)));
    setVerified(false);
  }
  const editable = !comparison && row.state !== "Paid";
  return (
    <details className={styles.project}>
      <summary className={styles.projectRow}>
        <span className={styles.projectName}>
          <ChevronRight size={16} />
          <span>
            <strong>{row.customer}</strong>
            <small>Job {row.job}</small>
          </span>
        </span>
        <span>{row.stage === "FE" ? "Frontend" : "Backend"}</span>
        <strong className={styles.amount}>{money(row.amount)}</strong>
        <span className={styles.state}>{row.state}</span>
      </summary>
      <div className={styles.detail}>
        <section className={styles.evidence}>
        <h4>Project evidence</h4>
        <dl className={styles.facts}>
          {[
            ["Closer", row.closer],
            ["Monday status", row.status],
            ["Monday payday", row.date],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value || "Unentered"}</dd>
            </div>
          ))}
        </dl>
        <p>
          <a
            className="underline"
            href={row.url}
            target="_blank"
            rel="noreferrer"
          >
            Open project and commission sheet
          </a>{" "}
          · {row.sheets.map((f) => f.name).join(", ") || "Sheet missing"}
        </p>
        <p>
          {row.stage === "FE" ? "Deposit" : "Final payment"} date{" "}
          {row.paymentDate || "unentered"} ·{" "}
          {row.paymentFiles.map((x) => x.name).join(", ") || "No payment file"}
        </p>
        {row.changes.length > 0 && <p>{row.changes.join(" · ")}</p>}
        {row.allocations.length > 0 && <h4>Labor allocations</h4>}
        {row.allocations.map((l) => (
          <div className={styles.labor} key={l.id}>
            <a
              className="underline"
              target="_blank"
              rel="noreferrer"
              href={l.url}
            >
              {l.name} · Labor Tracking
            </a>
            <strong>{money(l.amount)}</strong>
            <span>{l.date || "Undated"}</span>
          </div>
        ))}
        {row.allocations.length > 0 && row.amount !== null && (
          <p>
            Difference from project amount ·{" "}
            {money(
              row.allocations.reduce((n, l) => n + l.amount, 0) - row.amount,
            )}
          </p>
        )}
        </section>
        {!comparison && (
          <section className={styles.review}>
            <h4>Payee review</h4>
            {lines.map((l, i) => (
              <div key={i} className={styles.payee}>
                <label>Payee<input
                  aria-label="Payee"
                  value={l.name}
                  disabled={!editable || !!l.paidDate}
                  onChange={(e) => change(i, "name", e.target.value)}
                /></label>
                <label>Amount ($)<input
                  aria-label="Commission dollars"
                  inputMode="decimal"
                  value={l.amount}
                  disabled={!editable || !!l.paidDate}
                  onChange={(e) => change(i, "amount", e.target.value)}
                /></label>
                {l.paidDate ? (
                  <span>Paid {l.paidDate}</span>
                ) : (
                  editable && (
                    <button
                      onClick={() => {
                        setLines(lines.filter((_, n) => n !== i));
                        setVerified(false);
                      }}
                    >
                      Remove
                    </button>
                  )
                )}
              </div>
            ))}
            {editable && (
              <>
                <button
                  className="justify-self-start underline"
                  onClick={() => {
                    setLines([...lines, { name: "", amount: "" }]);
                    setVerified(false);
                  }}
                >
                  Add payee
                </button>
                <label className={styles.note}>
                  Review note{" "}
                  <textarea rows={2}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Explain adjustments or prior pay dates"
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={verified}
                    onChange={(e) => setVerified(e.target.checked)}
                  />{" "}
                  I verified the sheet, allocations and unpaid balance.
                </label>
                <button
                  className="justify-self-start rounded bg-slate-900 px-4 py-2 text-white"
                  disabled={busy || !verified || !row.eligible}
                  onClick={() =>
                    save(row, { action: "approve", lines, note, verified })
                  }
                >
                  Approve allocations
                </button>
              </>
            )}
            {row.state === "Approved" && (
              <fieldset className="space-y-2">
                <legend>Record completed payroll</legend>
                <label>
                  Payment date{" "}
                  <DateInput
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
                {row.lines
                  .filter((l) => !l.paidDate)
                  .map((l) => (
                    <button
                      className="block underline"
                      disabled={busy}
                      key={l.name}
                      onClick={() =>
                        save(row, {
                          action: "paid",
                          name: l.name,
                          paidDate: date,
                        })
                      }
                    >
                      Record {money(l.amount)} paid to {l.name}
                    </button>
                  ))}
              </fieldset>
            )}
          </section>
        )}
      </div>
    </details>
  );
}
export default function CommissionReview({ zoneControl }) {
  const [start, S] = useState(() => commissionCycle().start),
    [end, E] = useState(() => commissionCycle().end),
    [comparison, C] = useState(false),
    [data, D] = useState(null),
    [busy, B] = useState(false),
    [error, X] = useState("");
  function clear() {
    D(null);
    X("");
  }
  const load = useCallback(async (live = false) => {
    return request(
      api +
        "?" +
        new URLSearchParams({
          start,
          end,
          ...(live ? { live: "1" } : {}),
          comparison: comparison ? "1" : "0",
        }),
    );
  }, [start, end, comparison]);
  useEffect(() => {
    let active = true;
    if (!start || !end || start > end) return;
    B(true);
    load()
      .then((result) => {
        if (active) D(result);
      })
      .catch((err) => {
        if (active) X(err.message);
      })
      .finally(() => {
        if (active) B(false);
      });
    return () => {
      active = false;
    };
  }, [start, end, load]);
  async function run(work) {
    B(true);
    X("");
    try {
      if (work) await work();
      D(await load(true));
    } catch (e) {
      X(e.message);
    } finally {
      B(false);
    }
  }
  return (
    <section className={styles.board}>
      <header className={`${workspace.header} ${layout.header} flex-wrap`}>
        <h2>Commission review</h2>
        <div>
          {data?.download ? (
            <a className={styles.download} href={data.download}>
              <Download size={18} />
              Download filed workbook
            </a>
          ) : (
            <button className={styles.download} disabled>
              <Download size={18} />
              {busy ? "Checking workbook…" : "No filed workbook"}
            </button>
          )}
        </div>{zoneControl}
      </header>
      <fieldset disabled={busy} className={`${layout.toolbar} ${layout.filterStrip} ${styles.toolbar}`}>
        <TimecardDateRange fromDay={start} throughDay={end} allowFuture periodPresets={[-1,0,1].map(offset => {
          const cycle = commissionCycle(new Date(), offset);
          return {startDay:cycle.start, endDay:cycle.end};
        })} setFromDay={value => {clear(); S(value);}} setThroughDay={E}/>
        <WorkSelect label="Worksheet" value={comparison ? "history" : "review"} onChange={value => {clear(); C(value === "history");}}
          options={[{value:"review",label:"Payable commissions"},{value:"history",label:"Historical comparison"}]}/>
        <button disabled={!start || !end} onClick={() => run()}>
          <RefreshCw size={15} />
          {busy ? "Refreshing…" : "Refresh"}
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <section className={`${workspace.panel} ${layout.panel} ${styles.summaryPanel}`}>
            <div className={workspace.panelHeader}>
              <h3>
                {comparison
                  ? "Dated Labor Tracking allocations"
                  : "Approved and unpaid"}
              </h3>
              <details className={styles.exports} hidden={!data.totals.length}>
                <summary>Other exports</summary>
                <div>
                  {data.totals.length > 0 && (
                    <button
                      className="underline"
                      onClick={() => {
                        const url = URL.createObjectURL(
                          new Blob(["\uFEFF", payrollCsv(data, { start, end })], {
                            type: "text/csv;charset=utf-8",
                          }),
                        );
                        const a = document.createElement("a");
                        a.href = url;
                        a.download =
                          "commission-" +
                          (comparison ? "comparison" : "approved-unpaid") +
                          "-" +
                          start +
                          "-" +
                          end +
                          ".csv";
                        a.click();
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                      }}
                    >
                      Download employee worksheet
                    </button>
                  )}
                  {data.totals.length > 0 && (
                    <button
                      className="underline"
                      onClick={async () => {
                        try {
                          const [{ commissionWorkbook }, { writeFile }] =
                            await Promise.all([
                              import("@/lib/commissions/workbook"),
                              import("xlsx"),
                            ]);
                          writeFile(
                            commissionWorkbook(data, { start, end }),
                            "Job commissions " + end + ".xlsx",
                          );
                        } catch {
                          X("Could not download the commission workbook.");
                        }
                      }}
                    >
                      Download job commissions (.xlsx)
                    </button>
                  )}
                </div>
              </details>
            </div>
            {data.totals.length ? (
              <div className={layout.tableWrap}>
                <table className={layout.table}>
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Frontend</th>
                      <th>Backend</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.totals.map((t) => (
                      <tr key={t.name}>
                        <td>{t.name}</td>
                        <td>{money(t.FE)}</td>
                        <td>{money(t.BE)}</td>
                        <td>{money(t.FE + t.BE)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className={layout.empty}>No amounts in this summary.</p>
            )}
          </section>
          <section className={`${workspace.panel} ${layout.panel}`}>
            <div className={workspace.panelHeader}>
              <h3>Project review</h3>
            </div>
            {!!data.rows.length && (
              <div aria-hidden="true" className={styles.columns}>
                <span>Project</span>
                <span>Stage</span>
                <span className={styles.amount}>Amount</span>
                <span>Status</span>
              </div>
            )}
            {!data.rows.length && <p className={layout.empty}>No matching commission stages.</p>}
            {data.rows.map((row) => (
              <Project
                key={[row.id, row.stage, row.revision, row.version].join("/")}
                row={row}
                comparison={comparison}
                busy={busy}
                save={(r, action) =>
                  run(() =>
                    request(api, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        ...action,
                        start,
                        end,
                        id: r.id,
                        stage: r.stage,
                        version: r.version,
                        revision: r.revision,
                      }),
                    }),
                  )
                }
              />
            ))}
          </section>
        </>
      )}
    </section>
  );
}
