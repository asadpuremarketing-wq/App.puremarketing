import { NextResponse } from "next/server";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { brandFor } from "@/lib/meetings/service";
import { mailFromAddress, sendMail } from "@/lib/meetings/mailer";
import { buildIcs, renderMeetingEmail } from "@/lib/meetings/template";
import { listBusinesses } from "@/lib/businesses";

// Sends a sample invitation to the business mailbox itself, to check branding and delivery.
export async function POST(request: Request) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const { businessId } = (await request.json().catch(() => ({}))) as { businessId?: string };
  const businesses = await listBusinesses();
  const business = businesses.find((b) => b.id === businessId) ?? businesses[0];
  if (!business) return NextResponse.json({ error: "No brands found." }, { status: 400 });
  const to = mailFromAddress();
  if (!to) return NextResponse.json({ error: "Email isn't set up yet (SMTP_USER and SMTP_PASSWORD in Vercel)." }, { status: 400 });
  try {
    const brand = await brandFor(business.id);
    const sample = {
      id: "sample",
      title: "Intro call",
      agenda: "This is a sample invitation so you can check the branding.",
      startAt: new Date(Date.now() + 2 * 86_400_000),
      durationMinutes: 30,
      timeZone: "America/Toronto",
      guestName: "Sample Guest",
      guestEmail: to,
      meetUrl: "https://meet.google.com/abc-defg-hij",
      sequence: 0,
    };
    const { subject, html, text } = renderMeetingEmail("invite", sample, brand);
    await sendMail({ to, fromName: brand.name, subject: `[Test] ${subject}`, html, text, ics: { method: "REQUEST", content: buildIcs(sample, brand, "REQUEST") } });
    return NextResponse.json({ ok: true, to });
  } catch (err) {
    return NextResponse.json({ error: `Couldn't send: ${err instanceof Error ? err.message : "unknown error"}` }, { status: 502 });
  }
}
