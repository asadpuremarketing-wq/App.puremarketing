import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decryptSecret } from "./crypto";
import { plaidForConnection, PlaidError, type PlaidAccount, type PlaidTransaction } from "./plaid-client";
import { categorize, merchantKey, type Learned } from "./categorize";
import { detectTransfers } from "./transfers";
import { runMatching } from "./matching";

/**
 * Pulls new/changed/removed transactions for one connection with
 * /transactions/sync (cursor based, so each change arrives once), refreshes
 * balances, then runs transfer detection and matching.
 *
 * Duplicate protection:
 *  - plaidTransactionId is unique; re-delivered transactions are upserts.
 *  - a posted transaction that replaces a pending one inherits the pending
 *    one's review decisions, and the pending row is deleted.
 *  - "removed" transactions are deleted.
 */

const REAUTH_CODES = new Set(["ITEM_LOGIN_REQUIRED", "PENDING_EXPIRATION", "ACCESS_NOT_GRANTED", "INVALID_CREDENTIALS"]);

function toDate(d: string | null | undefined) {
  return d ? new Date(`${d}T12:00:00.000Z`) : null;
}

function rawFields(t: PlaidTransaction) {
  return {
    pendingTransactionId: t.pending_transaction_id,
    date: toDate(t.date)!,
    authorizedDate: toDate(t.authorized_date),
    name: t.name,
    merchantName: t.merchant_name,
    merchantKey: merchantKey(t.name, t.merchant_name),
    amount: -t.amount, // Plaid: positive = out. App: positive = in.
    currency: t.iso_currency_code ?? t.unofficial_currency_code ?? "CAD",
    pending: t.pending,
    plaidCategory: t.personal_finance_category?.primary ?? null,
    plaidCategoryDetail: t.personal_finance_category?.detailed ?? null,
    paymentChannel: t.payment_channel,
  };
}

export async function upsertAccounts(connectionId: string, accounts: PlaidAccount[]) {
  for (const a of accounts) {
    const balances = {
      currentBalance: a.balances.current,
      availableBalance: a.balances.available,
      creditLimit: a.balances.limit,
      currency: a.balances.iso_currency_code ?? "CAD",
      balanceUpdatedAt: new Date(),
    };
    await prisma.bankAccount.upsert({
      where: { plaidAccountId: a.account_id },
      update: { name: a.name, officialName: a.official_name, mask: a.mask, type: a.type, subtype: a.subtype, closedAt: null, ...balances },
      create: {
        connectionId,
        plaidAccountId: a.account_id,
        name: a.name,
        officialName: a.official_name,
        mask: a.mask,
        type: a.type,
        subtype: a.subtype,
        ...balances,
      },
    });
  }
}

export async function learnedFor(key: string): Promise<Learned | null> {
  if (!key) return null;
  const prev = await prisma.bankTransaction.findFirst({
    where: { merchantKey: key, reviewedAt: { not: null }, reviewStatus: "APPROVED", kind: { in: ["INCOME", "EXPENSE"] } },
    orderBy: { reviewedAt: "desc" },
    select: { kind: true, usage: true, businessId: true, expenseCategory: true },
  });
  return prev;
}

async function insertAdded(t: PlaidTransaction, accountsByPlaidId: Map<string, { id: string; usage: "BUSINESS" | "PERSONAL" | "MIXED"; businessId: string | null }>) {
  const account = accountsByPlaidId.get(t.account_id);
  if (!account) return;
  const raw = rawFields(t);

  const existing = await prisma.bankTransaction.findUnique({ where: { plaidTransactionId: t.transaction_id }, select: { id: true } });
  if (existing) {
    await prisma.bankTransaction.update({ where: { id: existing.id }, data: raw });
    return;
  }

  // Pending -> posted: carry the owner's decisions across and drop the pending row.
  if (t.pending_transaction_id) {
    const pendingRow = await prisma.bankTransaction.findUnique({ where: { plaidTransactionId: t.pending_transaction_id } });
    if (pendingRow) {
      const carried: Prisma.BankTransactionUncheckedCreateInput = {
        accountId: account.id,
        plaidTransactionId: t.transaction_id,
        ...raw,
        kind: pendingRow.kind,
        usage: pendingRow.usage,
        businessId: pendingRow.businessId,
        expenseCategory: pendingRow.expenseCategory,
        hstAmount: pendingRow.hstAmount,
        reviewStatus: pendingRow.reviewStatus,
        reviewedAt: pendingRow.reviewedAt,
        autoReason: pendingRow.autoReason,
        notes: pendingRow.notes,
      };
      await prisma.$transaction([
        prisma.bankTransaction.delete({ where: { id: pendingRow.id } }),
        prisma.bankTransaction.create({ data: carried }),
      ]);
      return;
    }
  }

  const suggestion = categorize(
    {
      amount: raw.amount,
      name: raw.name,
      merchantName: raw.merchantName,
      plaidCategory: raw.plaidCategory,
      plaidCategoryDetail: raw.plaidCategoryDetail,
      currency: raw.currency,
      accountUsage: account.usage,
      accountBusinessId: account.businessId,
    },
    account.usage === "PERSONAL" ? null : await learnedFor(raw.merchantKey)
  );

  await prisma.bankTransaction.create({
    data: { accountId: account.id, plaidTransactionId: t.transaction_id, ...raw, ...suggestion },
  });
}

export type SyncResult = { added: number; modified: number; removed: number; transfers: number; matched: number };

export async function syncConnection(connectionId: string): Promise<SyncResult> {
  const conn = await prisma.bankConnection.findUnique({ where: { id: connectionId } });
  if (!conn || conn.status === "DISCONNECTED") throw new Error("Connection not found or disconnected.");
  const plaid = plaidForConnection(conn);
  const accessToken = decryptSecret(conn.accessTokenEnc);

  try {
    // Refresh accounts + balances first so new accounts exist before their transactions.
    const { accounts, item } = await plaid.accountsGet(accessToken);
    await upsertAccounts(conn.id, accounts);

    const added: PlaidTransaction[] = [];
    const modified: PlaidTransaction[] = [];
    const removed: { transaction_id: string }[] = [];
    let cursor = conn.syncCursor;

    // If the data changes mid-pagination Plaid asks us to restart from the
    // original cursor; retry a few times.
    for (let attempt = 0; attempt < 3; attempt++) {
      added.length = 0;
      modified.length = 0;
      removed.length = 0;
      cursor = conn.syncCursor;
      try {
        let hasMore = true;
        while (hasMore) {
          const page = await plaid.transactionsSync(accessToken, cursor);
          added.push(...page.added);
          modified.push(...page.modified);
          removed.push(...page.removed);
          cursor = page.next_cursor;
          hasMore = page.has_more;
        }
        break;
      } catch (err) {
        if (err instanceof PlaidError && err.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" && attempt < 2) continue;
        throw err;
      }
    }

    const accountRows = await prisma.bankAccount.findMany({
      where: { connectionId: conn.id },
      select: { id: true, plaidAccountId: true, usage: true, businessId: true },
    });
    const byPlaidId = new Map(accountRows.map((a) => [a.plaidAccountId, a]));

    // Posted rows first (sorted so pending rows exist before their posted replacement).
    added.sort((a, b) => Number(b.pending) - Number(a.pending));
    for (const t of added) await insertAdded(t, byPlaidId);
    for (const t of modified) {
      await prisma.bankTransaction.updateMany({ where: { plaidTransactionId: t.transaction_id }, data: rawFields(t) });
    }
    if (removed.length > 0) {
      await prisma.bankTransaction.deleteMany({ where: { plaidTransactionId: { in: removed.map((r) => r.transaction_id) } } });
    }

    await prisma.bankConnection.update({
      where: { id: conn.id },
      data: {
        syncCursor: cursor,
        lastSyncedAt: new Date(),
        status: "ACTIVE",
        errorCode: null,
        errorMessage: null,
        consentExpiresAt: item.consent_expiration_time ? new Date(item.consent_expiration_time) : null,
      },
    });

    const transfers = await detectTransfers();
    const matched = await runMatching();
    return { added: added.length, modified: modified.length, removed: removed.length, transfers, matched };
  } catch (err) {
    if (err instanceof PlaidError) {
      await prisma.bankConnection.update({
        where: { id: conn.id },
        data: {
          status: REAUTH_CODES.has(err.code) ? "NEEDS_REAUTH" : "ERROR",
          errorCode: err.code,
          errorMessage: err.displayMessage || err.message,
        },
      });
    }
    throw err;
  }
}

/** Syncs every active connection (used by the daily safety-net cron). */
export async function syncAllConnections() {
  const conns = await prisma.bankConnection.findMany({ where: { status: { in: ["ACTIVE", "ERROR"] }, environment: { not: "manual" } }, select: { id: true } });
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const c of conns) {
    try {
      await syncConnection(c.id);
      results.push({ id: c.id, ok: true });
    } catch (err) {
      results.push({ id: c.id, ok: false, error: err instanceof Error ? err.message : "Sync failed" });
    }
  }
  return results;
}
