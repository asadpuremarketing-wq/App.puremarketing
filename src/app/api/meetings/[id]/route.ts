import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/meetings/auth";
import { MeetingError, meetingUpdateSchema, updateMeeting } from "@/lib/meetings/service";
import { serializeMeeting } from "@/lib/meetings/serialize";

type Params = Promise<{ id: string }>;

export async function GET(_request: Request, { params }: { params: Params }) {
  const who = await requireUser();
  if ("denied" in who) return who.denied;
  const { id } = await params;
  const meeting = await prisma.meeting.findUnique({ where: { id }, include: { business: { select: { name: true, slug: true } } } });
  if (!meeting) return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
  return NextResponse.json({ meeting: serializeMeeting(meeting) });
}

export async function PATCH(request: Request, { params }: { params: Params }) {
  const who = await requireUser();
  if ("denied" in who) return who.denied;
  const { id } = await params;
  const parsed = meetingUpdateSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  try {
    const { meeting, guestFacing, warning } = await updateMeeting(id, parsed.data);
    return NextResponse.json({ meeting: serializeMeeting(meeting), guestFacing, warning });
  } catch (err) {
    if (err instanceof MeetingError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
