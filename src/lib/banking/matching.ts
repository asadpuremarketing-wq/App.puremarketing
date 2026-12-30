import { prisma } from "@/lib/prisma";

/**
 * Links bank lines to entries you already recorded by hand, so the same
 * money is never counted twice:
 *   money in  -> a recorded Payment (on an invoice)
 *   money out -> a recorded Expense
 * A link is made only when there is exactly one best candidate.
 */

export type MatchCandidate = { id: string; amount: number; date: Date; label?: string | null };

const MAX_DAYS_APART = 7;

function similarity(a: string, b: string): number {
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  const wa = words(a);
  const wb = words(b);
  if (wa.size === 0 || wb.size === 0) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / Math.min(wa.size, wb.size);
}

/**
 * Pure: picks the single best candidate with the same amount (to the cent)
 * within a week. Ties on date are broken by name similarity; a remaining tie
 * returns null so the owner decides.
 */
export function pickMatch(
  txn: { amount: number; date: Date; name: string },
  candidates: MatchCandidate[]
): string | null {
  const target = Math.abs(txn.amount);
  const scored = candidates
    .filter((c) => Math.abs(Math.abs(c.amount) - target) < 0.005)
    .map((c) => ({
      id: c.id,
      gap: Math.round(Math.abs(c.date.getTime() - txn.date.getTime()) / 86_400_000),
      sim: c.label ? similarity(txn.name, c.label) : 0,
    }))
    .filter((c) => c.gap <= MAX_DAYS_APART)
    .sort((a, b) => a.gap - b.gap || b.sim - a.sim);

  if (scored.length === 0) return null;
  if (scored.length > 1 && scored[0].gap === scored[1].gap && scored[0].sim === scored[1].sim) return null;
  return scored[0].id;
}

function windowAround(date: Date) {
  return {
    gte: new Date(date.getTime() - MAX_DAYS_APART * 86_400_000),
    lte: new Date(date.getTime() + MAX_DAYS_APART * 86_400_000),
  };
}

/** Try to match one bank transaction. Returns what it linked, if anything. */
export async function matchTransaction(id: string): Promise<"payment" | "expense" | null> {
  const txn = await prisma.bankTransaction.findUnique({ where: { id }, include: { account: { select: { connection: { select: { environment: true } } } } } });
  // Test (sandbox) transactions are never linked to real payments or expenses.
  if (!txn || txn.account.connection.environment === "sandbox" || txn.pending || txn.matchedPaymentId || txn.matchedExpenseId || txn.transferPairId) return null;
  if (txn.usage === "PERSONAL" || txn.kind === "TRANSFER") return null;

  const amount = Number(txn.amount);
  const bizFilter = txn.businessId ? { businessId: txn.businessId } : {};

  if (amount > 0) {
    const payments = await prisma.payment.findMany({
      where: {
        paymentDate: windowAround(txn.date),
        bankTransaction: null,
        customer: bizFilter,
      },
      include: { customer: { select: { firstName: true, lastName: true, businessId: true } }, invoice: { select: { invoiceNumber: true } } },
    });
    const pick = pickMatch(
      { amount, date: txn.date, name: `${txn.merchantName ?? ""} ${txn.name}` },
      payments.map((p) => ({
        id: p.id,
        amount: Number(p.amount),
        date: p.paymentDate,
        label: `${p.customer.firstName} ${p.customer.lastName}`,
      }))
    );
    if (!pick) return null;
    const payment = payments.find((p) => p.id === pick)!;
    await prisma.bankTransaction.update({
      where: { id },
      data: {
        matchedPaymentId: pick,
        kind: "INCOME",
        usage: "BUSINESS",
        businessId: payment.customer.businessId,
        hstAmount: 0, // HST is already counted on the invoice
        reviewStatus: "APPROVED",
        autoReason: `Matched to payment on invoice ${payment.invoice.invoiceNumber}`,
      },
    });
    return "payment";
  }

  const expenses = await prisma.expense.findMany({
    where: { date: windowAround(txn.date), archivedAt: null, bankTransaction: null, ...bizFilter },
  });
  const pick = pickMatch(
    { amount, date: txn.date, name: `${txn.merchantName ?? ""} ${txn.name}` },
    expenses.map((e) => ({ id: e.id, amount: Number(e.total), date: e.date, label: e.vendor ?? e.description }))
  );
  if (!pick) return null;
  const expense = expenses.find((e) => e.id === pick)!;
  await prisma.bankTransaction.update({
    where: { id },
    data: {
      matchedExpenseId: pick,
      kind: "EXPENSE",
      usage: "BUSINESS",
      businessId: expense.businessId,
      expenseCategory: expense.category,
      hstAmount: expense.taxPaid,
      reviewStatus: "APPROVED",
      autoReason: `Matched to recorded expense${expense.vendor ? ` (${expense.vendor})` : ""}`,
    },
  });
  return "expense";
}

/** Runs matching over every unreviewed, unmatched posted transaction. */
export async function runMatching(): Promise<number> {
  const rows = await prisma.bankTransaction.findMany({
    where: {
      pending: false,
      reviewStatus: "NEEDS_REVIEW",
      reviewedAt: null,
      matchedPaymentId: null,
      matchedExpenseId: null,
      transferPairId: null,
      kind: { in: ["INCOME", "EXPENSE"] },
      usage: { not: "PERSONAL" },
      account: { connection: { environment: { not: "sandbox" } } },
    },
    select: { id: true },
    orderBy: { date: "desc" },
    take: 1000,
  });
  let linked = 0;
  for (const r of rows) if (await matchTransaction(r.id)) linked++;
  return linked;
}
