import { prisma } from "@/lib/prisma";
import { isTransferLike } from "./categorize";

/**
 * Internal transfers (chequing to savings, paying the credit card, moving
 * money between brands' accounts) show up twice: money out of one account
 * and money in to another. Counting either side as income or expense would
 * double-count, so both legs are paired and marked as TRANSFER.
 */

export type TransferCandidate = {
  id: string;
  accountId: string;
  amount: number; // positive = in
  date: Date;
  transferLike: boolean;
};

const MAX_DAYS_APART = 4;

function daysApart(a: Date, b: Date) {
  return Math.abs(a.getTime() - b.getTime()) / 86_400_000;
}

/**
 * Pure pairing: equal and opposite amounts, different accounts, within a few
 * days, and at least one side categorized by the bank as a transfer or card
 * payment (so a $500 client deposit is never paired with an unrelated $500
 * purchase). Each transaction is used once; closest dates win.
 */
export function pairTransfers(candidates: TransferCandidate[]): [string, string][] {
  const outs = candidates.filter((c) => c.amount < 0);
  const ins = candidates.filter((c) => c.amount > 0);
  const options: { out: TransferCandidate; inn: TransferCandidate; gap: number }[] = [];

  for (const out of outs) {
    for (const inn of ins) {
      if (out.accountId === inn.accountId) continue;
      if (Math.abs(out.amount + inn.amount) > 0.005) continue;
      if (!out.transferLike && !inn.transferLike) continue;
      const gap = daysApart(out.date, inn.date);
      if (gap > MAX_DAYS_APART) continue;
      options.push({ out, inn, gap });
    }
  }

  options.sort((a, b) => a.gap - b.gap);
  const used = new Set<string>();
  const pairs: [string, string][] = [];
  for (const o of options) {
    if (used.has(o.out.id) || used.has(o.inn.id)) continue;
    used.add(o.out.id);
    used.add(o.inn.id);
    pairs.push([o.out.id, o.inn.id]);
  }
  return pairs;
}

/** Finds and links transfer pairs among unreviewed, unpaired, posted transactions. */
export async function detectTransfers(sinceDays = 120): Promise<number> {
  const since = new Date(Date.now() - sinceDays * 86_400_000);
  const rows = await prisma.bankTransaction.findMany({
    where: {
      date: { gte: since },
      pending: false,
      transferPairId: null,
      transferPairOf: null,
      reviewedAt: null,
      matchedPaymentId: null,
      matchedExpenseId: null,
      account: { closedAt: null, connection: { status: { not: "DISCONNECTED" } } },
    },
    select: {
      id: true,
      accountId: true,
      amount: true,
      date: true,
      name: true,
      plaidCategory: true,
      plaidCategoryDetail: true,
      account: { select: { connection: { select: { environment: true } } } },
    },
  });

  // Test (sandbox) data is only ever paired with other test data.
  const groups = new Map<boolean, typeof rows>();
  for (const r of rows) {
    const test = r.account.connection.environment === "sandbox";
    groups.set(test, [...(groups.get(test) ?? []), r]);
  }
  const pairs = [...groups.values()].flatMap((group) =>
    pairTransfers(
      group.map((r) => ({
        id: r.id,
        accountId: r.accountId,
        amount: Number(r.amount),
        date: r.date,
        transferLike: isTransferLike(r.plaidCategory, r.plaidCategoryDetail, r.name),
      }))
    )
  );

  for (const [outId, inId] of pairs) {
    const data = {
      kind: "TRANSFER" as const,
      reviewStatus: "APPROVED" as const,
      autoReason: "Transfer between your own accounts",
      hstAmount: 0,
      expenseCategory: null,
    };
    await prisma.$transaction([
      prisma.bankTransaction.update({ where: { id: outId }, data: { ...data, transferPairId: inId } }),
      prisma.bankTransaction.update({ where: { id: inId }, data: { ...data, transferPairId: outId } }),
    ]);
  }
  return pairs.length;
}

/** Breaks a transfer pair (both legs go back to the review inbox). */
export async function unpairTransfer(id: string) {
  const txn = await prisma.bankTransaction.findUnique({ where: { id }, select: { transferPairId: true } });
  const otherId = txn?.transferPairId;
  const reset = { transferPairId: null, reviewStatus: "NEEDS_REVIEW" as const, reviewedAt: null, autoReason: null };
  await prisma.$transaction([
    prisma.bankTransaction.update({ where: { id }, data: reset }),
    ...(otherId ? [prisma.bankTransaction.update({ where: { id: otherId }, data: reset })] : []),
  ]);
}
