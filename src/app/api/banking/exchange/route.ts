import { NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { availableEnvs, normalizeHistoryDays, parseEnv } from "@/lib/banking/config";
import { countLiveConnection } from "@/lib/banking/allowance";
import { encryptSecret } from "@/lib/banking/crypto";
import { plaidFor, PlaidError } from "@/lib/banking/plaid-client";
import { upsertAccounts, syncConnection } from "@/lib/banking/sync";

// Exchanges the one-time public token from Plaid Link for a long-lived access
// token (stored encrypted), saves the accounts and starts the first sync.
export async function POST(request: Request) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;

  const body = (await request.json().catch(() => ({}))) as {
    publicToken?: string;
    historyDays?: number;
    environment?: string;
    institution?: { institution_id?: string; name?: string } | null;
  };
  if (!body.publicToken) return NextResponse.json({ error: "Missing public token." }, { status: 400 });
  const env = parseEnv(body.environment);
  if (!env || !availableEnvs().includes(env)) return NextResponse.json({ error: "Unknown environment." }, { status: 400 });
  const plaid = plaidFor(env);

  try {
    const { access_token, item_id } = await plaid.exchangePublicToken(body.publicToken);
    // A live connection now exists at Plaid, so it counts toward the allowance
    // even if it is removed below as a duplicate.
    if (env === "production") await countLiveConnection();
    const { accounts, item } = await plaid.accountsGet(access_token);
    const institutionId = item.institution_id ?? body.institution?.institution_id ?? null;

    // Safety net against the same bank login connected twice, which would
    // double every transaction. Compare institution + last 4 + type + name.
    if (institutionId) {
      const existing = await prisma.bankAccount.findMany({
        where: { connection: { institutionId, environment: env, status: { not: "DISCONNECTED" } } },
        select: { mask: true, type: true, subtype: true, name: true },
      });
      const dup = accounts.some((a) =>
        existing.some((e) => e.mask === a.mask && e.type === a.type && e.subtype === a.subtype && e.name === a.name)
      );
      if (dup) {
        await plaid.itemRemove(access_token).catch(() => {});
        return NextResponse.json(
          { error: "These accounts are already connected. Use Reconnect or Edit accounts on the existing bank instead." },
          { status: 409 }
        );
      }
    }

    let institutionName = body.institution?.name || "Bank";
    if (institutionId && !body.institution?.name) {
      institutionName = await plaid.institutionName(institutionId).catch(() => institutionName);
    }

    const conn = await prisma.bankConnection.create({
      data: {
        plaidItemId: item_id,
        accessTokenEnc: encryptSecret(access_token),
        institutionId,
        institutionName,
        environment: env,
        historyDays: normalizeHistoryDays(body.historyDays),
        consentExpiresAt: item.consent_expiration_time ? new Date(item.consent_expiration_time) : null,
      },
    });
    await upsertAccounts(conn.id, accounts);

    // First pull runs after the response. Plaid also sends a webhook when the
    // full history is ready, which triggers another sync.
    after(() => syncConnection(conn.id).catch(() => {}));
    return NextResponse.json({ connectionId: conn.id });
  } catch (err) {
    const message = err instanceof PlaidError ? err.displayMessage || err.message : "Could not connect the account.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
