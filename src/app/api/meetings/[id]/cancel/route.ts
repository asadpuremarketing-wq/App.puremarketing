import { NextResponse } from "next/server";
import { requireUser } from "@/lib/meetings/auth";
import { cancelMeeting, MeetingError } from "@/lib/meetings/service";
import { serializeMeeting } from "@/lib/meetings/serialize";

type Params = Promise<{ id: string }>;

export async function POST(request: Request, { params }: { params: Params }) {
  const who = await requireUser();
  if ("denied" in who) return who.denied;
  const { id } = await params;
  const { notifyGuest } = (await request.json().catch(() => ({}))) as { notifyGuest?: boolean };
  try {
    const { meeting, warnings } = await cancelMeeting(id, Boolean(notifyGuest));
    return NextResponse.json({ meeting: serializeMeeting(meeting), warnings });
  } catch (err) {
    if (err instanceof MeetingError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
