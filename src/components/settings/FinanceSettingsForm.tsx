"use client";

import { useState } from "react";
import type { FinanceSettingsValues } from "@/lib/banking/settings";

const input = "w-full rounded-lg border border-ink-900/15 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-brand-electric";
const label = "mb-1 block text-xs font-semibold text-ink-900/55";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default function FinanceSettingsForm({
  settings,
  historyOptions,
}: {
  settings: FinanceSettingsValues;
  historyOptions: { days: number; label: string }[];
}) {
  const [v, setV] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const set = (patch: Partial<FinanceSettingsValues>) => setV((s) => ({ ...s, ...patch }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const res = await fetch("/api/settings/finance", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(v) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMessage({ tone: "error", text: data.error ?? "Could not save." });
    setV(data.settings);
    setMessage({ tone: "ok", text: "Saved." });
  }

  return (
    <form onSubmit={save} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <label className="flex items-center gap-2 text-sm font-semibold text-ink-900 sm:col-span-2 lg:col-span-3">
        <input type="checkbox" checked={v.hstRegistered} onChange={(e) => set({ hstRegistered: e.target.checked })} />
        I&apos;m registered for GST/HST
      </label>

      {v.hstRegistered && (
        <>
          <div>
            <label className={label} htmlFor="hst-number">GST/HST number (optional)</label>
            <input id="hst-number" className={input} value={v.hstNumber ?? ""} onChange={(e) => set({ hstNumber: e.target.value })} placeholder="123456789 RT0001" />
          </div>
          <div>
            <label className={label} htmlFor="hst-freq">Filing frequency</label>
            <select id="hst-freq" className={input} value={v.hstFilingFrequency} onChange={(e) => set({ hstFilingFrequency: e.target.value as FinanceSettingsValues["hstFilingFrequency"] })}>
              <option value="MONTHLY">Monthly</option>
              <option value="QUARTERLY">Quarterly</option>
              <option value="ANNUAL">Annual</option>
            </select>
          </div>
          <div>
            <label className={label} htmlFor="hst-method">Method</label>
            <select id="hst-method" className={input} value={v.hstMethod} onChange={(e) => set({ hstMethod: e.target.value as FinanceSettingsValues["hstMethod"] })}>
              <option value="REGULAR">Regular (collected minus input tax credits)</option>
              <option value="QUICK">Quick method</option>
            </select>
          </div>
          <div>
            <label className={label} htmlFor="hst-rate">HST rate (%)</label>
            <input id="hst-rate" type="number" step="0.01" min={0} max={100} className={input} value={v.hstRate} onChange={(e) => set({ hstRate: Number(e.target.value) })} />
          </div>
          {v.hstMethod === "QUICK" && (
            <div>
              <label className={label} htmlFor="quick-rate">Quick method remittance rate (%)</label>
              <input id="quick-rate" type="number" step="0.01" min={0} max={100} className={input} value={v.quickMethodRate} onChange={(e) => set({ quickMethodRate: Number(e.target.value) })} />
            </div>
          )}
        </>
      )}

      <div>
        <span className={label}>Fiscal year starts</span>
        <div className="flex gap-2">
          <select className={input} value={v.fiscalYearStartMonth} onChange={(e) => set({ fiscalYearStartMonth: Number(e.target.value) })} aria-label="Fiscal year start month">
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
          <input type="number" min={1} max={28} className={`${input} w-20`} value={v.fiscalYearStartDay} onChange={(e) => set({ fiscalYearStartDay: Number(e.target.value) })} aria-label="Fiscal year start day" />
        </div>
      </div>
      <div>
        <label className={label} htmlFor="history-default">History to import for new bank connections</label>
        <select id="history-default" className={input} value={v.defaultHistoryDays} onChange={(e) => set({ defaultHistoryDays: Number(e.target.value) })}>
          {historyOptions.map((o) => (
            <option key={o.days} value={o.days}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-3 sm:col-span-2 lg:col-span-3">
        <button type="submit" disabled={busy} className="inline-flex min-h-[44px] items-center rounded-lg bg-brand-electric px-4 text-sm font-bold text-white transition hover:bg-brand-electric-light disabled:opacity-50">
          {busy ? "Saving…" : "Save"}
        </button>
        {message && <span className={`text-sm ${message.tone === "ok" ? "text-green-700" : "text-red-700"}`}>{message.text}</span>}
      </div>
    </form>
  );
}
