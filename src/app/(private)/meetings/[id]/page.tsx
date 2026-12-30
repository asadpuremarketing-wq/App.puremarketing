import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { customerFullName } from "@/lib/customers";
import { DURATIONS } from "@/lib/meetings/service";
import { serializeMeeting } from "@/lib/meetings/serialize";
import MeetingDetail from "@/components/meetings/MeetingDetail";

export const metadata = { title: "Meeting" };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ created?: string; warning?: string }>;

export default async function MeetingPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const meeting = await prisma.meeting.findUnique({
    where: { id },
    include: { business: { select: { name: true, slug: true } }, customer: true, lead: true, job: true },
  });
  if (!meeting) notFound();

  const links = [
    ...(meeting.lead ? [{ href: `/leads/${meeting.lead.id}`, label: "View lead" }] : []),
    ...(meeting.customer ? [{ href: `/customers/${meeting.customer.id}`, label: `View client (${customerFullName(meeting.customer)})` }] : []),
    ...(meeting.job ? [{ href: `/jobs/${meeting.job.id}`, label: `View project ${meeting.job.jobNumber}` }] : []),
  ];
  const message = sp.warning
    ? { tone: "error" as const, text: `Meeting saved. ${sp.warning}` }
    : sp.created
      ? { tone: "ok" as const, text: meeting.inviteSentAt ? `Meeting created and the invitation was emailed to ${meeting.guestEmail}.` : "Meeting created." }
      : null;

  return <MeetingDetail initial={serializeMeeting(meeting)} durations={DURATIONS} links={links} initialMessage={message} />;
}
