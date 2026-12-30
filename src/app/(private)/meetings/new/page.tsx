import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { customerFullName } from "@/lib/customers";
import { getActiveBusiness, listBusinesses } from "@/lib/businesses";
import { LEAD_SOURCES } from "@/lib/leads";
import { googleStatus, isGoogleConfigured } from "@/lib/meetings/google";
import { isMailConfigured } from "@/lib/meetings/mailer";
import { DURATIONS } from "@/lib/meetings/service";
import MeetingForm, { type MeetingPrefill } from "@/components/meetings/MeetingForm";

export const metadata = { title: "New meeting" };

type SearchParams = Promise<{ leadId?: string; customerId?: string; jobId?: string }>;

export default async function NewMeetingPage({ searchParams }: { searchParams: SearchParams }) {
  const { leadId, customerId, jobId } = await searchParams;
  const [businesses, active, google] = await Promise.all([listBusinesses(), getActiveBusiness(), googleStatus()]);

  let prefill: MeetingPrefill = { businessId: active?.id ?? businesses[0]?.id ?? "" };
  let back = { href: "/meetings", label: "Meetings" };

  if (leadId) {
    const lead = await prisma.lead.findUnique({ where: { id: leadId }, include: { customer: true } });
    if (!lead) notFound();
    const c = lead.customer;
    prefill = { businessId: c.businessId, customerId: c.id, leadId: lead.id, guestName: customerFullName(c), guestEmail: c.email ?? "", guestPhone: c.phone ?? "", title: "Intro call", linkedLabel: `Lead: ${customerFullName(c)} (${lead.serviceRequested})` };
    back = { href: `/leads/${lead.id}`, label: "Lead" };
  } else if (jobId) {
    const job = await prisma.job.findUnique({ where: { id: jobId }, include: { customer: true } });
    if (!job) notFound();
    const c = job.customer;
    prefill = { businessId: c.businessId, customerId: c.id, jobId: job.id, guestName: customerFullName(c), guestEmail: c.email ?? "", guestPhone: c.phone ?? "", title: `${job.service} check-in`, linkedLabel: `Project ${job.jobNumber}: ${customerFullName(c)}` };
    back = { href: `/jobs/${job.id}`, label: "Project" };
  } else if (customerId) {
    const c = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!c) notFound();
    prefill = { businessId: c.businessId, customerId: c.id, guestName: customerFullName(c), guestEmail: c.email ?? "", guestPhone: c.phone ?? "", title: "Meeting", linkedLabel: `Client: ${customerFullName(c)}` };
    back = { href: `/customers/${c.id}`, label: "Client" };
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Link href={back.href} className="text-sm font-medium text-ink-900/50 hover:text-ink-900">
        ← Back to {back.label}
      </Link>
      <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-ink-900">New meeting</h1>
      <p className="mt-1 mb-6 text-sm text-ink-900/60">A Google Meet link is created automatically and the guest gets a branded invitation from info@puremarketing.ca.</p>
      <MeetingForm
        businesses={businesses.map((b) => ({ id: b.id, name: b.name }))}
        prefill={prefill}
        durations={DURATIONS}
        leadSources={LEAD_SOURCES}
        googleConnected={isGoogleConfigured() && Boolean(google)}
        mailConfigured={isMailConfigured()}
      />
    </div>
  );
}
