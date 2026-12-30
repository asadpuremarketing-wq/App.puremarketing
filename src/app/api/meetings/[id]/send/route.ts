import { NextResponse } from "next/server";
import { requireUser } from "@/lib/meetings/auth";
import { sendMeetingEmail } from "@/lib/meetings/service";

type Params = Promise<{ id: string }>;

// Sends (or re-sends) the invitation, or an "updated details" email.
export async function POST(request: Request, { params }: { params: Params }) {
  const who = await requireUser();
  if ("denied" in who) return who.denied;
  const { id } = await params;
  const { kind } = (await request.json().catch(() => ({}))) as { kind?: string };
  const result = await sendMeetingEmail(id, kind === "update" ? "update" : "invite");
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}
