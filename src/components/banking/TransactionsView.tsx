"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { TransactionDTO } from "@/lib/banking/serialize";
import { CATEGORY_LABELS, EXPENSE_CATEGORIES } from "@/lib/expenses";
import { money } from "./plaidLink";

type Business = { id: string; name: string };
type Account = { id: string; label: string };
type View = "inbox" | "approved" | "excluded" | "pending" | "all";

const VIEWS: { id: View; label: string }[] = [
  { id: "inbox", label: "Needs review" },
  { id: "approved", label: "Approved" },
  { id: "excluded", label: "Excluded" },
  { id: "pending", label: "Pending" },
  { id: "all", label: "All" },
];

const KIND_LABELS: Record<TransactionDTO["kind"], string> = {
  INCOME: "Income",
  EXPENSE: "Expense",
  TRANSFER: "Transfer",
  OTHER: "Not income/expense",
};

const select = "rounded-lg border border-ink-900/15 bg-white px-2 py-1.5 text-xs text-ink-900 outline-none focus:border-brand-electric disabled:opacity-50";
const smallBtn = "inline-flex min-h-[34px] items-center rounded-lg px-3 text-xs font-bold transition disabled:opacity-50";

export default function TransactionsView({
  businesses,
  accounts,
  hstRegistered,
  hstRate,
}: {
  businesses: Business[];
  accounts: Account[];
  hstRegistered: boolean;
  hstRate: number;
}) {
  const [view, setView] = useState<View>("inbox");
  const [accountId, setAccountId] = useState("");
  const [businessId, setBusinessId] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<TransactionDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(100);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({ view, page: String(page) });
    if (accountId) params.set("accountId", accountId);
    if (businessId) params.set("businessId", businessId);
    if (q.trim()) params.set("q", q.trim());
    const res = await fetch(`/api/banking/transactions?${params}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setRows(data.transactions);
      setTotal(data.total);
      setPageSize(data.pageSize);
    } else {
      setMessage({ tone: "error", text: data.error ?? "Could not load transactions." });
    }
    setSelected(new Set());
    setLoading(false);
  }, [view, page, accountId, businessId, q]);

  useEffect(() => {
    const t = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  function replaceRow(t: TransactionDTO) {
    setRows((prev) => prev.map((r) => (r.id === t.id ? t : r)));
  }

  async function act(id: string, action: "approve" | "exclude" | "reopen", edits: Partial<TransactionDTO> = {}) {
    setMessage(null);
    const res = await fetch(`/api/banking/transactions/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...edits }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMessage({ tone: "error", text: data.error ?? "Could not update." });
      return;
    }
    // Leave the inbox once decided; elsewhere just refresh the row.
    if (view === "inbox" && action !== "reopen") setRows((prev) => prev.filter((r) => r.id !== id));
    else if ((view === "approved" || view === "excluded") && action === "reopen") setRows((prev) => prev.filter((r) => r.id !== id));
    else replaceRow(data.transaction);
    setTotal((n) => (view === "inbox" && action !== "reopen" ? n - 1 : n));
  }

  async function edit(id: string, edits: Partial<TransactionDTO>) {
    const res = await fetch(`/api/banking/transactions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(edits),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) replaceRow(data.transaction);
    else setMessage({ tone: "error", text: data.error ?? "Could not save." });
  }

  async function bulk(action: "approve" | "exclude") {
    if (selected.size === 0) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch("/api/banking/transactions/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [...selected], action }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage({ tone: "error", text: data.error ?? "Bulk action failed." });
      return;
    }
    const failed = data.failed as { id: string; error: string }[];
    setMessage({
      tone: failed.length ? "error" : "ok",
      text: `${data.done} ${action === "approve" ? "approved" : "excluded"}.${failed.length ? ` ${failed.length} need attention: ${failed[0].error}` : ""}`,
    });
    load();
  }

  async function rematch() {
    setBusy(true);
    const res = await fetch("/api/banking/rematch", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    setMessage(res.ok ? { tone: "ok", text: `Found ${data.transfers} transfer pairs and ${data.matched} matches with your recorded payments and expenses.` } : { tone: "error", text: data.error ?? "Failed." });
    load();
  }

  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const bizName = useMemo(() => new Map(businesses.map((b) => [b.id, b.name])), [businesses]);
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">Bank Transactions</h1>
          <p className="mt-1 text-sm text-ink-900/60">
            Confirm each line once. Approved business expenses are added to Expenses automatically; matches and transfers are never counted twice.
          </p>
        </div>
        <button onClick={rematch} disabled={busy} className="inline-flex min-h-[40px] items-center rounded-lg border border-ink-900/15 bg-white px-3.5 text-sm font-semibold text-ink-900 transition hover:border-brand-electric/40 hover:text-brand-electric disabled:opacity-50">
          Re-run matching
        </button>
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            onClick={() => {
              setView(v.id);
              setPage(1);
            }}
            className={`rounded-full px-4 py-2 text-sm font-bold transition ${view === v.id ? "bg-ink-900 text-white" : "bg-ink-900/5 text-ink-900/60 hover:bg-ink-900/10"}`}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          placeholder="Search description or merchant…"
          className="min-w-[220px] flex-1 rounded-lg border border-ink-900/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-electric"
        />
        <select value={accountId} onChange={(e) => { setAccountId(e.target.value); setPage(1); }} className={`${select} !py-2 !text-sm`} aria-label="Account">
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <select value={businessId} onChange={(e) => { setBusinessId(e.target.value); setPage(1); }} className={`${select} !py-2 !text-sm`} aria-label="Brand">
          <option value="">All brands</option>
          {businesses.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>

      {message && (
        <div className={`mt-4 rounded-xl border p-3 text-sm ${message.tone === "ok" ? "border-green-300 bg-green-50 text-green-800" : "border-red-300 bg-red-50 text-red-800"}`}>
          {message.text}
        </div>
      )}

      {view === "inbox" && selected.size > 0 && (
        <div className="sticky top-16 z-10 mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-ink-900/10 bg-white p-3 shadow-sm">
          <span className="text-sm font-semibold text-ink-900">{selected.size} selected</span>
          <button onClick={() => bulk("approve")} disabled={busy} className={`${smallBtn} bg-brand-electric text-white hover:bg-brand-electric-light`}>
            Approve as shown
          </button>
          <button onClick={() => bulk("exclude")} disabled={busy} className={`${smallBtn} border border-ink-900/15 text-ink-900 hover:border-red-300 hover:text-red-700`}>
            Exclude
          </button>
        </div>
      )}

      <div className="mt-4 overflow-hidden rounded-2xl border border-ink-900/10 bg-white shadow-sm">
        {loading ? (
          <div className="py-14 text-center text-sm text-ink-900/40">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="py-14 text-center text-sm text-ink-900/45">
            {view === "inbox" ? "Nothing to review. New transactions will appear here as they sync." : "No transactions here."}
          </div>
        ) : (
          <>
            {view === "inbox" && (
              <label className="flex items-center gap-2 border-b border-ink-900/10 bg-ink-950/[0.02] px-4 py-2 text-xs font-semibold text-ink-900/55">
                <input
                  type="checkbox"
                  checked={allChecked}
                  onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())}
                />
                Select all on this page
              </label>
            )}
            <ul className="divide-y divide-ink-900/5">
              {rows.map((t) => (
                <TxnRow
                  key={t.id}
                  t={t}
                  view={view}
                  businesses={businesses}
                  bizName={bizName}
                  checked={selected.has(t.id)}
                  onCheck={(on) =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (on) next.add(t.id);
                      else next.delete(t.id);
                      return next;
                    })
                  }
                  onEdit={(e) => edit(t.id, e)}
                  onAct={(a, e) => act(t.id, a, e)}
                  hstRegistered={hstRegistered}
                  hstRate={hstRate}
                />
              ))}
            </ul>
          </>
        )}
      </div>

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="font-semibold text-brand-electric disabled:text-ink-900/30">
            ← Newer
          </button>
          <span className="text-ink-900/50">
            Page {page} of {pages}
          </span>
          <button disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="font-semibold text-brand-electric disabled:text-ink-900/30">
            Older →
          </button>
        </div>
      )}
    </div>
  );
}

function TxnRow({
  t,
  view,
  businesses,
  bizName,
  checked,
  onCheck,
  onEdit,
  onAct,
  hstRegistered,
  hstRate,
}: {
  t: TransactionDTO;
  view: View;
  businesses: Business[];
  bizName: Map<string, string>;
  checked: boolean;
  onCheck: (on: boolean) => void;
  onEdit: (e: Partial<TransactionDTO>) => void;
  onAct: (a: "approve" | "exclude" | "reopen", e?: Partial<TransactionDTO>) => void;
  hstRegistered: boolean;
  hstRate: number;
}) {
  const [hst, setHst] = useState(String(t.hstAmount || ""));
  const editable = t.reviewStatus === "NEEDS_REVIEW" && !t.pending;
  const isIn = t.amount > 0;
  const linked = t.matchedPaymentId || t.matchedExpenseId || t.transferPairId;
  const showHst = hstRegistered && t.usage === "BUSINESS" && (t.kind === "INCOME" || t.kind === "EXPENSE");
  const suggestedHst = Math.round(((Math.abs(t.amount) * hstRate) / (100 + hstRate)) * 100) / 100;

  return (
    <li className={`flex gap-3 px-4 py-3.5 ${t.pending ? "opacity-60" : ""}`}>
      {view === "inbox" && <input type="checkbox" className="mt-1.5" checked={checked} onChange={(e) => onCheck(e.target.checked)} aria-label="Select" />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-ink-900">{t.merchantName || t.name}</p>
            <p className="text-xs text-ink-900/50">
              {t.date} · {t.accountName}
              {t.accountMask ? ` ••${t.accountMask}` : ""}
              {t.merchantName && t.merchantName !== t.name ? ` · ${t.name}` : ""}
              {t.pending ? " · pending" : ""}
            </p>
          </div>
          <p className={`shrink-0 text-sm font-extrabold tabular-nums ${isIn ? "text-green-700" : "text-ink-900"}`}>
            {isIn ? "+" : "−"}
            {money(Math.abs(t.amount), t.currency)}
          </p>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {t.autoReason && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800 ring-1 ring-inset ring-sky-600/20">{t.autoReason}</span>}
          {!editable && (
            <span className="rounded-full bg-ink-900/5 px-2 py-0.5 text-[11px] font-semibold text-ink-900/60">
              {KIND_LABELS[t.kind]}
              {t.usage === "PERSONAL" ? " · Personal" : t.businessId ? ` · ${bizName.get(t.businessId) ?? ""}` : ""}
              {t.expenseCategory ? ` · ${CATEGORY_LABELS[t.expenseCategory]}` : ""}
              {t.hstAmount ? ` · HST ${money(t.hstAmount)}` : ""}
            </span>
          )}
          {t.currency !== "CAD" && <span className="text-[11px] font-semibold text-amber-700">{t.currency}</span>}
        </div>

        {editable && (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <select value={t.kind} onChange={(e) => onEdit({ kind: e.target.value as TransactionDTO["kind"] })} className={select} aria-label="Type">
              <option value="INCOME">Income</option>
              <option value="EXPENSE">Expense</option>
              <option value="TRANSFER">Transfer between my accounts</option>
              <option value="OTHER">Not income/expense (loan, owner draw…)</option>
            </select>
            <select value={t.usage} onChange={(e) => onEdit({ usage: e.target.value as TransactionDTO["usage"] })} className={select} aria-label="Business or personal">
              <option value="UNASSIGNED">Business or personal?</option>
              <option value="BUSINESS">Business</option>
              <option value="PERSONAL">Personal</option>
            </select>
            {t.usage === "BUSINESS" && (t.kind === "INCOME" || t.kind === "EXPENSE") && (
              <select value={t.businessId ?? ""} onChange={(e) => onEdit({ businessId: e.target.value || null })} className={select} aria-label="Brand">
                <option value="">Which brand?</option>
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            {t.usage === "BUSINESS" && t.kind === "EXPENSE" && (
              <select value={t.expenseCategory ?? ""} onChange={(e) => onEdit({ expenseCategory: (e.target.value || null) as TransactionDTO["expenseCategory"] })} className={select} aria-label="Category">
                <option value="">Category…</option>
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            )}
            {showHst && (
              <span className="flex items-center gap-1 text-xs text-ink-900/60">
                HST $
                <input
                  value={hst}
                  inputMode="decimal"
                  onChange={(e) => setHst(e.target.value)}
                  onBlur={() => onEdit({ hstAmount: Number(hst) || 0 })}
                  className="w-20 rounded-lg border border-ink-900/15 px-2 py-1.5 text-xs outline-none focus:border-brand-electric"
                  aria-label="HST amount"
                />
                {!t.hstAmount && (
                  <button
                    type="button"
                    onClick={() => {
                      setHst(String(suggestedHst));
                      onEdit({ hstAmount: suggestedHst });
                    }}
                    className="font-semibold text-brand-electric underline"
                    title={`${hstRate}% included in the amount`}
                  >
                    use {money(suggestedHst)}
                  </button>
                )}
              </span>
            )}
            <div className="ml-auto flex gap-2">
              <button onClick={() => onAct("exclude")} className={`${smallBtn} border border-ink-900/15 text-ink-900/70 hover:border-red-300 hover:text-red-700`}>
                Exclude
              </button>
              <button onClick={() => onAct("approve", { hstAmount: Number(hst) || 0 })} className={`${smallBtn} bg-brand-electric text-white hover:bg-brand-electric-light`}>
                Approve
              </button>
            </div>
          </div>
        )}

        {!editable && !t.pending && (
          <div className="mt-2 flex items-center gap-3 text-xs">
            {t.reviewStatus !== "NEEDS_REVIEW" && (
              <button onClick={() => onAct("reopen")} className="font-semibold text-brand-electric underline" title={linked ? "Unlinks the match or transfer pair" : undefined}>
                {linked ? "Unlink and review again" : "Review again"}
              </button>
            )}
            {t.notes && <span className="text-ink-900/50">{t.notes}</span>}
          </div>
        )}
      </div>
    </li>
  );
}
