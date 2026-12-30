import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/lib/banking/crypto";

/**
 * Google Calendar access for creating Google Meet links. One Google account
 * is connected once (OAuth, offline access); only the encrypted refresh
 * token is stored. Scope is limited to calendar events (no Gmail, no Drive).
 *
 * Events are created with sendUpdates=none, so Google itself emails nobody:
 * the guest only receives the branded email from the business mailbox.
 */

export const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events"];

export function isGoogleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.BANKING_ENCRYPTION_KEY);
}

export function googleRedirectUri(origin: string) {
  return process.env.GOOGLE_REDIRECT_URI || `${origin}/api/google/callback`;
}

export function googleAuthUrl(origin: string, state: string) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: googleRedirectUri(origin),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export class GoogleError extends Error {
  constructor(message: string, public readonly status: number, public readonly reconnect = false) {
    super(message);
    this.name = "GoogleError";
  }
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, ...body }),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, string>;
  if (!res.ok) {
    throw new GoogleError(data.error_description || data.error || "Google sign-in failed.", res.status, data.error === "invalid_grant");
  }
  return data;
}

function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

/** Finishes the OAuth flow and stores the connection. */
export async function connectGoogle(code: string, origin: string) {
  const data = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: googleRedirectUri(origin) });
  if (!data.refresh_token) throw new GoogleError("Google didn't return offline access. Remove the app's access in your Google account and try again.", 400);
  if (!String(data.scope ?? "").includes("calendar.events")) throw new GoogleError("Calendar permission wasn't granted. Tick the calendar box on Google's screen.", 400);
  const email = emailFromIdToken(data.id_token) ?? "Google account";
  await prisma.googleConnection.upsert({
    where: { id: "default" },
    update: { email, refreshTokenEnc: encryptSecret(data.refresh_token), scope: data.scope ?? "" },
    create: { id: "default", email, refreshTokenEnc: encryptSecret(data.refresh_token), scope: data.scope ?? "" },
  });
  return email;
}

export async function disconnectGoogle() {
  const conn = await prisma.googleConnection.findUnique({ where: { id: "default" } });
  if (!conn) return;
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(decryptSecret(conn.refreshTokenEnc))}`, { method: "POST" }).catch(() => {});
  await prisma.googleConnection.delete({ where: { id: "default" } });
}

export async function googleStatus() {
  const conn = await prisma.googleConnection.findUnique({ where: { id: "default" }, select: { email: true, connectedAt: true } });
  return conn;
}

async function accessToken(): Promise<string> {
  const conn = await prisma.googleConnection.findUnique({ where: { id: "default" } });
  if (!conn) throw new GoogleError("Google isn't connected. Connect it in Settings to create Meet links.", 400, true);
  const data = await tokenRequest({ refresh_token: decryptSecret(conn.refreshTokenEnc), grant_type: "refresh_token" });
  return data.access_token;
}

async function calendar<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = await accessToken();
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (res.status === 204) return {} as T;
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!res.ok) throw new GoogleError(data.error?.message || `Google Calendar error (${res.status}).`, res.status, res.status === 401);
  return data;
}

export type EventInput = {
  meetingId: string;
  title: string;
  description: string;
  start: Date;
  end: Date;
  timeZone: string;
  guestEmail: string;
  guestName: string;
};

type GoogleEvent = {
  id: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType: string; uri: string }[]; createRequest?: { status?: { statusCode: string } } };
};

function eventBody(e: EventInput) {
  return {
    summary: e.title,
    description: e.description,
    start: { dateTime: e.start.toISOString(), timeZone: e.timeZone },
    end: { dateTime: e.end.toISOString(), timeZone: e.timeZone },
    // The guest is on the event so they can join without waiting to be let in.
    attendees: [{ email: e.guestEmail, displayName: e.guestName }],
    guestsCanInviteOthers: false,
    reminders: { useDefault: true },
  };
}

function meetLink(ev: GoogleEvent) {
  return ev.hangoutLink ?? ev.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? null;
}

/** Creates the calendar event with a Google Meet link. */
export async function createMeetEvent(e: EventInput): Promise<{ eventId: string; meetUrl: string }> {
  let ev = await calendar<GoogleEvent>("POST", "?conferenceDataVersion=1&sendUpdates=none", {
    ...eventBody(e),
    conferenceData: { createRequest: { requestId: `pm-${e.meetingId}-${Date.now()}`, conferenceSolutionKey: { type: "hangoutsMeet" } } },
  });
  // The Meet link is usually ready at once; if still pending, re-read a few times.
  for (let i = 0; i < 4 && !meetLink(ev); i++) {
    await new Promise((r) => setTimeout(r, 700));
    ev = await calendar<GoogleEvent>("GET", `/${encodeURIComponent(ev.id)}`);
  }
  const url = meetLink(ev);
  if (!url) throw new GoogleError("Google created the event but no Meet link. Check that Google Meet is enabled for this account.", 502);
  return { eventId: ev.id, meetUrl: url };
}

export async function updateMeetEvent(eventId: string, e: EventInput) {
  await calendar("PATCH", `/${encodeURIComponent(eventId)}?sendUpdates=none`, eventBody(e));
}

export async function deleteMeetEvent(eventId: string) {
  try {
    await calendar("DELETE", `/${encodeURIComponent(eventId)}?sendUpdates=none`);
  } catch (err) {
    if (err instanceof GoogleError && (err.status === 404 || err.status === 410)) return;
    throw err;
  }
}
