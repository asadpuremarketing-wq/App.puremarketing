"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { MeetingDTO } from "@/lib/meetings/serialize";

type View = "upcoming" | "past" | "cancelled";
const TABS: { id: View; label: string }[] = [
  { id: "upcoming", label: "Upcoming" },
  { id: "past", label: "Past" },
  { id: "cancelled", label: "Cancelled" },
];

export function whenLabel(m: Pick<MeetingDTO, "startAt" | "timeZone">) {
  const d = new Date(m.startAt);
  return {
    day: d.toLocaleDateString("en-CA", { timeZone: m.timeZone, weekday: "short", month: "short", day: "numeric" }),
    time: d.toLocaleTimeString("en-CA", { timeZone: m.timeZone, hour: "numeric", minute: "2-digit" }),
  };
}

export function EmailBadge({ m }: { m: MeetingDTO }) {
  if (m.status === "CANCELLED") return <span className="rounded-full bg-ink-900/5 px-2 py-0.5 text-[11px] font-bold text-ink-900/50">Cancelled</span>;
  if (m.lastEmailError) return <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-700 ring-1 ring-inset ring-red-600/20">Email failed</span>;
  if (!m.meetUrl) return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-inset ring-amber-600/30">No Meet link</span>;
  if (!m.inviteSentAt) return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-inset ring-amber-600/30">Invite not sent</span>;
  return <span className="rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-bold text-green-700 ring-1 ring-inset ring-green-600/20">Invite sent</span>;
}

export default function MeetingsView() {
  const [view, setView] = useState<View>("upcoming");
  const [rows, setRows] = useState<MeetingDTO[] | null>(null);

  const load = useCallback(async (v: View) => {
    const res = await fetch(`/api/meetings?view=${v}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    setRows(res.ok ? data.meetings : []);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => load(view), 0);
    return () => clearTimeout(t);
  }, [view, load]);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">Meetings</h1>
          <p className="mt-1 text-sm text-ink-900/60">Google Meet calls with leads and clients. Guests get a branded invite and a reminder the day before.</p>
        </div>
        <Link href="/meetings/new" className="inline-flex min-h-[44px] items-center rounded-lg bg-brand-electric px-4 text-sm font-bold text-white transition hover:bg-brand-electric-light">
          + New meeting
        </Link>
      </div>

      <div className="mt-6 flex gap-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              setRows(null);
              setView(t.id);
            }}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${view === t.id ? "bg-ink-950 text-white" : "bg-white text-ink-900/60 ring-1 ring-ink-900/10 hover:text-ink-900"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="mt-4 overflow-hidden rounded-2xl border border-ink-900/10 bg-white shadow-sm">
        {rows === null ? (
          <p className="py-12 text-center text-sm text-ink-900/40">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-ink-900/45">
            {view === "upcoming" ? (
              <>
                No upcoming meetings. Use <strong>New meeting</strong>, or <strong>Schedule Meeting</strong> on a lead or client.
              </>
            ) : (
              "Nothing here yet."
            )}
          </p>
        ) : (
          <ul className="divide-y divide-ink-900/5">
            {rows.map((m) => {
              const w = whenLabel(m);
              return (
                <li key={m.id}>
                  <Link href={`/meetings/${m.id}`} className="grid gap-2 px-5 py-4 transition hover:bg-ink-950/[0.02] sm:grid-cols-[140px_1fr_auto] sm:items-center">
                    <div>
                      <p className="text-sm font-bold text-ink-900">{w.day}</p>
                      <p className="text-xs text-ink-900/55">
                        {w.time} · {m.durationMinutes} min
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink-900">
                        {m.title} with {m.guestName}
                      </p>
                      <p className="truncate text-xs text-ink-900/50">
                        {m.guestEmail}
                        {m.businessName ? ` · ${m.businessName}` : ""}
                      </p>
                    </div>
                    <EmailBadge m={m} />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
