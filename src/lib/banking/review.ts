import { z } from "zod";
import type { ExpenseCategory, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { EXPENSE_CATEGORIES } from "@/lib/expenses";
import { matchTransaction } from "./matching";
import { unpairTransfer } from "./transfers";

/** Review-inbox actions: approve, exclude, reopen, edit. */

export const txnEditSchema = z.object({
  kind: z.enum(["INCOME", "EXPENSE", "TRANSFER", "OTHER"]).optional(),
  usage: z.enum(["BUSINESS", "PERSONAL", "UNASSIGNED"]).optional(),
  businessId: z.string().min(1).nullable().optional(),
  expenseCategory: z
    .string()
    .nullable()
    .optional()
    .refine((v) => v == null || EXPENSE_CATEGORIES.includes(v as ExpenseCategory), "Unknown category."),
  hstAmount: z.coerce.number().min(0).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});
export type TxnEdit = z.infer<typeof txnEditSchema>;

export class ReviewError extends Error {}

function editData(edit: TxnEdit): Prisma.BankTransactionUncheckedUpdateInput {
  const data: Prisma.BankTransactionUncheckedUpdateInput = {};
  if (edit.kind !== undefined) data.kind = edit.kind;
  if (edit.usage !== undefined) data.usage = edit.usage;
  if (edit.businessId !== undefined) data.businessId = edit.businessId;
  if (edit.expenseCategory !== undefined) data.expenseCategory = edit.expenseCategory as ExpenseCategory | null;
  if (edit.hstAmount !== undefined) data.hstAmount = edit.hstAmount;
  if (edit.notes !== undefined) data.notes = edit.notes || null;
  return data;
}

export async function editTransaction(id: string, edit: TxnEdit) {
  return prisma.bankTransaction.update({ where: { id }, data: editData(edit) });
}

/** Removes anything an earlier approval created, then unlinks. */
async function undoLinks(id: string) {
  const txn = await prisma.bankTransaction.findUnique({
    where: { id },
    include: { matchedExpense: { select: { id: true, bankImported: true } } },
  });
  if (!txn) return;
  if (txn.transferPairId) await unpairTransfer(id);
  if (txn.matchedExpense?.bankImported) {
    // Created by the inbox, so it goes away with the decision.
    await prisma.bankTransaction.update({ where: { id }, data: { matchedExpenseId: null } });
    await prisma.expense.delete({ where: { id: txn.matchedExpense.id } });
  }
  await prisma.bankTransaction.update({ where: { id }, data: { matchedExpenseId: null, matchedPaymentId: null } });
}

export async function reopenTransaction(id: string) {
  await undoLinks(id);
  await prisma.bankTransaction.update({
    where: { id },
    data: { reviewStatus: "NEEDS_REVIEW", reviewedAt: null, autoReason: null },
  });
}

export async function excludeTransaction(id: string) {
  await undoLinks(id);
  await prisma.bankTransaction.update({ where: { id }, data: { reviewStatus: "EXCLUDED", reviewedAt: new Date() } });
}

export async function approveTransaction(id: string, edit: TxnEdit = {}) {
  if (Object.keys(edit).length > 0) await editTransaction(id, edit);
  const txn = await prisma.bankTransaction.findUnique({ where: { id }, include: { account: { include: { connection: { select: { environment: true } } } } } });
  if (!txn) throw new ReviewError("Transaction not found.");
  if (txn.pending) throw new ReviewError("Pending transactions can be approved once they post.");

  const now = new Date();
  const done = (extra: Prisma.BankTransactionUncheckedUpdateInput = {}) =>
    prisma.bankTransaction.update({ where: { id }, data: { reviewStatus: "APPROVED", reviewedAt: now, ...extra } });

  if (txn.usage === "UNASSIGNED") throw new ReviewError("Choose Business or Personal first.");
  if (txn.usage === "PERSONAL" || txn.kind === "TRANSFER" || txn.kind === "OTHER") {
    return done({ hstAmount: 0 });
  }
  if (!txn.businessId) throw new ReviewError("Choose which brand this belongs to.");
  if (txn.matchedPaymentId || txn.matchedExpenseId) return done();

  // Prefer linking to something already recorded by hand.
  const linked = await matchTransaction(id);
  if (linked) return done();

  const amount = Number(txn.amount);
  const hst = Number(txn.hstAmount);
  // Test (sandbox) data never creates real records or touches real reports.
  const isTest = txn.account.connection.environment === "sandbox";

  if (txn.kind === "INCOME") {
    if (amount <= 0) throw new ReviewError("Income must be money coming in. Change the type to Expense.");
    return done();
  }

  // EXPENSE: create the expense record so it is counted exactly once.
  if (amount >= 0) throw new ReviewError("An expense must be money going out. Change the type to Income.");
  if (!txn.expenseCategory) throw new ReviewError("Choose an expense category.");
  const total = Math.abs(amount);
  if (hst > total) throw new ReviewError("HST can't be more than the amount.");
  if (isTest) return done({ autoReason: "Test data: no expense record created" });
  const isCard = txn.account.type === "credit";
  const expense = await prisma.expense.create({
    data: {
      businessId: txn.businessId,
      date: txn.date,
      vendor: txn.merchantName || txn.name,
      category: txn.expenseCategory,
      description: txn.name,
      amountBeforeTax: Math.round((total - hst) * 100) / 100,
      taxPaid: hst,
      total,
      paymentMethod: isCard ? "CREDIT_CARD" : "DEBIT",
      notes: `From bank: ${txn.account.nickname || txn.account.name}${txn.account.mask ? ` ••${txn.account.mask}` : ""}`,
      bankImported: true,
    },
  });
  return done({ matchedExpenseId: expense.id });
}
