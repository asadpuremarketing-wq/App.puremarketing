import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { isOwner } from "@/lib/banking/access";
import { googleAuthUrl, isGoogleConfigured } from "@/lib/meetings/google";

// Starts the one-time Google sign-in that lets the app create Meet links.
export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  if (!(await isOwner())) return NextResponse.redirect(`${origin}/settings?google=forbidden`);
  if (!isGoogleConfigured()) return NextResponse.redirect(`${origin}/settings?google=not-configured`);
  const state = randomBytes(24).toString("hex");
  const res = NextResponse.redirect(googleAuthUrl(origin, state));
  res.cookies.set("google_oauth_state", state, { httpOnly: true, secure: origin.startsWith("https"), sameSite: "lax", path: "/api/google", maxAge: 600 });
  return res;
}
