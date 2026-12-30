import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { serializeAccount } from "@/lib/banking/serialize";

type Params = Promise<{ id: string }>;

const schema = z.object({
  nickname: z.string().trim().max(60).nullable().optional(),
  usage: z.enum(["BUSINESS", "PERSONAL", "MIXED"]).optional(),
  businessId: z.string().min(1).nullable().optional(),
});

// Rename an account, or set whether it is business/personal/mixed and its default brand.
export async function PATCH(request: Request, { params }: { params: Params }) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });

  const before = await prisma.bankAccount.findUnique({ where: { id } });
  if (!before) return NextResponse.json({ error: "Account not found." }, { status: 404 });

  const { nickname, usage, businessId } = parsed.data;
  const account = await prisma.bankAccount.update({
    where: { id },
    data: {
      ...(nickname !== undefined ? { nickname: nickname || null } : {}),
      ...(usage !== undefined ? { usage } : {}),
      ...(businessId !== undefined ? { businessId } : {}),
    },
  });

  // Re-apply the account's classification to transactions you haven't reviewed yet.
  if (usage !== undefined || businessId !== undefined) {
    const untouched = { accountId: id, reviewedAt: null, matchedPaymentId: null, matchedExpenseId: null, transferPairId: null };
    if (account.usage === "PERSONAL") {
      await prisma.bankTransaction.updateMany({
        where: untouched,
        data: { usage: "PERSONAL", businessId: null, hstAmount: 0, reviewStatus: "EXCLUDED", autoReason: "Personal account" },
      });
    } else {
      await prisma.bankTransaction.updateMany({
        where: untouched,
        data: {
          usage: account.usage === "BUSINESS" ? "BUSINESS" : "UNASSIGNED",
          businessId: account.businessId,
          reviewStatus: "NEEDS_REVIEW",
          autoReason: null,
        },
      });
    }
  }
  return NextResponse.json({ account: serializeAccount(account) });
}
