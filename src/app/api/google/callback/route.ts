import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { timingSafeEqual } from "node:crypto";
import { isOwner } from "@/lib/banking/access";
import { connectGoogle } from "@/lib/meetings/google";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = url.origin;
  const back = (q: string) => {
    const res = NextResponse.redirect(`${origin}/settings?google=${q}#meetings`);
    res.cookies.delete({ name: "google_oauth_state", path: "/api/google" });
    return res;
  };
  if (!(await isOwner())) return back("forbidden");
  const state = url.searchParams.get("state") ?? "";
  const expected = (await cookies()).get("google_oauth_state")?.value ?? "";
  if (!state || state.length !== expected.length || !timingSafeEqual(Buffer.from(state), Buffer.from(expected))) return back("expired");
  if (url.searchParams.get("error")) return back("denied");
  const code = url.searchParams.get("code");
  if (!code) return back("error");
  try {
    await connectGoogle(code, origin);
    return back("connected");
  } catch {
    return back("error");
  }
}
