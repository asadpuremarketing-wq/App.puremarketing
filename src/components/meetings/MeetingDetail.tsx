"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MeetingDTO } from "@/lib/meetings/serialize";
import { EmailBadge, whenLabel } from "./MeetingsView";

const btn =
  "inline-flex min-h-[40px] items-center justify-center rounded-lg border border-ink-900/15 bg-white px-3.5 text-sm font-semibold text-ink-900 transition hover:border-brand-electric/40 hover:text-brand-electric disabled:opacity-50";
const btnPrimary =
  "inline-flex min-h-[40px] items-center justify-center rounded-lg bg-brand-electric px-4 text-sm font-bold text-white transition hover:bg-brand-electric-light disabled:opacity-50";
const input = "w-full rounded-lg border border-ink-900/15 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-brand-electric";
const label = "mb-1 block text-xs font-semibold text-ink-900/60";

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-CA", { timeZone: "America/Toronto", dateStyle: "medium", timeStyle: "short" }) : null);

export default function MeetingDetail({
  initial,
  durations,
  links,
  initialMessage,
}: {
  initial: MeetingDTO;
  durations: readonly number[];
  links: { href: string; label: string }[];
  initialMessage?: { tone: "ok" | "error"; text: string } | null;
}) {
  const router = useRouter();
  const [m, setM] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState(initialMessage ?? null);
  const [editing, setEditing] = useState(false);
  const [needsUpdateEmail, setNeedsUpdateEmail] = useState(false);
  const [form, setForm] = useState({ title: m.title, date: m.date, time: m.time, durationMinutes: m.durationMinutes, guestName: m.guestName, guestEmail: m.guestEmail, guestPhone: m.guestPhone ?? "", agenda: m.agenda ?? "", privateNotes: m.privateNotes ?? "" });
  const w = whenLabel(m);
  const active = m.status === "SCHEDULED";

  async function call(key: string, url: string, body: unknown, ok: (data: Record<string, unknown>) => string) {
    setBusy(key);
    setMessage(null);
    try {
      const res = await fetch(url, { method: key === "save" || key === "complete" ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (data.meeting) setM(data.meeting);
      if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
      setMessage({ tone: "ok", text: ok(data) });
      router.refresh();
    } catch (err) {
      setMessage({ tone: "error", text: err instanceof Error ? err.message : "Something went wrong." });
      // Reload so status/badges reflect the failure.
      const res = await fetch(`/api/meetings/${m.id}`, { cache: "no-store" });
      if (res.ok) setM((await res.json()).meeting);
    } finally {
      setBusy(null);
    }
  }

  const send = (kind: "invite" | "update") =>
    call("send", `/api/meetings/${m.id}/send`, { kind }, () => {
      setNeedsUpdateEmail(false);
      return kind === "update" ? `Updated details emailed to ${m.guestEmail}.` : `Invitation emailed to ${m.guestEmail}.`;
    });

  const save = () =>
    call("save", `/api/meetings/${m.id}`, form, (data) => {
      setEditing(false);
      if (data.guestFacing) setNeedsUpdateEmail(true);
      return (data.warning as string) || (data.guestFacing ? "Saved. Send the guest the updated details below." : "Saved.");
    });

  const cancel = () => {
    if (!window.confirm("Cancel this meeting? The Google Calendar event and Meet link will be removed.")) return;
    const notify = m.inviteSentAt ? window.confirm(`Email ${m.guestName} that the meeting is cancelled?`) : false;
    call("cancel", `/api/meetings/${m.id}/cancel`, { notifyGuest: notify }, (data) =>
      [notify ? "Meeting cancelled and the guest was notified." : "Meeting cancelled.", ...((data.warnings as string[]) ?? [])].join(" ")
    );
  };

  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/meetings" className="text-sm font-medium text-ink-900/50 hover:text-ink-900">
        ← Back to Meetings
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">
              {m.title} with {m.guestName}
            </h1>
            <EmailBadge m={m} />
          </div>
          <p className="mt-1 text-sm text-ink-900/60">
            {w.day}, {w.time} (Toronto) · {m.durationMinutes} min{m.businessName ? ` · ${m.businessName}` : ""}
          </p>
        </div>
        {active && m.meetUrl && (
          <a href={m.meetUrl} target="_blank" rel="noreferrer" className={btnPrimary}>
            Join Google Meet
          </a>
        )}
      </div>

      {message && (
        <div className={`mt-4 rounded-xl border p-3 text-sm ${message.tone === "ok" ? "border-green-300 bg-green-50 text-green-800" : "border-red-300 bg-red-50 text-red-800"}`}>{message.text}</div>
      )}
      {m.lastEmailError && active && !message && <div className="mt-4 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">{m.lastEmailError}</div>}

      {active && (
        <div className="mt-5 flex flex-wrap gap-2">
          {!m.meetUrl && (
            <button onClick={() => call("link", `/api/meetings/${m.id}/meet-link`, {}, () => "Google Meet link created.")} disabled={busy !== null} className={btnPrimary}>
              {busy === "link" ? "Creating…" : "Create Meet link"}
            </button>
          )}
          {m.meetUrl && needsUpdateEmail && (
            <button onClick={() => send("update")} disabled={busy !== null} className={btnPrimary}>
              {busy === "send" ? "Sending…" : "Email updated details"}
            </button>
          )}
          {m.meetUrl && !needsUpdateEmail && (
            <button onClick={() => send("invite")} disabled={busy !== null} className={m.inviteSentAt ? btn : btnPrimary}>
              {busy === "send" ? "Sending…" : m.inviteSentAt ? "Resend invitation" : "Send invitation"}
            </button>
          )}
          {m.meetUrl && (
            <button
              onClick={() => {
                navigator.clipboard.writeText(m.meetUrl!);
                setMessage({ tone: "ok", text: "Meet link copied." });
              }}
              className={btn}
            >
              Copy Meet link
            </button>
          )}
          <button onClick={() => setEditing((e) => !e)} disabled={busy !== null} className={btn}>
            {editing ? "Close editing" : "Edit / reschedule"}
          </button>
          <button onClick={() => call("complete", `/api/meetings/${m.id}`, { status: "COMPLETED" }, () => "Marked as done.")} disabled={busy !== null} className={btn}>
            Mark as done
          </button>
          <button onClick={cancel} disabled={busy !== null} className={`${btn} hover:!border-red-300 hover:!text-red-700`}>
            Cancel meeting
          </button>
        </div>
      )}

      {editing && (
        <section className="mt-5 rounded-2xl border border-brand-electric/30 bg-white p-6 shadow-sm">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2 lg:col-span-4">
              <label className={label} htmlFor="e-title">Title</label>
              <input id="e-title" className={input} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div>
              <label className={label} htmlFor="e-date">Date</label>
              <input id="e-date" type="date" className={input} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div>
              <label className={label} htmlFor="e-time">Time (Toronto)</label>
              <input id="e-time" type="time" step={300} className={input} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
            </div>
            <div>
              <label className={label} htmlFor="e-dur">Length</label>
              <select id="e-dur" className={input} value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })}>
                {durations.map((d) => (
                  <option key={d} value={d}>
                    {d} minutes
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={label} htmlFor="e-phone">Phone</label>
              <input id="e-phone" className={input} value={form.guestPhone} onChange={(e) => setForm({ ...form, guestPhone: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="e-name">Guest name</label>
              <input id="e-name" className={input} value={form.guestName} onChange={(e) => setForm({ ...form, guestName: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="e-email">Guest email</label>
              <input id="e-email" type="email" className={input} value={form.guestEmail} onChange={(e) => setForm({ ...form, guestEmail: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="e-agenda">What you&apos;ll cover (emailed)</label>
              <textarea id="e-agenda" rows={3} className={input} value={form.agenda} onChange={(e) => setForm({ ...form, agenda: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="e-notes">Private notes</label>
              <textarea id="e-notes" rows={3} className={input} value={form.privateNotes} onChange={(e) => setForm({ ...form, privateNotes: e.target.value })} />
            </div>
          </div>
          <div className="mt-4 flex justify-end">
            <button onClick={save} disabled={busy !== null} className={btnPrimary}>
              {busy === "save" ? "Saving…" : "Save changes"}
            </button>
          </div>
        </section>
      )}

      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        <section className="rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-ink-900/50">Guest</h2>
          <dl className="flex flex-col gap-3 text-sm">
            <div>
              <dt className="text-xs text-ink-900/40">Name</dt>
              <dd className="text-ink-900">{m.guestName}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-900/40">Email</dt>
              <dd>
                <a href={`mailto:${m.guestEmail}`} className="text-ink-900 hover:text-brand-electric">
                  {m.guestEmail}
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-900/40">Phone</dt>
              <dd>{m.guestPhone ? <a href={`tel:${m.guestPhone}`} className="text-ink-900 hover:text-brand-electric">{m.guestPhone}</a> : <span className="text-ink-900/40">Not provided</span>}</dd>
            </div>
            {links.map((l) => (
              <div key={l.href}>
                <Link href={l.href} className="font-semibold text-brand-electric">
                  {l.label} →
                </Link>
              </div>
            ))}
          </dl>
        </section>
        <section className="rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-ink-900/50">Details</h2>
          <dl className="flex flex-col gap-3 text-sm">
            <div>
              <dt className="text-xs text-ink-900/40">Google Meet</dt>
              <dd className="break-all text-ink-900">{m.meetUrl ?? <span className="text-ink-900/40">Not created yet</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-900/40">Invitation</dt>
              <dd className="text-ink-900">{fmt(m.inviteSentAt) ? `Sent ${fmt(m.inviteSentAt)}` : <span className="text-ink-900/40">Not sent</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-900/40">Day-before reminder</dt>
              <dd className="text-ink-900">{fmt(m.reminderSentAt) ? `Sent ${fmt(m.reminderSentAt)}` : <span className="text-ink-900/40">{active ? "Sends automatically the morning before" : "Not sent"}</span>}</dd>
            </div>
            {m.agenda && (
              <div>
                <dt className="text-xs text-ink-900/40">What you&apos;ll cover</dt>
                <dd className="whitespace-pre-line text-ink-900">{m.agenda}</dd>
              </div>
            )}
            {m.privateNotes && (
              <div>
                <dt className="text-xs text-ink-900/40">Private notes</dt>
                <dd className="whitespace-pre-line text-ink-900">{m.privateNotes}</dd>
              </div>
            )}
          </dl>
        </section>
      </div>
    </div>
  );
}
