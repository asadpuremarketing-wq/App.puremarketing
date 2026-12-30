import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/meetings/auth";
import { createMeeting, meetingInputSchema, MeetingError } from "@/lib/meetings/service";
import { serializeMeeting } from "@/lib/meetings/serialize";

export const maxDuration = 60;

// List meetings: ?view=upcoming|past|cancelled, optional businessId, customerId.
export async function GET(request: Request) {
  const who = await requireUser();
  if ("denied" in who) return who.denied;
  const sp = new URL(request.url).searchParams;
  const view = sp.get("view") ?? "upcoming";
  const now = new Date(Date.now() - 60 * 60000); // keep meetings visible for an hour after they start
  const where: Prisma.MeetingWhereInput = {
    ...(sp.get("businessId") ? { businessId: sp.get("businessId")! } : {}),
    ...(sp.get("customerId") ? { customerId: sp.get("customerId")! } : {}),
    ...(view === "cancelled"
      ? { status: "CANCELLED" }
      : view === "past"
        ? { status: { not: "CANCELLED" }, OR: [{ startAt: { lt: now } }, { status: "COMPLETED" }] }
        : { status: "SCHEDULED", startAt: { gte: now } }),
  };
  const meetings = await prisma.meeting.findMany({
    where,
    include: { business: { select: { name: true, slug: true } } },
    orderBy: { startAt: view === "upcoming" ? "asc" : "desc" },
    take: 200,
  });
  return NextResponse.json({ meetings: meetings.map(serializeMeeting) });
}

export async function POST(request: Request) {
  const who = await requireUser();
  if ("denied" in who) return who.denied;
  const parsed = meetingInputSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  try {
    const { meeting, warnings } = await createMeeting(parsed.data, who.userId);
    return NextResponse.json({ meeting: serializeMeeting(meeting), warnings }, { status: 201 });
  } catch (err) {
    if (err instanceof MeetingError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
