import { formatMeetingDate, formatMeetingTime } from "./time";

/**
 * Branded meeting emails and calendar invites (pure functions, no I/O).
 * Table layout with inline styles so it renders in Gmail, Outlook and Apple Mail.
 */

export type Brand = {
  name: string;
  logoUrl: string | null; // absolute URL, or null for a text wordmark
  accent: string;
  headerBg: string;
  website: string | null;
  phone: string | null;
  email: string;
};

export type MeetingForEmail = {
  id: string;
  title: string;
  agenda: string | null;
  startAt: Date;
  durationMinutes: number;
  timeZone: string;
  guestName: string;
  guestEmail: string;
  meetUrl: string;
  sequence: number;
};

export type EmailKind = "invite" | "update" | "reminder" | "cancel";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there";

function intro(kind: EmailKind, m: MeetingForEmail, brand: Brand) {
  const hi = `Hi ${firstName(m.guestName)},`;
  switch (kind) {
    case "invite":
      return { heading: "You're booked in", lead: `${hi} thanks for your time. Here are the details for our video call with ${brand.name}.` };
    case "update":
      return { heading: "Updated meeting details", lead: `${hi} the details of our call have changed. Here's the latest information.` };
    case "reminder":
      return { heading: "See you tomorrow", lead: `${hi} a quick reminder about our video call tomorrow.` };
    case "cancel":
      return { heading: "Meeting cancelled", lead: `${hi} our call below has been cancelled. Reply to this email if you'd like to find a new time.` };
  }
}

export function subjectFor(kind: EmailKind, m: MeetingForEmail, brand: Brand) {
  const when = `${formatMeetingDate(m.startAt, m.timeZone)} at ${formatMeetingTime(m.startAt, m.timeZone)}`;
  switch (kind) {
    case "invite":
      return `${m.title} with ${brand.name}: ${when}`;
    case "update":
      return `Updated: ${m.title}, ${when}`;
    case "reminder":
      return `Reminder: ${m.title} tomorrow at ${formatMeetingTime(m.startAt, m.timeZone)}`;
    case "cancel":
      return `Cancelled: ${m.title}, ${when}`;
  }
}

function googleCalendarLink(m: MeetingForEmail, brand: Brand) {
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const end = new Date(m.startAt.getTime() + m.durationMinutes * 60000);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `${m.title} with ${brand.name}`,
    dates: `${fmt(m.startAt)}/${fmt(end)}`,
    details: `Join with Google Meet: ${m.meetUrl}`,
    location: m.meetUrl,
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

export function renderMeetingEmail(kind: EmailKind, m: MeetingForEmail, brand: Brand): { subject: string; html: string; text: string } {
  const { heading, lead } = intro(kind, m, brand);
  const date = formatMeetingDate(m.startAt, m.timeZone);
  const time = formatMeetingTime(m.startAt, m.timeZone);
  const cancelled = kind === "cancel";
  const meetDisplay = m.meetUrl.replace(/^https?:\/\//, "");

  const logo = brand.logoUrl
    ? `<img src="${esc(brand.logoUrl)}" alt="${esc(brand.name)}" height="40" style="display:block;height:40px;width:auto;border:0;outline:none;" />`
    : `<span style="font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:800;letter-spacing:2px;color:#ffffff;text-transform:uppercase;">${esc(brand.name)}</span>`;

  const row = (label: string, value: string) => `
    <tr>
      <td style="padding:6px 0;font-size:13px;color:#6b6b6b;width:110px;vertical-align:top;">${label}</td>
      <td style="padding:6px 0;font-size:15px;color:#111111;font-weight:600;">${value}</td>
    </tr>`;

  const agenda = m.agenda && !cancelled
    ? `<tr><td style="padding:0 32px 8px;"><p style="margin:16px 0 6px;font-size:13px;color:#6b6b6b;">What we'll cover</p><p style="margin:0;font-size:15px;line-height:1.6;color:#111111;white-space:pre-line;">${esc(m.agenda)}</p></td></tr>`
    : "";

  const actions = cancelled
    ? ""
    : `<tr><td style="padding:24px 32px 8px;">
        <a href="${esc(m.meetUrl)}" style="display:inline-block;background:${brand.accent};color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:14px 26px;border-radius:8px;">Join with Google Meet</a>
        <p style="margin:12px 0 0;font-size:13px;color:#6b6b6b;">Or open <a href="${esc(m.meetUrl)}" style="color:${brand.accent};">${esc(meetDisplay)}</a> on any device. No download needed on a computer.</p>
        <p style="margin:12px 0 0;font-size:13px;"><a href="${esc(googleCalendarLink(m, brand))}" style="color:#111111;">Add to Google Calendar</a><span style="color:#9a9a9a;"> · a calendar invite is also attached</span></p>
      </td></tr>`;

  const contact = [brand.phone, brand.website ? `<a href="${esc(brand.website)}" style="color:#6b6b6b;">${esc(brand.website.replace(/^https?:\/\//, ""))}</a>` : null, `<a href="mailto:${esc(brand.email)}" style="color:#6b6b6b;">${esc(brand.email)}</a>`]
    .filter(Boolean)
    .join(" &nbsp;·&nbsp; ");

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(heading)}</title></head>
<body style="margin:0;padding:0;background:#f3f3f3;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f3f3;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;">
    <tr><td style="background:${brand.headerBg};padding:22px 32px;">${logo}</td></tr>
    <tr><td style="height:4px;background:${brand.accent};line-height:4px;font-size:0;">&nbsp;</td></tr>
    <tr><td style="padding:28px 32px 4px;">
      <h1 style="margin:0 0 10px;font-size:22px;color:#111111;">${esc(heading)}</h1>
      <p style="margin:0;font-size:15px;line-height:1.6;color:#333333;">${esc(lead)}</p>
    </td></tr>
    <tr><td style="padding:16px 32px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #eeeeee;border-bottom:1px solid #eeeeee;padding:8px 0;${cancelled ? "text-decoration:line-through;color:#9a9a9a;" : ""}">
        ${row("Meeting", esc(m.title))}
        ${row("Date", esc(date))}
        ${row("Time", `${esc(time)} (${m.durationMinutes} min)`)}
        ${cancelled ? "" : row("Where", "Google Meet video call")}
      </table>
    </td></tr>
    ${agenda}
    ${actions}
    <tr><td style="padding:24px 32px 28px;">
      <p style="margin:0;font-size:14px;line-height:1.6;color:#333333;">${cancelled ? "" : "Need to change the time? Just reply to this email."}</p>
      <p style="margin:16px 0 0;font-size:14px;color:#111111;font-weight:700;">${esc(brand.name)}</p>
    </td></tr>
    <tr><td style="background:#fafafa;padding:16px 32px;font-size:12px;color:#6b6b6b;border-top:1px solid #eeeeee;">${contact}</td></tr>
  </table>
</td></tr>
</table>
</body></html>`;

  const text = [
    heading,
    "",
    lead,
    "",
    `Meeting: ${m.title}`,
    `Date: ${date}`,
    `Time: ${time} (${m.durationMinutes} min)`,
    ...(cancelled ? [] : [`Join with Google Meet: ${m.meetUrl}`]),
    ...(m.agenda && !cancelled ? ["", "What we'll cover:", m.agenda] : []),
    "",
    cancelled ? "" : "Need to change the time? Just reply to this email.",
    "",
    brand.name,
    [brand.phone, brand.website, brand.email].filter(Boolean).join(" · "),
  ].join("\n");

  return { subject: subjectFor(kind, m, brand), html, text };
}

const icsEscape = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Folds lines to 75 octets as RFC 5545 requires. */
function fold(line: string) {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    out.push(rest.slice(0, 74));
    rest = " " + rest.slice(74);
  }
  out.push(rest);
  return out.join("\r\n");
}

export function buildIcs(m: MeetingForEmail, brand: Brand, method: "REQUEST" | "CANCEL") {
  const end = new Date(m.startAt.getTime() + m.durationMinutes * 60000);
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//Pure Marketing//Meetings//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:meeting-${m.id}@puremarketing.ca`,
    `SEQUENCE:${m.sequence}`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(m.startAt)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(`${m.title} with ${brand.name}`)}`,
    `DESCRIPTION:${icsEscape(`Join with Google Meet: ${m.meetUrl}${m.agenda ? `\n\n${m.agenda}` : ""}`)}`,
    `LOCATION:${icsEscape(m.meetUrl)}`,
    `URL:${icsEscape(m.meetUrl)}`,
    `ORGANIZER;CN=${icsEscape(brand.name)}:mailto:${brand.email}`,
    `ATTENDEE;CN=${icsEscape(m.guestName)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${m.guestEmail}`,
    `STATUS:${method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    ...(method === "REQUEST"
      ? ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Reminder", "TRIGGER:-PT15M", "END:VALARM"]
      : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}
