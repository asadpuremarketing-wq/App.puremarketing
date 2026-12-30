"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ConnectionDTO, AccountDTO } from "@/lib/banking/serialize";
import { createLinkToken, money, runPlaidLink } from "./plaidLink";
import CsvImport from "./CsvImport";

type Business = { id: string; name: string };
type HistoryOption = { days: number; label: string };
type Env = "production" | "sandbox";
type Allowance = { used: number; limit: number; remaining: number };

const STATUS: Record<ConnectionDTO["status"], { label: string; cls: string }> = {
  ACTIVE: { label: "Connected", cls: "bg-green-50 text-green-700 ring-green-600/20" },
  NEEDS_REAUTH: { label: "Needs reconnect", cls: "bg-amber-50 text-amber-800 ring-amber-600/30" },
  ERROR: { label: "Error", cls: "bg-red-50 text-red-700 ring-red-600/20" },
  DISCONNECTED: { label: "Disconnected", cls: "bg-ink-900/5 text-ink-900/50 ring-ink-900/10" },
};

const btn =
  "inline-flex min-h-[40px] items-center justify-center rounded-lg border border-ink-900/15 bg-white px-3.5 text-sm font-semibold text-ink-900 transition hover:border-brand-electric/40 hover:text-brand-electric disabled:opacity-50";
const btnPrimary =
  "inline-flex min-h-[44px] items-center justify-center rounded-lg bg-brand-electric px-4 text-sm font-bold text-white transition hover:bg-brand-electric-light disabled:opacity-50";
const select = "rounded-lg border border-ink-900/15 bg-white px-2.5 py-2 text-sm text-ink-900 outline-none focus:border-brand-electric";

function timeAgo(iso: string | null) {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  return new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
}

export default function BankingView({
  businesses,
  historyOptions,
  defaultHistoryDays,
  configured,
  missing,
  environments,
}: {
  businesses: Business[];
  historyOptions: HistoryOption[];
  defaultHistoryDays: number;
  configured: boolean;
  missing: string[];
  environments: Env[];
}) {
  const [connections, setConnections] = useState<ConnectionDTO[]>([]);
  const [needsReview, setNeedsReview] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [historyDays, setHistoryDays] = useState(defaultHistoryDays);
  const [env, setEnv] = useState<Env>(environments[0] ?? "production");
  const [allowance, setAllowance] = useState<Allowance | null>(null);
  const [importing, setImporting] = useState<{ accountId?: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/banking/overview", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setConnections(data.connections);
      setNeedsReview(data.needsReview);
      setAllowance(data.allowance);
    } else {
      setMessage({ tone: "error", text: data.error ?? "Could not load accounts." });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function run(key: string, fn: () => Promise<string | void>) {
    setBusy(key);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ tone: "ok", text });
      await load();
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setBusy(null);
    }
  }

  const connect = () => {
    if (env === "production" && allowance) {
      if (allowance.remaining <= 0) {
        setMessage({ tone: "error", text: `All ${allowance.limit} live connections are used. Use Edit accounts on an existing bank, or import a CSV statement.` });
        return;
      }
      const ok = window.confirm(
        `Connect a new bank or card (live)?\n\nThis uses 1 of your ${allowance.remaining} remaining live connections, even if you disconnect it later.\n\nTo add another account at a bank that's already connected, cancel and use Edit accounts on that bank instead (free).`
      );
      if (!ok) return;
    }
    run("connect", async () => {
      // Banks already connected in this environment: Link stops before the login step if one is picked.
      let blocked = connections
        .filter((c) => c.environment === env && c.status !== "DISCONNECTED" && c.institutionId)
        .map((c) => c.institutionId as string);
      for (let attempt = 0; attempt < 2; attempt++) {
        const { linkToken, environment } = await createLinkToken({ historyDays, environment: env });
        const result = await runPlaidLink({ linkToken, environment, historyDays, blockedInstitutionIds: blocked });
        if (result.status === "connected") return "Connected. Transactions are importing now and will keep updating automatically.";
        if (result.status === "closed") return;
        const different = window.confirm(
          `${result.institutionName} is already connected.\n\nTo add or remove accounts there, press Cancel and use Edit accounts on its card (no new connection used).\n\nPress OK only if this is a different login at the same bank (for example a separate business login).`
        );
        if (!different) return `Use Edit accounts on ${result.institutionName} to change which accounts are shared.`;
        blocked = blocked.filter((id) => id !== result.institutionId);
      }
    });
  };

  const reconnect = (c: ConnectionDTO) =>
    run(`reconnect-${c.id}`, async () => {
      const { linkToken, environment } = await createLinkToken({ connectionId: c.id });
      const result = await runPlaidLink({ linkToken, environment, connectionId: c.id });
      if (result.status === "connected") return `${c.institutionName} updated.`;
    });

  const sync = (c: ConnectionDTO) =>
    run(`sync-${c.id}`, async () => {
      const res = await fetch(`/api/banking/connections/${c.id}/sync`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Sync failed.");
      const r = data.result;
      return `Synced ${c.institutionName}: ${r.added} new, ${r.modified} updated, ${r.removed} removed, ${r.transfers} transfer pairs, ${r.matched} matched.`;
    });

  const disconnect = (c: ConnectionDTO) => {
    if (c.environment !== "production") {
      const what = c.environment === "manual" ? "CSV account" : "test connection";
      if (!window.confirm(`Delete the ${what} ${c.institutionName} and all its transactions?\n\nThis can't be undone.`)) return;
      run(`disconnect-${c.id}`, async () => {
        const res = await fetch(`/api/banking/connections/${c.id}?deleteHistory=1`, { method: "DELETE" });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not delete.");
        return `${c.institutionName} deleted.`;
      });
      return;
    }
    const keep = window.confirm(
      `Disconnect ${c.institutionName}?\n\nThe app will stop receiving new transactions. Press OK to keep the transaction history, or Cancel to choose whether to delete it.`
    );
    let deleteHistory = false;
    if (!keep) {
      deleteHistory = window.confirm(
        `Delete ${c.institutionName}'s accounts and transaction history from the app too?\n\nExpenses already approved from it stay in Expenses. This can't be undone.`
      );
      if (!deleteHistory) return;
    }
    run(`disconnect-${c.id}`, async () => {
      const res = await fetch(`/api/banking/connections/${c.id}${deleteHistory ? "?deleteHistory=1" : ""}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not disconnect.");
      return `${c.institutionName} disconnected${deleteHistory ? " and its history deleted" : ""}.`;
    });
  };

  const sandbox = (c: ConnectionDTO, action: "fire-webhook" | "reset-login") =>
    run(`sandbox-${c.id}`, async () => {
      const res = await fetch(`/api/banking/connections/${c.id}/sandbox`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Request failed.");
      return action === "fire-webhook"
        ? "Test webhook sent. Plaid will call the app in a few seconds."
        : "Login reset. Plaid will mark this connection as needing reconnect shortly.";
    });

  async function updateAccount(account: AccountDTO, patch: Partial<Pick<AccountDTO, "nickname" | "usage" | "businessId">>) {
    await run(`acct-${account.id}`, async () => {
      const res = await fetch(`/api/banking/accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not update the account.");
    });
  }

  const live = connections.filter((c) => c.status !== "DISCONNECTED");
  // Test (sandbox) balances are never mixed into the real totals.
  const allAccounts = live.filter((c) => c.environment !== "sandbox").flatMap((c) => c.accounts).filter((a) => !a.closedAt);
  const manualAccounts = connections
    .filter((c) => c.environment === "manual")
    .flatMap((c) => c.accounts.map((a) => ({ id: a.id, label: `${c.institutionName}: ${a.displayName}${a.mask ? ` ••${a.mask}` : ""}` })));
  const businessCash = allAccounts
    .filter((a) => a.type === "depository" && a.usage !== "PERSONAL")
    .reduce((s, a) => s + (a.currentBalance ?? 0), 0);
  const cardOwing = allAccounts
    .filter((a) => a.type === "credit" && a.usage !== "PERSONAL")
    .reduce((s, a) => s + (a.currentBalance ?? 0), 0);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">Banking</h1>
          <p className="mt-1 text-sm text-ink-900/60">
            Read-only connections through Plaid, plus CSV statements. Only you (the owner) can see this page.
          </p>
          {allowance && environments.includes("production") && (
            <p className="mt-1 text-xs text-ink-900/50">
              Live connections used: <strong className={allowance.remaining <= 2 ? "text-amber-700" : "text-ink-900"}>{allowance.used} of {allowance.limit}</strong>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => setImporting({})} disabled={busy !== null} className={btn}>
            Import CSV
          </button>
        {configured && (
          <>
            {environments.length > 1 && (
              <select value={env} onChange={(e) => setEnv(e.target.value as Env)} className={select} aria-label="Connection mode">
                <option value="production">Live</option>
                <option value="sandbox">Test (sandbox)</option>
              </select>
            )}
            <label className="text-xs font-semibold text-ink-900/55" htmlFor="history">
              Import history
            </label>
            <select id="history" value={historyDays} onChange={(e) => setHistoryDays(Number(e.target.value))} className={select}>
              {historyOptions.map((o) => (
                <option key={o.days} value={o.days}>
                  {o.label}
                </option>
              ))}
            </select>
            <button onClick={connect} disabled={busy !== null} className={btnPrimary}>
              {busy === "connect" ? "Opening…" : env === "sandbox" ? "+ Connect test bank" : "+ Connect bank or card"}
            </button>
          </>
        )}
        </div>
      </div>

      {!configured && (
        <div className="mt-6 rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
          <p className="font-bold">Plaid isn&apos;t set up yet</p>
          <p className="mt-1">
            Missing settings in Vercel: <code className="font-mono">{missing.join(", ")}</code>. CSV import works without it.
          </p>
        </div>
      )}

      {message && (
        <div
          className={`mt-6 rounded-xl border p-3 text-sm ${
            message.tone === "ok" ? "border-green-300 bg-green-50 text-green-800" : "border-red-300 bg-red-50 text-red-800"
          }`}
        >
          {message.text}
        </div>
      )}

      {importing && (
        <CsvImport
          businesses={businesses}
          manualAccounts={manualAccounts}
          initialAccountId={importing.accountId}
          onClose={() => setImporting(null)}
          onDone={(text) => {
            setImporting(null);
            setMessage({ tone: "ok", text });
            load();
          }}
        />
      )}

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-ink-900/10 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-900/45">Business cash</p>
          <p className="mt-2 text-2xl font-extrabold tabular-nums text-ink-900">{money(businessCash)}</p>
          <p className="mt-1 text-xs text-ink-900/40">Chequing and savings, excluding personal accounts</p>
        </div>
        <div className="rounded-2xl border border-ink-900/10 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-900/45">Credit card balances</p>
          <p className="mt-2 text-2xl font-extrabold tabular-nums text-ink-900">{money(cardOwing)}</p>
          <p className="mt-1 text-xs text-ink-900/40">Amount owing, excluding personal cards</p>
        </div>
        <Link href="/banking/review" className="card-surface-interactive rounded-2xl border border-ink-900/10 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-900/45">To review</p>
          <p className={`mt-2 text-2xl font-extrabold tabular-nums ${needsReview ? "text-brand-electric" : "text-ink-900"}`}>{needsReview}</p>
          <p className="mt-1 text-xs text-ink-900/40">Open the review inbox →</p>
        </Link>
      </div>

      <div className="mt-8 flex flex-col gap-5">
        {loading ? (
          <div className="rounded-2xl border border-dashed border-ink-900/15 bg-white py-12 text-center text-sm text-ink-900/40">Loading…</div>
        ) : connections.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-ink-900/15 bg-white py-12 text-center text-sm text-ink-900/45">
            No accounts yet. Use <strong>Connect bank or card</strong> to add RBC, Scotiabank or another bank, or <strong>Import CSV</strong> to load a statement.
          </div>
        ) : (
          connections.map((c) => {
            const st = STATUS[c.status];
            const disconnected = c.status === "DISCONNECTED";
            const manual = c.environment === "manual";
            return (
              <section key={c.id} className="overflow-hidden rounded-2xl border border-ink-900/10 bg-white shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-900/10 bg-ink-950/[0.02] px-5 py-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-ink-900">{c.institutionName}</h2>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset ${st.cls}`}>{st.label}</span>
                      {c.environment === "sandbox" && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold uppercase text-amber-800">Test data</span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-ink-900/50">
                      {manual ? "CSV statements · last import" : "Last synced"} {timeAgo(c.lastSyncedAt)}
                      {c.consentExpiresAt && ` · Access expires ${new Date(c.consentExpiresAt).toLocaleDateString("en-CA")}`}
                    </p>
                    {c.errorMessage && c.status !== "ACTIVE" && <p className="mt-1 text-xs font-medium text-red-700">{c.errorMessage}</p>}
                  </div>
                  {manual ? (
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => setImporting({ accountId: c.accounts[0]?.id })} disabled={busy !== null} className={btn}>
                        Import CSV
                      </button>
                      <button onClick={() => disconnect(c)} disabled={busy !== null} className={`${btn} hover:!border-red-300 hover:!text-red-700`}>
                        Delete
                      </button>
                    </div>
                  ) : !disconnected && (
                    <div className="flex flex-wrap gap-2">
                      {c.status !== "ACTIVE" && (
                        <button onClick={() => reconnect(c)} disabled={busy !== null} className={btnPrimary}>
                          Reconnect
                        </button>
                      )}
                      <button onClick={() => sync(c)} disabled={busy !== null} className={btn}>
                        {busy === `sync-${c.id}` ? "Syncing…" : "Sync now"}
                      </button>
                      {c.status === "ACTIVE" && (
                        <button onClick={() => reconnect(c)} disabled={busy !== null} className={btn} title="Add or remove accounts at this bank">
                          Edit accounts
                        </button>
                      )}
                      <button onClick={() => disconnect(c)} disabled={busy !== null} className={`${btn} hover:!border-red-300 hover:!text-red-700`}>
                        {c.environment === "sandbox" ? "Delete" : "Disconnect"}
                      </button>
                    </div>
                  )}
                </div>

                <div className="divide-y divide-ink-900/5">
                  {c.accounts.map((a) => (
                    <AccountRow key={a.id} account={a} businesses={businesses} disabled={busy !== null || disconnected} onChange={(p) => updateAccount(a, p)} />
                  ))}
                </div>

                {c.environment === "sandbox" && !disconnected && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-dashed border-amber-300 bg-amber-50/50 px-5 py-2.5 text-xs text-amber-900">
                    <span className="font-bold">Test tools:</span>
                    <button onClick={() => sandbox(c, "fire-webhook")} disabled={busy !== null} className="underline">
                      Send test webhook
                    </button>
                    <button onClick={() => sandbox(c, "reset-login")} disabled={busy !== null} className="underline">
                      Simulate expired login
                    </button>
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}

function AccountRow({
  account,
  businesses,
  disabled,
  onChange,
}: {
  account: AccountDTO;
  businesses: Business[];
  disabled: boolean;
  onChange: (patch: Partial<Pick<AccountDTO, "nickname" | "usage" | "businessId">>) => void;
}) {
  const [nickname, setNickname] = useState(account.nickname ?? "");
  const isCredit = account.type === "credit";

  return (
    <div className="grid gap-3 px-5 py-4 md:grid-cols-[1.6fr_1fr_1.4fr] md:items-center">
      <div className="min-w-0">
        <input
          value={nickname}
          placeholder={account.name}
          disabled={disabled}
          onChange={(e) => setNickname(e.target.value)}
          onBlur={() => {
            if ((account.nickname ?? "") !== nickname.trim()) onChange({ nickname: nickname.trim() || null });
          }}
          aria-label="Account nickname"
          title="Click to rename"
          className="w-full rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm font-bold text-ink-900 outline-none transition hover:border-ink-900/15 focus:border-brand-electric"
        />
        <p className="px-1.5 text-xs text-ink-900/50">
          {account.name}
          {account.mask ? ` ••${account.mask}` : ""} · {account.subtype ?? account.type}
          {account.closedAt ? " · no longer shared" : ""}
        </p>
      </div>

      <div className="px-1.5 md:text-right">
        <p className="text-sm font-bold tabular-nums text-ink-900">{money(account.currentBalance, account.currency)}</p>
        <p className="text-xs text-ink-900/45">
          {isCredit
            ? account.creditLimit != null
              ? `owing of ${money(account.creditLimit, account.currency)} limit`
              : "owing"
            : account.availableBalance != null
              ? `${money(account.availableBalance, account.currency)} available`
              : "current balance"}
        </p>
      </div>

      <div className="flex flex-wrap gap-2 md:justify-end">
        <select
          value={account.usage}
          disabled={disabled}
          onChange={(e) => onChange({ usage: e.target.value as AccountDTO["usage"] })}
          className={select}
          aria-label="Account use"
        >
          <option value="BUSINESS">Business</option>
          <option value="MIXED">Mixed</option>
          <option value="PERSONAL">Personal</option>
        </select>
        {account.usage !== "PERSONAL" && (
          <select
            value={account.businessId ?? ""}
            disabled={disabled}
            onChange={(e) => onChange({ businessId: e.target.value || null })}
            className={select}
            aria-label="Default brand"
          >
            <option value="">Brand: decide each time</option>
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}
