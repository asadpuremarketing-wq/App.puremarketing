import { NextResponse } from "next/server";
import { isPlaidConfigured } from "@/lib/banking/config";
import { syncAllConnections } from "@/lib/banking/sync";

export const maxDuration = 300;

// Daily safety net in case a webhook was missed. Vercel Cron sends
// "Authorization: Bearer <CRON_SECRET>" when CRON_SECRET is set.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (!isPlaidConfigured()) return NextResponse.json({ skipped: "Plaid not configured." });
  const results = await syncAllConnections();
  return NextResponse.json({ results });
}
