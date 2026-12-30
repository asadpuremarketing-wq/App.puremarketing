"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Business = { id: string; name: string };

export type MeetingPrefill = {
  businessId: string;
  customerId?: string | null;
  leadId?: string | null;
  jobId?: string | null;
  guestName?: string;
  guestEmail?: string;
  guestPhone?: string;
  title?: string;
  linkedLabel?: string | null; // e.g. "Lead: Jane Doe"
};

const input = "w-full rounded-lg border border-ink-900/15 bg-white px-3 py-2.5 text-sm text-ink-900 outline-none focus:border-brand-electric";
const label = "mb-1 block text-xs font-semibold text-ink-900/60";

function todayKey() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export default function MeetingForm({
  businesses,
  prefill,
  durations,
  leadSources,
  googleConnected,
  mailConfigured,
}: {
  businesses: Business[];
  prefill: MeetingPrefill;
  durations: readonly number[];
  leadSources: readonly string[];
  googleConnected: boolean;
  mailConfigured: boolean;
}) {
  const router = useRouter();
  const linked = Boolean(prefill.customerId);
  const [v, setV] = useState({
    businessId: prefill.businessId || businesses[0]?.id || "",
    title: prefill.title ?? "Intro call",
    date: "",
    time: "10:00",
    durationMinutes: 30,
    guestName: prefill.guestName ?? "",
    guestEmail: prefill.guestEmail ?? "",
    guestPhone: prefill.guestPhone ?? "",
    agenda: "",
    privateNotes: "",
    saveAsLead: true,
    leadSource: "Website Form",
    serviceRequested: "",
    meetUrl: "",
    sendInvite: true,
  });
  const [ownLink, setOwnLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof v>) => setV((s) => ({ ...s, ...patch }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/meetings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...v,
        customerId: prefill.customerId ?? null,
        leadId: prefill.leadId ?? null,
        jobId: prefill.jobId ?? null,
        saveAsLead: !linked && v.saveAsLead,
        meetUrl: ownLink ? v.meetUrl : null,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(data.error ?? "Could not create the meeting.");
    const warn = (data.warnings as string[] | undefined)?.join(" ");
    router.push(`/meetings/${data.meeting.id}${warn ? `?warning=${encodeURIComponent(warn)}` : "?created=1"}`);
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      {(!googleConnected || !mailConfigured) && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          {!googleConnected && <p>Google isn&apos;t connected yet, so Meet links can&apos;t be created automatically. The owner can connect it in Settings.</p>}
          {!mailConfigured && <p className={!googleConnected ? "mt-1" : ""}>Email sending isn&apos;t set up yet, so invitations can&apos;t be sent.</p>}
          <p className="mt-1">You can still save the meeting and send the invite once setup is done.</p>
        </div>
      )}

      <section className="rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-ink-900/50">Who</h2>
        {prefill.linkedLabel && (
          <p className="mb-4 rounded-lg bg-ink-950/[0.03] px-3 py-2 text-sm text-ink-900/70">
            Linked to <strong>{prefill.linkedLabel}</strong>
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={label} htmlFor="m-name">Guest name</label>
            <input id="m-name" required className={input} value={v.guestName} onChange={(e) => set({ guestName: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="m-email">Guest email</label>
            <input id="m-email" required type="email" className={input} value={v.guestEmail} onChange={(e) => set({ guestEmail: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="m-phone">Phone (optional)</label>
            <input id="m-phone" type="tel" className={input} value={v.guestPhone} onChange={(e) => set({ guestPhone: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="m-brand">Brand</label>
            <select id="m-brand" className={input} value={v.businessId} disabled={linked} onChange={(e) => set({ businessId: e.target.value })}>
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-ink-900/45">The email uses this brand&apos;s logo and details.</p>
          </div>
        </div>
        {!linked && (
          <div className="mt-4 rounded-xl border border-ink-900/10 p-4">
            <label className="flex items-center gap-2 text-sm font-semibold text-ink-900">
              <input type="checkbox" checked={v.saveAsLead} onChange={(e) => set({ saveAsLead: e.target.checked })} />
              Also save this person as a new lead
            </label>
            {v.saveAsLead && (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={label} htmlFor="m-source">Lead source</label>
                  <select id="m-source" className={input} value={v.leadSource} onChange={(e) => set({ leadSource: e.target.value })}>
                    {leadSources.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={label} htmlFor="m-service">Interested in (optional)</label>
                  <input id="m-service" className={input} placeholder="Consultation" value={v.serviceRequested} onChange={(e) => set({ serviceRequested: e.target.value })} />
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-sm font-bold uppercase tracking-wide text-ink-900/50">When</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2 lg:col-span-4">
            <label className={label} htmlFor="m-title">Meeting title</label>
            <input id="m-title" required className={input} value={v.title} onChange={(e) => set({ title: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="m-date">Date</label>
            <input id="m-date" required type="date" min={todayKey()} className={input} value={v.date} onChange={(e) => set({ date: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="m-time">Time (Toronto)</label>
            <input id="m-time" required type="time" step={300} className={input} value={v.time} onChange={(e) => set({ time: e.target.value })} />
          </div>
          <div>
            <label className={label} htmlFor="m-dur">Length</label>
            <select id="m-dur" className={input} value={v.durationMinutes} onChange={(e) => set({ durationMinutes: Number(e.target.value) })}>
              {durations.map((d) => (
                <option key={d} value={d}>
                  {d} minutes
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className={label} htmlFor="m-agenda">What you&apos;ll cover (shown in the email, optional)</label>
            <textarea id="m-agenda" rows={4} className={input} value={v.agenda} onChange={(e) => set({ agenda: e.target.value })} placeholder="Your goals, current marketing, and how we can help." />
          </div>
          <div>
            <label className={label} htmlFor="m-notes">Private notes (never emailed)</label>
            <textarea id="m-notes" rows={4} className={input} value={v.privateNotes} onChange={(e) => set({ privateNotes: e.target.value })} />
          </div>
        </div>
        <div className="mt-4">
          <label className="flex items-center gap-2 text-xs font-semibold text-ink-900/55">
            <input type="checkbox" checked={ownLink} onChange={(e) => setOwnLink(e.target.checked)} />
            Use my own meeting link instead of creating a new Google Meet
          </label>
          {ownLink && (
            <input className={`${input} mt-2`} type="url" placeholder="https://meet.google.com/..." value={v.meetUrl} onChange={(e) => set({ meetUrl: e.target.value })} required />
          )}
        </div>
      </section>

      <div className="flex flex-col gap-3 rounded-2xl border border-ink-900/10 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <label className="flex items-center gap-2 text-sm font-semibold text-ink-900">
          <input type="checkbox" checked={v.sendInvite} onChange={(e) => set({ sendInvite: e.target.checked })} />
          Email the invitation to the guest now
        </label>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          {error && <p className="text-sm font-medium text-red-700">{error}</p>}
          <button type="submit" disabled={busy} className="inline-flex min-h-[44px] items-center rounded-lg bg-brand-electric px-5 text-sm font-bold text-white transition hover:bg-brand-electric-light disabled:opacity-50">
            {busy ? "Creating…" : v.sendInvite ? "Create meeting & send invite" : "Create meeting"}
          </button>
        </div>
      </div>
    </form>
  );
}
