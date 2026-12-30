"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const GOOGLE_RESULTS: Record<string, { tone: "ok" | "error"; text: string }> = {
  connected: { tone: "ok", text: "Google connected. New meetings will get a Meet link automatically." },
  denied: { tone: "error", text: "Google access was not granted." },
  expired: { tone: "error", text: "That sign-in attempt expired. Try Connect Google again." },
  error: { tone: "error", text: "Google sign-in failed. Check the Google Cloud setup (redirect URI and Calendar API) and try again." },
  forbidden: { tone: "error", text: "Only the owner can connect Google." },
  "not-configured": { tone: "error", text: "Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel first." },
};

export default function MeetingsSettings({
  googleConfigured,
  googleEmail,
  mailConfigured,
  fromAddress,
  businesses,
  googleResult,
}: {
  googleConfigured: boolean;
  googleEmail: string | null;
  mailConfigured: boolean;
  fromAddress: string;
  businesses: { id: string; name: string }[];
  googleResult?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState(googleResult ? (GOOGLE_RESULTS[googleResult] ?? null) : null);

  async function disconnect() {
    if (!window.confirm("Disconnect Google? New meetings won't get Meet links until you connect again. Existing links keep working.")) return;
    setBusy("disconnect");
    await fetch("/api/google/disconnect", { method: "POST" });
    setBusy(null);
    setMessage({ tone: "ok", text: "Google disconnected." });
    router.refresh();
  }

  async function test(businessId: string) {
    setBusy(`test-${businessId}`);
    setMessage(null);
    const res = await fetch("/api/meetings/test-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ businessId }) });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    setMessage(res.ok ? { tone: "ok", text: `Sample invitation sent to ${data.to}. Check that inbox (and spam).` } : { tone: "error", text: data.error ?? "Couldn't send." });
  }

  const pill = (ok: boolean, yes: string, no: string) => (
    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ring-1 ring-inset ${ok ? "bg-green-50 text-green-700 ring-green-600/20" : "bg-amber-50 text-amber-800 ring-amber-600/30"}`}>{ok ? yes : no}</span>
  );

  return (
    <div className="flex flex-col gap-5">
      {message && <div className={`rounded-xl border p-3 text-sm ${message.tone === "ok" ? "border-green-300 bg-green-50 text-green-800" : "border-red-300 bg-red-50 text-red-800"}`}>{message.text}</div>}

      <div className="flex flex-col gap-3 rounded-xl border border-ink-900/10 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <p className="text-sm font-bold text-ink-900">Google Meet links</p>
            {pill(Boolean(googleEmail), "Connected", "Not connected")}
          </div>
          <p className="mt-1 text-sm text-ink-900/60">
            {googleEmail
              ? `Meetings are created in ${googleEmail}'s Google Calendar. Google sends no emails of its own; guests only get your branded email.`
              : googleConfigured
                ? "Sign in with the Google account that should host your Meet calls."
                : "Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel first."}
          </p>
        </div>
        {googleEmail ? (
          <button onClick={disconnect} disabled={busy !== null} className="inline-flex min-h-[40px] items-center rounded-lg border border-ink-900/15 bg-white px-3.5 text-sm font-semibold text-ink-900 hover:border-red-300 hover:text-red-700 disabled:opacity-50">
            Disconnect
          </button>
        ) : (
          <a
            href={googleConfigured ? "/api/google/connect" : undefined}
            aria-disabled={!googleConfigured}
            className={`inline-flex min-h-[40px] items-center rounded-lg bg-brand-electric px-4 text-sm font-bold text-white transition hover:bg-brand-electric-light ${googleConfigured ? "" : "pointer-events-none opacity-50"}`}
          >
            Connect Google
          </a>
        )}
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-ink-900/10 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <p className="text-sm font-bold text-ink-900">Invitation emails</p>
            {pill(mailConfigured, "Ready", "Not set up")}
          </div>
          <p className="mt-1 text-sm text-ink-900/60">
            {mailConfigured ? `Sent from ${fromAddress}. Replies go to that inbox.` : "Needs SMTP_USER and SMTP_PASSWORD (your info@ mailbox) in Vercel."}
          </p>
        </div>
        {mailConfigured && (
          <div className="flex flex-wrap gap-2">
            {businesses.map((b) => (
              <button key={b.id} onClick={() => test(b.id)} disabled={busy !== null} className="inline-flex min-h-[40px] items-center rounded-lg border border-ink-900/15 bg-white px-3.5 text-sm font-semibold text-ink-900 hover:border-brand-electric/40 hover:text-brand-electric disabled:opacity-50">
                {busy === `test-${b.id}` ? "Sending…" : `Send ${b.name} sample`}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
