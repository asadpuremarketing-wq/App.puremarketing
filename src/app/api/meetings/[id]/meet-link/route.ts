import { NextResponse } from "next/server";
import { requireUser } from "@/lib/meetings/auth";
import { MeetingError, retryMeetLink } from "@/lib/meetings/service";
import { serializeMeeting } from "@/lib/meetings/serialize";

type Params = Promise<{ id: string }>;

// Creates the Google Meet link for a meeting that doesn't have one yet.
export async function POST(_request: Request, { params }: { params: Params }) {
  const who = await requireUser();
  if ("denied" in who) return who.denied;
  const { id } = await params;
  try {
    return NextResponse.json({ meeting: serializeMeeting(await retryMeetLink(id)) });
  } catch (err) {
    if (err instanceof MeetingError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
