import type { Meeting } from "@prisma/client";
import { utcToZoned } from "./time";

export function serializeMeeting(m: Meeting & { business?: { name: string; slug: string } | null }) {
  const local = utcToZoned(m.startAt, m.timeZone);
  return {
    id: m.id,
    businessId: m.businessId,
    businessName: m.business?.name ?? null,
    customerId: m.customerId,
    leadId: m.leadId,
    jobId: m.jobId,
    title: m.title,
    agenda: m.agenda,
    privateNotes: m.privateNotes,
    startAt: m.startAt.toISOString(),
    date: local.dateKey,
    time: local.time,
    durationMinutes: m.durationMinutes,
    timeZone: m.timeZone,
    guestName: m.guestName,
    guestEmail: m.guestEmail,
    guestPhone: m.guestPhone,
    meetUrl: m.meetUrl,
    status: m.status,
    inviteSentAt: m.inviteSentAt?.toISOString() ?? null,
    reminderSentAt: m.reminderSentAt?.toISOString() ?? null,
    lastEmailError: m.lastEmailError,
  };
}
export type MeetingDTO = ReturnType<typeof serializeMeeting>;
