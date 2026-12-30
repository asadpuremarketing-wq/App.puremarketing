import { NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { availableEnvs, isPlaidConfigured, parseEnv } from "@/lib/banking/config";
import { verifyPlaidWebhook } from "@/lib/banking/webhook";
import { syncConnection } from "@/lib/banking/sync";

export const maxDuration = 60;

/**
 * Plaid webhooks. Public (Plaid has no login), so every request must pass
 * signature verification before anything is touched. Work runs after the
 * response so Plaid gets a fast 200.
 */
export async function POST(request: Request) {
  if (!isPlaidConfigured()) return NextResponse.json({ error: "Not configured." }, { status: 503 });

  const raw = await request.text();
  let body: { environment?: string; webhook_type?: string; webhook_code?: string; item_id?: string; error?: { error_code?: string; error_message?: string } | null };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  // The key used to check the signature comes from the environment the
  // webhook claims; the connection must belong to that same environment.
  const env = parseEnv(body.environment);
  const verified = env !== null && availableEnvs().includes(env) && (await verifyPlaidWebhook(env, raw, request.headers.get("plaid-verification")));

  await prisma.bankWebhookEvent.create({
    data: {
      webhookType: String(body.webhook_type ?? "UNKNOWN"),
      webhookCode: String(body.webhook_code ?? "UNKNOWN"),
      plaidItemId: body.item_id ?? null,
      verified,
    },
  });
  if (!verified) return NextResponse.json({ error: "Invalid signature." }, { status: 401 });

  const conn = body.item_id ? await prisma.bankConnection.findUnique({ where: { plaidItemId: body.item_id } }) : null;
  if (!conn || conn.status === "DISCONNECTED" || conn.environment !== env) return NextResponse.json({ ok: true });

  await prisma.bankConnection.update({ where: { id: conn.id }, data: { lastWebhookAt: new Date() } });
  const type = body.webhook_type;
  const code = body.webhook_code;

  if (type === "TRANSACTIONS" && (code === "SYNC_UPDATES_AVAILABLE" || code === "INITIAL_UPDATE" || code === "HISTORICAL_UPDATE" || code === "DEFAULT_UPDATE")) {
    after(() => syncConnection(conn.id).catch(() => {}));
  } else if (type === "ITEM") {
    if (code === "ERROR" || code === "PENDING_EXPIRATION" || code === "PENDING_DISCONNECT") {
      const errCode = body.error?.error_code ?? code;
      await prisma.bankConnection.update({
        where: { id: conn.id },
        data: {
          status: errCode === "ITEM_LOGIN_REQUIRED" || code !== "ERROR" ? "NEEDS_REAUTH" : "ERROR",
          errorCode: errCode,
          errorMessage: body.error?.error_message ?? "The bank needs you to log in again.",
        },
      });
    } else if (code === "USER_PERMISSION_REVOKED" || code === "USER_ACCOUNT_REVOKED") {
      await prisma.bankConnection.update({
        where: { id: conn.id },
        data: { status: "NEEDS_REAUTH", errorCode: code, errorMessage: "Access was revoked at the bank. Reconnect to resume." },
      });
    } else if (code === "LOGIN_REPAIRED") {
      await prisma.bankConnection.update({ where: { id: conn.id }, data: { status: "ACTIVE", errorCode: null, errorMessage: null } });
      after(() => syncConnection(conn.id).catch(() => {}));
    }
  }
  return NextResponse.json({ ok: true });
}
