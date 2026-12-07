"use client";

import { useContext, useEffect, useState } from "react";
import { AccountingRecordContext } from "./AccountingInspector";

// Use the same scoped, paginated data sources as the corresponding full tables.
export const RECORD_FEEDS = {
  accounts: ["accounts", "Account"],
  customers: ["customers", "Customer"],
  vendors: ["vendors", "Vendor"],
  items: ["items", "Item"],
  employees: ["employees", "Employee"],
  timeLabor: ["time-labor", "TimeActivity"],
  journalEntries: ["journal-entries", "JournalEntry"],
  budgets: ["budgets", "Budget"],
  recurring: ["recurring", "RecurringTransaction"],
  classes: ["tracking-dimensions?dimensionType=Class", "Class"],
  tax: ["tax-references?entityType=TaxCode", "TaxCode"],
  references: ["entities?entityType=Term", "Term"],
  invoices: ["sales?view=invoices"],
  payments: ["sales?view=payments"],
  estimates: ["sales?view=estimates"],
  creditsRefunds: ["sales?view=credits"],
  expenses: ["ap?view=expenses"],
  bills: ["ap?view=bills"],
  purchaseOrders: ["ap?view=purchaseOrders"],
  banking: ["cash-movement"],
  receipts: ["receipts"],
};
export default function AccountingRecordFeed({ source, revision }) {
  const [result, setResult] = useState(null),
    [error, setError] = useState("");
  const inspect = useContext(AccountingRecordContext);
  useEffect(() => {
    const controller = new AbortController(),
      [path] = RECORD_FEEDS[source];

    fetch("/api/dashboard/accounting/" + path + (path.includes("?") ? "&" : "?") + "limit=8", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw Error("Unable to load these records.");
        return r.json();
      })
      .then((data) => {
        if (!controller.signal.aborted) {
          setResult(data.items || []);
          setError("");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [source, revision]);
  if (error) return <p role="alert">{error}</p>;
  if (!result) return <p>Loading records…</p>;
  if (!result.length) return <p className="text-sm text-slate-500">No indexed records.</p>;
  return (
    <ul>
      {result.map((row) => {
        const type = row.entityType || RECORD_FEEDS[source][1];
        const label = row.displayName || row.name || row.docNumber || row.fileName || row.qboId;
        const id = source === "receipts" ? row.transactionIndexId : !RECORD_FEEDS[source][1] ? row.id : null;
        const value = row.totalAmount ?? row.balance ?? row.metrics?.budgetAmount;
        return (
          <li key={row.id || row.qboId}>
            <button
              className="accounting-chart-record"
              onClick={() => inspect?.({ ...row, entityType: type }, id)}
            >
              <span>{label}</span>
              <span>
                {value == null
                  ? type
                  : new Intl.NumberFormat("en-US", {
                      style: "currency",
                      currency: row.currency || "USD",
                    }).format(value)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
