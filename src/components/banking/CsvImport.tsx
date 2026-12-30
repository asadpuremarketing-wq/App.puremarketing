"use client";

import { useMemo, useState } from "react";
import { applyMapping, detectMapping, parseCsv, type CsvMapping, type DateOrder } from "@/lib/banking/csv";
import { money } from "./plaidLink";

type Business = { id: string; name: string };
type ManualAccount = { id: string; label: string };

const select = "rounded-lg border border-ink-900/15 bg-white px-2.5 py-2 text-sm text-ink-900 outline-none focus:border-brand-electric";
const input = "w-full rounded-lg border border-ink-900/15 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-brand-electric";
const label = "mb-1 block text-xs font-semibold text-ink-900/55";

export default function CsvImport({
  businesses,
  manualAccounts,
  initialAccountId,
  onClose,
  onDone,
}: {
  businesses: Business[];
  manualAccounts: ManualAccount[];
  initialAccountId?: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [fileName, setFileName] = useState("");
  const [raw, setRaw] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<CsvMapping | null>(null);
  const [accountId, setAccountId] = useState(initialAccountId ?? (manualAccounts[0]?.id || "new"));
  const [acct, setAcct] = useState({
    institutionName: "",
    name: "",
    mask: "",
    type: "depository" as "depository" | "credit",
    usage: "BUSINESS" as "BUSINESS" | "PERSONAL" | "MIXED",
    businessId: businesses[0]?.id ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = useMemo(() => (mapping ? applyMapping(raw, mapping) : null), [raw, mapping]);
  const columns = useMemo(() => {
    const width = Math.max(0, ...raw.slice(0, 20).map((r) => r.length));
    const head = mapping?.hasHeader ? raw[0] : null;
    return Array.from({ length: width }, (_, i) => ({ i, name: head?.[i] ? `${head[i]}` : `Column ${i + 1}`, sample: raw[mapping?.hasHeader ? 1 : 0]?.[i] ?? "" }));
  }, [raw, mapping?.hasHeader]);

  const totals = useMemo(() => {
    if (!parsed || parsed.rows.length === 0) return null;
    const dates = parsed.rows.map((r) => r.date).sort();
    return {
      count: parsed.rows.length,
      moneyIn: parsed.rows.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0),
      moneyOut: parsed.rows.filter((r) => r.amount < 0).reduce((s, r) => s - r.amount, 0),
      from: dates[0],
      to: dates[dates.length - 1],
    };
  }, [parsed]);

  async function onFile(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (file.size > 5_000_000) return setError("That file is larger than 5 MB. Export a shorter date range.");
    const text = await file.text();
    const rows = parseCsv(text);
    if (rows.length === 0) return setError("The file is empty or isn't a CSV.");
    setFileName(file.name);
    setRaw(rows);
    setMapping(detectMapping(rows));
  }

  const set = (patch: Partial<CsvMapping>) => setMapping((m) => (m ? { ...m, ...patch } : m));

  async function submit() {
    if (!parsed || parsed.rows.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const body =
        accountId === "new"
          ? {
              newAccount: {
                institutionName: acct.institutionName.trim(),
                name: acct.name.trim() || (acct.type === "credit" ? "Credit card" : "Chequing"),
                mask: acct.mask.trim() || null,
                type: acct.type,
                usage: acct.usage,
                businessId: acct.usage === "PERSONAL" ? null : acct.businessId || null,
              },
              rows: parsed.rows,
            }
          : { accountId, rows: parsed.rows };
      const res = await fetch("/api/banking/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Import failed.");
      const r = data.result;
      onDone(
        `Imported ${r.added} new transaction${r.added === 1 ? "" : "s"}` +
          (r.duplicates ? `, skipped ${r.duplicates} already imported` : "") +
          (r.transfers ? `, found ${r.transfers} transfer pair${r.transfers === 1 ? "" : "s"}` : "") +
          (r.matched ? `, matched ${r.matched} to existing records` : "") +
          "."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  const needsInstitution = accountId === "new" && !acct.institutionName.trim();

  return (
    <section className="mt-6 overflow-hidden rounded-2xl border border-brand-electric/30 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-ink-900/10 bg-ink-950/[0.02] px-5 py-4">
        <div>
          <h2 className="text-base font-bold text-ink-900">Import a CSV bank statement</h2>
          <p className="mt-0.5 text-xs text-ink-900/50">
            Free backup to live connections. Download a CSV from your online banking (RBC, Scotiabank, TD, CIBC, BMO and others). Importing the same statement twice
            won&apos;t create duplicates.
          </p>
        </div>
        <button onClick={onClose} className="text-sm font-semibold text-ink-900/50 hover:text-ink-900" aria-label="Close">
          ✕
        </button>
      </div>

      <div className="grid gap-5 p-5">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <span className={label}>Account</span>
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={`${select} w-full`}>
              {manualAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
              <option value="new">+ New CSV account</option>
            </select>
          </div>
          <div>
            <span className={label}>Statement file (.csv)</span>
            <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="block w-full text-sm text-ink-900/70 file:mr-3 file:rounded-lg file:border-0 file:bg-ink-900/5 file:px-3 file:py-2 file:text-sm file:font-semibold" />
          </div>
        </div>

        {accountId === "new" && (
          <div className="grid gap-3 rounded-xl border border-ink-900/10 bg-ink-950/[0.015] p-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className={label} htmlFor="csv-inst">Bank</label>
              <input id="csv-inst" className={input} placeholder="RBC" value={acct.institutionName} onChange={(e) => setAcct({ ...acct, institutionName: e.target.value })} />
            </div>
            <div>
              <label className={label} htmlFor="csv-name">Account name</label>
              <input id="csv-name" className={input} placeholder="Business chequing" value={acct.name} onChange={(e) => setAcct({ ...acct, name: e.target.value })} />
            </div>
            <div>
              <label className={label} htmlFor="csv-mask">Last 4 digits (optional)</label>
              <input id="csv-mask" className={input} inputMode="numeric" maxLength={4} value={acct.mask} onChange={(e) => setAcct({ ...acct, mask: e.target.value.replace(/\D/g, "") })} />
            </div>
            <div>
              <span className={label}>Type</span>
              <select className={`${select} w-full`} value={acct.type} onChange={(e) => setAcct({ ...acct, type: e.target.value as "depository" | "credit" })}>
                <option value="depository">Chequing or savings</option>
                <option value="credit">Credit card</option>
              </select>
            </div>
            <div>
              <span className={label}>Use</span>
              <select className={`${select} w-full`} value={acct.usage} onChange={(e) => setAcct({ ...acct, usage: e.target.value as typeof acct.usage })}>
                <option value="BUSINESS">Business</option>
                <option value="MIXED">Mixed</option>
                <option value="PERSONAL">Personal</option>
              </select>
            </div>
            {acct.usage !== "PERSONAL" && (
              <div>
                <span className={label}>Default brand</span>
                <select className={`${select} w-full`} value={acct.businessId} onChange={(e) => setAcct({ ...acct, businessId: e.target.value })}>
                  <option value="">Decide each time</option>
                  {businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {mapping && parsed && (
          <>
            <div className="rounded-xl border border-ink-900/10 p-4">
              <p className="text-sm text-ink-900">
                <strong>{fileName}</strong>: format <strong>{mapping.preset}</strong>.{" "}
                {totals ? (
                  <>
                    {totals.count} transactions from {totals.from} to {totals.to}. Money in <strong className="text-green-700">{money(totals.moneyIn)}</strong>, money out{" "}
                    <strong className="text-ink-900">{money(totals.moneyOut)}</strong>.
                  </>
                ) : (
                  <span className="text-red-700">No transactions could be read with these columns.</span>
                )}
                {parsed.skipped > 0 && <span className="text-ink-900/50"> {parsed.skipped} other lines skipped (headers, totals or blanks).</span>}
              </p>

              <details className="mt-3">
                <summary className="cursor-pointer text-xs font-semibold text-brand-electric">Adjust columns</summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="flex items-center gap-2 text-sm text-ink-900/75">
                    <input type="checkbox" checked={mapping.hasHeader} onChange={(e) => set({ hasHeader: e.target.checked })} /> First row is headers
                  </label>
                  <div>
                    <span className={label}>Date column</span>
                    <ColSelect cols={columns} value={mapping.dateCol} onChange={(v) => set({ dateCol: v })} />
                  </div>
                  <div>
                    <span className={label}>Date format</span>
                    <select className={`${select} w-full`} value={mapping.dateOrder} onChange={(e) => set({ dateOrder: e.target.value as DateOrder })}>
                      <option value="MDY">Month/Day/Year</option>
                      <option value="DMY">Day/Month/Year</option>
                      <option value="YMD">Year-Month-Day</option>
                    </select>
                  </div>
                  <div>
                    <span className={label}>Description column</span>
                    <ColSelect cols={columns} value={mapping.descCols[0] ?? -1} onChange={(v) => set({ descCols: [v, ...mapping.descCols.slice(1).filter((c) => c !== v)] })} />
                  </div>
                  <div>
                    <span className={label}>Amounts</span>
                    <select className={`${select} w-full`} value={mapping.amountMode} onChange={(e) => set({ amountMode: e.target.value as "single" | "split" })}>
                      <option value="single">One amount column</option>
                      <option value="split">Separate in / out columns</option>
                    </select>
                  </div>
                  {mapping.amountMode === "single" ? (
                    <div>
                      <span className={label}>Amount column</span>
                      <ColSelect cols={columns} value={mapping.amountCol} onChange={(v) => set({ amountCol: v })} />
                    </div>
                  ) : (
                    <>
                      <div>
                        <span className={label}>Money out column</span>
                        <ColSelect cols={columns} value={mapping.debitCol} onChange={(v) => set({ debitCol: v })} />
                      </div>
                      <div>
                        <span className={label}>Money in column</span>
                        <ColSelect cols={columns} value={mapping.creditCol} onChange={(v) => set({ creditCol: v })} />
                      </div>
                    </>
                  )}
                  <label className="flex items-center gap-2 text-sm text-ink-900/75">
                    <input type="checkbox" checked={mapping.flip} onChange={(e) => set({ flip: e.target.checked })} /> Flip money in / out
                  </label>
                </div>
              </details>
            </div>

            {parsed.rows.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-ink-900/10">
                <table className="w-full text-sm">
                  <thead className="bg-ink-950/[0.03] text-left text-xs uppercase tracking-wider text-ink-900/45">
                    <tr>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Description</th>
                      <th className="px-3 py-2 text-right">Money in</th>
                      <th className="px-3 py-2 text-right">Money out</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-900/5">
                    {parsed.rows.slice(0, 8).map((r, i) => (
                      <tr key={i}>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-ink-900/70">{r.date}</td>
                        <td className="px-3 py-2 text-ink-900">{r.description}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-green-700">{r.amount > 0 ? money(r.amount) : ""}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink-900">{r.amount < 0 ? money(-r.amount) : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="border-t border-ink-900/5 px-3 py-2 text-xs text-ink-900/45">
                  Check that purchases show under Money out. If they&apos;re reversed, open Adjust columns and tick Flip.
                </p>
              </div>
            )}
          </>
        )}

        {error && <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

        <div className="flex flex-wrap justify-end gap-2">
          <button onClick={onClose} className="inline-flex min-h-[44px] items-center rounded-lg border border-ink-900/15 bg-white px-4 text-sm font-semibold text-ink-900">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={busy || !totals || needsInstitution}
            title={needsInstitution ? "Enter the bank name" : undefined}
            className="inline-flex min-h-[44px] items-center rounded-lg bg-brand-electric px-4 text-sm font-bold text-white transition hover:bg-brand-electric-light disabled:opacity-50"
          >
            {busy ? "Importing…" : totals ? `Import ${totals.count} transactions` : "Import"}
          </button>
        </div>
      </div>
    </section>
  );
}

function ColSelect({ cols, value, onChange }: { cols: { i: number; name: string; sample: string }[]; value: number; onChange: (v: number) => void }) {
  return (
    <select className={`${select} w-full`} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      <option value={-1}>(none)</option>
      {cols.map((c) => (
        <option key={c.i} value={c.i}>
          {c.name}
          {c.sample ? ` (e.g. ${c.sample.slice(0, 24)})` : ""}
        </option>
      ))}
    </select>
  );
}
