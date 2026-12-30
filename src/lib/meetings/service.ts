import { z } from "zod";
import type { Meeting } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { appUrl } from "@/lib/banking/config";
import { LEAD_SOURCES } from "@/lib/leads";
import { createMeetEvent, deleteMeetEvent, GoogleError, googleStatus, updateMeetEvent, type EventInput } from "./google";
import { isMailConfigured, mailFromAddress, sendMail } from "./mailer";
import { buildIcs, renderMeetingEmail, type Brand, type EmailKind, type MeetingForEmail } from "./template";
import { addDaysToKey, BUSINESS_TZ, utcToZoned, zonedToUtc } from "./time";

export const DURATIONS = [15, 30, 45, 60, 90] as const;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const meetingInputSchema = z.object({
  businessId: z.string().min(1, "Choose a brand."),
  customerId: z.string().min(1).optional().nullable(),
  leadId: z.string().min(1).optional().nullable(),
  jobId: z.string().min(1).optional().nullable(),
  // New person: also save them as a lead.
  saveAsLead: z.boolean().optional(),
  leadSource: z.string().optional(),
  serviceRequested: z.string().trim().max(100).optional(),

  title: z.string().trim().min(1, "Give the meeting a title.").max(120),
  agenda: optionalText(2000),
  privateNotes: optionalText(2000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date."),
  time: z.string().regex(/^\d{2}:\d{2}$/, "Pick a time."),
  durationMinutes: z.coerce.number().int().refine((n) => (DURATIONS as readonly number[]).includes(n), "Pick a duration."),
  guestName: z.string().trim().min(1, "Guest name is required.").max(120),
  guestEmail: z.string().trim().toLowerCase().email("Enter a valid email address."),
  guestPhone: optionalText(40),
  meetUrl: z
    .string()
    .trim()
    .url("Enter a full link starting with https://")
    .optional()
    .nullable()
    .or(z.literal("").transform(() => null)),
  sendInvite: z.boolean().optional(),
});
export type MeetingInput = z.infer<typeof meetingInputSchema>;

export const meetingUpdateSchema = meetingInputSchema
  .pick({ title: true, agenda: true, privateNotes: true, date: true, time: true, durationMinutes: true, guestName: true, guestEmail: true, guestPhone: true })
  .partial()
  .extend({ status: z.enum(["SCHEDULED", "COMPLETED"]).optional() });

export class MeetingError extends Error {}

// ---------------------------------------------------------------- branding

const DEFAULT_BRANDS: Record<string, Omit<Brand, "email">> = {
  "pure-marketing": {
    name: "Pure Marketing",
    logoUrl: "/brand/logo-horizontal-white.png",
    accent: "#e62222",
    headerBg: "#050505",
    website: "https://www.puremarketing.ca",
    phone: null,
  },
  "northshot-media": {
    name: "Northshot Media",
    logoUrl: null,
    accent: "#1f1f1f",
    headerBg: "#0b0b0b",
    website: null,
    phone: null,
  },
};

export async function brandFor(businessId: string): Promise<Brand> {
  const business = await prisma.business.findUnique({ where: { id: businessId }, include: { settings: true } });
  if (!business) throw new MeetingError("Unknown brand.");
  const base = DEFAULT_BRANDS[business.slug] ?? { ...DEFAULT_BRANDS["pure-marketing"], name: business.name, logoUrl: null };
  const s = business.settings;
  const absolute = (u: string | null) => (!u ? null : /^https?:\/\//.test(u) ? u : appUrl() ? `${appUrl()}${u}` : null);
  return {
    ...base,
    name: s?.businessName && s.businessName !== "Pure Marketing" ? s.businessName : base.name,
    logoUrl: absolute(s?.logoUrl || base.logoUrl),
    website: s?.website || base.website,
    phone: s?.phone || base.phone,
    email: mailFromAddress() || s?.email || "info@puremarketing.ca",
  };
}

// ---------------------------------------------------------------- helpers

function toEmail(m: Meeting): MeetingForEmail {
  if (!m.meetUrl) throw new MeetingError("This meeting has no Google Meet link yet.");
  return {
    id: m.id,
    title: m.title,
    agenda: m.agenda,
    startAt: m.startAt,
    durationMinutes: m.durationMinutes,
    timeZone: m.timeZone,
    guestName: m.guestName,
    guestEmail: m.guestEmail,
    meetUrl: m.meetUrl,
    sequence: m.sequence,
  };
}

function eventInput(m: Pick<Meeting, "id" | "title" | "agenda" | "startAt" | "durationMinutes" | "timeZone" | "guestEmail" | "guestName">, brand: Brand): EventInput {
  return {
    meetingId: m.id,
    title: `${m.title}: ${m.guestName}`,
    description: [`${brand.name} video call with ${m.guestName} (${m.guestEmail}).`, m.agenda ?? ""].filter(Boolean).join("\n\n"),
    start: m.startAt,
    end: new Date(m.startAt.getTime() + m.durationMinutes * 60000),
    timeZone: m.timeZone,
    guestEmail: m.guestEmail,
    guestName: m.guestName,
  };
}

function splitName(name: string) {
  const parts = name.trim().split(/\s+/);
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") || "-" };
}

/** Creates the Meet link for a saved meeting. Returns an error message instead of throwing. */
async function ensureMeetLink(meeting: Meeting): Promise<{ meeting: Meeting; error?: string }> {
  if (meeting.meetUrl) return { meeting };
  if (!(await googleStatus())) return { meeting, error: "Google isn't connected, so no Meet link was created. Connect Google in Settings, then use Create Meet link." };
  try {
    const brand = await brandFor(meeting.businessId);
    const { eventId, meetUrl } = await createMeetEvent(eventInput(meeting, brand));
    return { meeting: await prisma.meeting.update({ where: { id: meeting.id }, data: { googleEventId: eventId, meetUrl } }) };
  } catch (err) {
    return { meeting, error: err instanceof Error ? `Couldn't create the Meet link: ${err.message}` : "Couldn't create the Meet link." };
  }
}

// ---------------------------------------------------------------- actions

export async function createMeeting(input: MeetingInput, userId: string | null) {
  const startAt = zonedToUtc(input.date, input.time, BUSINESS_TZ);
  if (startAt.getTime() < Date.now() - 5 * 60000) throw new MeetingError("That time has already passed.");
  if (!(await prisma.business.findUnique({ where: { id: input.businessId }, select: { id: true } }))) throw new MeetingError("Unknown brand.");

  let customerId = input.customerId ?? null;
  let leadId = input.leadId ?? null;
  if (customerId) {
    const c = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } });
    if (!c) throw new MeetingError("Client not found.");
  } else if (input.saveAsLead) {
    // Same email already a client of this brand: link to them instead of duplicating.
    const existing = await prisma.customer.findFirst({
      where: { businessId: input.businessId, email: { equals: input.guestEmail, mode: "insensitive" } },
      select: { id: true },
    });
    if (existing) customerId = existing.id;
  }
  if (!customerId && input.saveAsLead) {
    const source = LEAD_SOURCES.includes(input.leadSource as (typeof LEAD_SOURCES)[number]) ? input.leadSource! : "Other";
    const customer = await prisma.customer.create({
      data: { businessId: input.businessId, ...splitName(input.guestName), email: input.guestEmail, phone: input.guestPhone, status: "LEAD" },
    });
    const lead = await prisma.lead.create({
      data: { customerId: customer.id, serviceRequested: input.serviceRequested || "Consultation", leadSource: source, status: "CONTACTED" },
    });
    customerId = customer.id;
    leadId = lead.id;
  }

  let meeting = await prisma.meeting.create({
    data: {
      businessId: input.businessId,
      customerId,
      leadId,
      jobId: input.jobId ?? null,
      title: input.title,
      agenda: input.agenda,
      privateNotes: input.privateNotes,
      startAt,
      durationMinutes: input.durationMinutes,
      timeZone: BUSINESS_TZ,
      guestName: input.guestName,
      guestEmail: input.guestEmail,
      guestPhone: input.guestPhone,
      meetUrl: input.meetUrl ?? null,
      createdById: userId,
    },
  });

  const warnings: string[] = [];
  const linked = await ensureMeetLink(meeting);
  meeting = linked.meeting;
  if (linked.error) warnings.push(linked.error);

  if (input.sendInvite !== false && meeting.meetUrl) {
    const sent = await sendMeetingEmail(meeting.id, "invite");
    if (!sent.ok) warnings.push(sent.error);
  }
  return { meeting: await prisma.meeting.findUniqueOrThrow({ where: { id: meeting.id } }), warnings };
}

export async function retryMeetLink(id: string) {
  const meeting = await prisma.meeting.findUnique({ where: { id } });
  if (!meeting) throw new MeetingError("Meeting not found.");
  const r = await ensureMeetLink(meeting);
  if (r.error) throw new MeetingError(r.error);
  return r.meeting;
}

export async function updateMeeting(id: string, patch: z.infer<typeof meetingUpdateSchema>) {
  const before = await prisma.meeting.findUnique({ where: { id } });
  if (!before) throw new MeetingError("Meeting not found.");
  if (before.status === "CANCELLED") throw new MeetingError("This meeting was cancelled.");

  const current = utcToZoned(before.startAt, before.timeZone);
  const startAt = patch.date || patch.time ? zonedToUtc(patch.date ?? current.dateKey, patch.time ?? current.time, before.timeZone) : before.startAt;
  const data = {
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.agenda !== undefined ? { agenda: patch.agenda } : {}),
    ...(patch.privateNotes !== undefined ? { privateNotes: patch.privateNotes } : {}),
    ...(patch.durationMinutes !== undefined ? { durationMinutes: patch.durationMinutes } : {}),
    ...(patch.guestName !== undefined ? { guestName: patch.guestName } : {}),
    ...(patch.guestEmail !== undefined ? { guestEmail: patch.guestEmail } : {}),
    ...(patch.guestPhone !== undefined ? { guestPhone: patch.guestPhone } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    startAt,
  };
  // Changes the guest should hear about.
  const guestFacing =
    startAt.getTime() !== before.startAt.getTime() ||
    (data.durationMinutes ?? before.durationMinutes) !== before.durationMinutes ||
    (data.title ?? before.title) !== before.title ||
    (data.agenda !== undefined && data.agenda !== before.agenda) ||
    (data.guestEmail ?? before.guestEmail) !== before.guestEmail;
  if (guestFacing && startAt.getTime() < Date.now() - 5 * 60000) throw new MeetingError("That time has already passed.");

  const meeting = await prisma.meeting.update({
    where: { id },
    data: {
      ...data,
      ...(guestFacing ? { sequence: { increment: 1 } } : {}),
      ...(startAt.getTime() !== before.startAt.getTime() ? { reminderSentAt: null } : {}),
    },
  });

  let warning: string | undefined;
  if (guestFacing && meeting.googleEventId) {
    try {
      await updateMeetEvent(meeting.googleEventId, eventInput(meeting, await brandFor(meeting.businessId)));
    } catch (err) {
      warning = `Saved, but Google Calendar wasn't updated: ${err instanceof Error ? err.message : "error"}`;
    }
  }
  return { meeting, guestFacing: guestFacing && Boolean(before.inviteSentAt), warning };
}

export async function cancelMeeting(id: string, notifyGuest: boolean) {
  const meeting = await prisma.meeting.findUnique({ where: { id } });
  if (!meeting) throw new MeetingError("Meeting not found.");
  const updated = await prisma.meeting.update({ where: { id }, data: { status: "CANCELLED", sequence: { increment: 1 } } });
  const warnings: string[] = [];
  if (notifyGuest && updated.meetUrl && meeting.inviteSentAt) {
    const sent = await sendMeetingEmail(id, "cancel");
    if (!sent.ok) warnings.push(sent.error);
  }
  if (meeting.googleEventId) {
    try {
      await deleteMeetEvent(meeting.googleEventId);
    } catch (err) {
      warnings.push(`Google Calendar event wasn't removed: ${err instanceof Error ? err.message : "error"}`);
    }
  }
  return { meeting: updated, warnings };
}

export async function sendMeetingEmail(id: string, kind: EmailKind): Promise<{ ok: true } | { ok: false; error: string }> {
  const meeting = await prisma.meeting.findUnique({ where: { id } });
  if (!meeting) return { ok: false, error: "Meeting not found." };
  if (kind !== "cancel" && meeting.status !== "SCHEDULED") return { ok: false, error: "Only scheduled meetings can be emailed." };
  if (!meeting.meetUrl) return { ok: false, error: "Create the Meet link first." };
  if (!isMailConfigured()) return { ok: false, error: "Email isn't set up yet, so nothing was sent. Add SMTP_USER and SMTP_PASSWORD in Vercel." };
  try {
    const brand = await brandFor(meeting.businessId);
    const m = toEmail(meeting);
    const { subject, html, text } = renderMeetingEmail(kind, m, brand);
    await sendMail({
      to: meeting.guestEmail,
      fromName: brand.name,
      subject,
      html,
      text,
      ics: { method: kind === "cancel" ? "CANCEL" : "REQUEST", content: buildIcs(m, brand, kind === "cancel" ? "CANCEL" : "REQUEST") },
    });
    await prisma.meeting.update({
      where: { id },
      data: {
        lastEmailError: null,
        ...(kind === "invite" || kind === "update" ? { inviteSentAt: new Date() } : {}),
        ...(kind === "reminder" ? { reminderSentAt: new Date() } : {}),
      },
    });
    return { ok: true };
  } catch (err) {
    const error = `Email not sent: ${err instanceof Error ? err.message : "unknown error"}`;
    await prisma.meeting.update({ where: { id }, data: { lastEmailError: error.slice(0, 500) } });
    return { ok: false, error };
  }
}

/** Day-before reminders: meetings tomorrow (business time zone) whose invite went out. */
export async function sendDueReminders() {
  const today = utcToZoned(new Date()).dateKey;
  const tomorrow = addDaysToKey(today, 1);
  const from = zonedToUtc(tomorrow, "00:00");
  const to = zonedToUtc(addDaysToKey(tomorrow, 1), "00:00");
  const due = await prisma.meeting.findMany({
    where: { status: "SCHEDULED", inviteSentAt: { not: null }, reminderSentAt: null, startAt: { gte: from, lt: to } },
    select: { id: true },
  });
  const results = [];
  for (const m of due) results.push({ id: m.id, ...(await sendMeetingEmail(m.id, "reminder")) });
  return results;
}

export function isGoogleAuthError(err: unknown) {
  return err instanceof GoogleError && err.reconnect;
}
