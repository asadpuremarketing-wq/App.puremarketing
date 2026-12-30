import { test } from "node:test";
import assert from "node:assert/strict";
import { addDaysToKey, utcToZoned, zonedToUtc } from "./time";
import { buildIcs, renderMeetingEmail, type Brand, type MeetingForEmail } from "./template";

const brand: Brand = { name: "Pure Marketing", logoUrl: "https://example.com/logo.png", accent: "#e62222", headerBg: "#050505", website: "https://www.puremarketing.ca", phone: null, email: "info@puremarketing.ca" };
const meeting: MeetingForEmail = {
  id: "m1",
  title: "Intro call",
  agenda: "Goals <and> budget",
  startAt: zonedToUtc("2026-07-15", "14:30"),
  durationMinutes: 30,
  timeZone: "America/Toronto",
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  meetUrl: "https://meet.google.com/abc-defg-hij",
  sequence: 2,
};

test("Toronto time converts to UTC across daylight saving", () => {
  assert.equal(zonedToUtc("2026-07-15", "14:30").toISOString(), "2026-07-15T18:30:00.000Z"); // EDT
  assert.equal(zonedToUtc("2026-01-15", "14:30").toISOString(), "2026-01-15T19:30:00.000Z"); // EST
  assert.deepEqual(utcToZoned(new Date("2026-07-15T18:30:00.000Z")), { dateKey: "2026-07-15", time: "14:30" });
  assert.equal(addDaysToKey("2026-12-31", 1), "2027-01-01");
});

test("invite email is branded, escaped and has the Meet link", () => {
  const { subject, html, text } = renderMeetingEmail("invite", meeting, brand);
  assert.match(subject, /Intro call with Pure Marketing/);
  assert.ok(html.includes("https://meet.google.com/abc-defg-hij"));
  assert.ok(html.includes("https://example.com/logo.png"));
  assert.ok(html.includes("#e62222"));
  assert.ok(html.includes("Goals &lt;and&gt; budget"));
  assert.ok(!html.includes("<and>"));
  assert.match(html, /Hi Jane,/);
  assert.match(text, /Join with Google Meet: https:\/\/meet\.google\.com/);
});

test("text wordmark when there is no logo; cancel email has no join button", () => {
  const { html } = renderMeetingEmail("cancel", meeting, { ...brand, name: "Northshot Media", logoUrl: null });
  assert.ok(html.includes("Northshot Media"));
  assert.ok(!html.includes("Join with Google Meet"));
  assert.match(renderMeetingEmail("reminder", meeting, brand).subject, /^Reminder: Intro call tomorrow/);
});

test("calendar invite is valid-looking iCalendar", () => {
  const ics = buildIcs(meeting, brand, "REQUEST");
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.includes("METHOD:REQUEST"));
  assert.ok(ics.includes("UID:meeting-m1@puremarketing.ca"));
  assert.ok(ics.includes("SEQUENCE:2"));
  assert.ok(ics.includes("DTSTART:20260715T183000Z"));
  assert.ok(ics.includes("DTEND:20260715T190000Z"));
  assert.ok(ics.includes("ORGANIZER;CN=Pure Marketing:mailto:info@puremarketing.ca"));
  assert.ok(ics.split("\r\n").every((l) => l.length <= 75));
  assert.ok(buildIcs(meeting, brand, "CANCEL").includes("STATUS:CANCELLED"));
});
