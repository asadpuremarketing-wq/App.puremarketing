import nodemailer from "nodemailer";

/**
 * Sends mail through the business mailbox (Hostinger SMTP by default), so
 * guests see the real info@ address and replies land in that inbox.
 *
 *   SMTP_USER       mailbox address, e.g. info@puremarketing.ca (also the From address)
 *   SMTP_PASSWORD   mailbox password (set in Vercel only)
 *   SMTP_HOST       default smtp.hostinger.com
 *   SMTP_PORT       default 465 (SSL)
 *   MAIL_FROM_NAME  optional display name; defaults to the brand name per email
 */
export function isMailConfigured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASSWORD);
}

export function mailFromAddress() {
  return process.env.SMTP_USER ?? "";
}

let transport: nodemailer.Transporter | null = null;
function getTransport() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT || 465);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.hostinger.com",
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    });
  }
  return transport;
}

export async function sendMail(msg: {
  to: string;
  fromName: string;
  subject: string;
  html: string;
  text: string;
  ics?: { method: "REQUEST" | "CANCEL"; content: string };
}) {
  if (!isMailConfigured()) throw new Error("Email isn't set up yet (SMTP_USER and SMTP_PASSWORD in Vercel).");
  const from = mailFromAddress();
  await getTransport().sendMail({
    from: { name: process.env.MAIL_FROM_NAME || msg.fromName, address: from },
    replyTo: from,
    to: msg.to,
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
    ...(msg.ics ? { icalEvent: { method: msg.ics.method, filename: "invite.ics", content: msg.ics.content } } : {}),
  });
}
