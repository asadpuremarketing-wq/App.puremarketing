import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { decryptSecret } from "@/lib/banking/crypto";
import { plaidFor, PlaidError } from "@/lib/banking/plaid-client";

type Params = Promise<{ id: string }>;

// Test-connection tools: fire a sync webhook, or force "login required".
export async function POST(request: Request, { params }: { params: Params }) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const { id } = await params;
  const { action } = (await request.json().catch(() => ({}))) as { action?: string };
  const conn = await prisma.bankConnection.findUnique({ where: { id } });
  if (!conn || conn.status === "DISCONNECTED") return NextResponse.json({ error: "Connection not found." }, { status: 404 });
  if (conn.environment !== "sandbox") return NextResponse.json({ error: "Only available for Test connections." }, { status: 400 });
  const plaid = plaidFor("sandbox");
  const token = decryptSecret(conn.accessTokenEnc);
  try {
    if (action === "fire-webhook") await plaid.sandboxFireWebhook(token, "SYNC_UPDATES_AVAILABLE");
    else if (action === "reset-login") await plaid.sandboxResetLogin(token);
    else return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof PlaidError ? err.message : "Request failed." }, { status: 502 });
  }
}
