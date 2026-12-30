import Link from "next/link";
import { prisma } from "@/lib/prisma";

const outline =
  "inline-flex items-center gap-2 rounded-lg border border-ink-900/10 px-4 py-2.5 text-sm font-semibold text-ink-900 transition hover:border-brand-electric/40 hover:text-brand-electric";

/** "Schedule Meeting" button for lead / client / project headers. */
export function ScheduleMeetingButton({ query }: { query: string }) {
  return (
    <Link href={`/meetings/new?${query}`} className={outline}>
      Schedule Meeting
    </Link>
  );
}

function isDone(m: { status: string; startAt: Date }) {
  return m.status === "COMPLETED" || m.startAt.getTime() < Date.now();
}

/** Meetings with one client (server component). */
export default async function MeetingsPanel({ customerId, scheduleQuery }: { customerId: string; scheduleQuery: string }) {
  const meetings = await prisma.meeting.findMany({
    where: { customerId, status: { not: "CANCELLED" } },
    orderBy: { startAt: "desc" },
    take: 5,
  });
  return (
    <section className="mt-6 rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-ink-900/50">Meetings</h2>
        <Link href={`/meetings/new?${scheduleQuery}`} className="text-sm font-semibold text-brand-electric">
          + Schedule
        </Link>
      </div>
      {meetings.length === 0 ? (
        <p className="text-sm text-ink-900/45">No meetings yet.</p>
      ) : (
        <ul className="divide-y divide-ink-900/5">
          {meetings.map((m) => (
            <li key={m.id}>
              <Link href={`/meetings/${m.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm hover:text-brand-electric">
                <span className="font-semibold text-ink-900">{m.title}</span>
                <span className="text-ink-900/55">
                  {m.startAt.toLocaleString("en-CA", { timeZone: m.timeZone, dateStyle: "medium", timeStyle: "short" })}
                  {isDone(m) ? " · done" : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
