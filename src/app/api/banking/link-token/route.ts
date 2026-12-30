import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { availableEnvs, isPlaidConfigured, normalizeHistoryDays, parseEnv, primaryEnv, webhookUrl } from "@/lib/banking/config";
import { liveAllowance } from "@/lib/banking/allowance";
import { decryptSecret } from "@/lib/banking/crypto";
import { plaidFor, PlaidError } from "@/lib/banking/plaid-client";

// Creates a Plaid Link token: a new connection in the chosen environment
// (Live or Test), or update mode (reconnect / edit accounts) when
// connectionId is given. Update mode reuses the existing connection, so it
// never uses up a new live connection.
export async function POST(request: Request) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  if (!isPlaidConfigured()) return NextResponse.json({ error: "Plaid is not configured yet." }, { status: 503 });

  const session = await auth();
  const body = (await request.json().catch(() => ({}))) as { connectionId?: string; historyDays?: number; environment?: string };

  let accessToken: string | undefined;
  let env = parseEnv(body.environment) ?? primaryEnv();
  if (body.connectionId) {
    const conn = await prisma.bankConnection.findUnique({ where: { id: body.connectionId } });
    if (!conn || conn.status === "DISCONNECTED") return NextResponse.json({ error: "Connection not found." }, { status: 404 });
    const connEnv = parseEnv(conn.environment);
    if (!connEnv) return NextResponse.json({ error: "CSV accounts are not linked to Plaid." }, { status: 400 });
    env = connEnv;
    accessToken = decryptSecret(conn.accessTokenEnc);
  } else if (env === "production") {
    const allowance = await liveAllowance();
    if (allowance.remaining <= 0) {
      return NextResponse.json(
        { error: `All ${allowance.limit} live connections in your Plaid plan are used. Use Reconnect or Edit accounts on an existing bank, or import a CSV statement.` },
        { status: 409 }
      );
    }
  }
  if (!availableEnvs().includes(env)) {
    return NextResponse.json({ error: env === "sandbox" ? "Test mode needs PLAID_SANDBOX_SECRET." : "Live mode is not configured." }, { status: 400 });
  }

  const params = {
    userId: session!.user!.id!,
    clientName: "Pure Marketing",
    historyDays: normalizeHistoryDays(body.historyDays),
    accessToken,
    webhook: webhookUrl(),
    redirectUri: process.env.PLAID_REDIRECT_URI || undefined,
  };
  try {
    let linkToken: string;
    try {
      linkToken = (await plaidFor(env).linkTokenCreate(params)).link_token;
    } catch (err) {
      // Redirect URI not yet allowed in the Plaid dashboard: continue without
      // it (banks that need OAuth won't work until it is added there).
      if (!(err instanceof PlaidError && params.redirectUri && /redirect/i.test(err.message))) throw err;
      linkToken = (await plaidFor(env).linkTokenCreate({ ...params, redirectUri: undefined })).link_token;
    }
    return NextResponse.json({ linkToken, environment: env });
  } catch (err) {
    const message = err instanceof PlaidError ? err.displayMessage || err.message : "Could not start Plaid Link.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
