import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { decryptSecret } from "@/lib/banking/crypto";
import { plaidForConnection } from "@/lib/banking/plaid-client";

type Params = Promise<{ id: string }>;

// Disconnect: revokes access at Plaid. Keeps the history unless
// ?deleteHistory=1, which also deletes its accounts and transactions.
// Expenses created from real transactions are kept; for Test (sandbox) and
// CSV connections deleted with history, those expenses go too.
export async function DELETE(request: Request, { params }: { params: Params }) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const { id } = await params;
  const conn = await prisma.bankConnection.findUnique({ where: { id } });
  if (!conn) return NextResponse.json({ error: "Connection not found." }, { status: 404 });

  if (conn.environment !== "manual" && conn.status !== "DISCONNECTED" && conn.accessTokenEnc) {
    try {
      await plaidForConnection(conn).itemRemove(decryptSecret(conn.accessTokenEnc));
    } catch {
      // Already removed at Plaid, or Plaid unreachable: still disconnect locally.
    }
  }

  const deleteHistory = conn.environment === "manual" || new URL(request.url).searchParams.get("deleteHistory") === "1";
  if (deleteHistory) {
    const removeExpenses = conn.environment !== "production";
    const expenseIds = removeExpenses
      ? (
          await prisma.bankTransaction.findMany({
            where: { account: { connectionId: id }, matchedExpense: { bankImported: true } },
            select: { matchedExpenseId: true },
          })
        ).map((t) => t.matchedExpenseId!)
      : [];
    await prisma.$transaction([
      prisma.bankConnection.delete({ where: { id } }),
      prisma.expense.deleteMany({ where: { id: { in: expenseIds } } }),
    ]);
  } else {
    await prisma.bankConnection.update({
      where: { id },
      data: { status: "DISCONNECTED", disconnectedAt: new Date(), accessTokenEnc: "", syncCursor: null },
    });
  }
  return NextResponse.json({ ok: true });
}
