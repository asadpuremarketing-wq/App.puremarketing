import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { serializeTransaction } from "@/lib/banking/serialize";

const PAGE_SIZE = 100;

// ?view=inbox|approved|excluded|pending|all &accountId= &businessId= &q= &from= &to= &page=
export async function GET(request: Request) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const sp = new URL(request.url).searchParams;
  const view = sp.get("view") ?? "inbox";
  const page = Math.max(1, Number(sp.get("page") ?? 1) || 1);

  const and: Prisma.BankTransactionWhereInput[] = [];
  if (view === "inbox") and.push({ reviewStatus: "NEEDS_REVIEW", pending: false });
  else if (view === "approved") and.push({ reviewStatus: "APPROVED" });
  else if (view === "excluded") and.push({ reviewStatus: "EXCLUDED" });
  else if (view === "pending") and.push({ pending: true });

  const accountId = sp.get("accountId");
  if (accountId) and.push({ accountId });
  const businessId = sp.get("businessId");
  if (businessId) and.push({ businessId });
  const q = sp.get("q")?.trim();
  if (q) and.push({ OR: [{ name: { contains: q, mode: "insensitive" } }, { merchantName: { contains: q, mode: "insensitive" } }, { notes: { contains: q, mode: "insensitive" } }] });
  const from = sp.get("from");
  const to = sp.get("to");
  if (from || to) {
    and.push({
      date: {
        ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
        ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
      },
    });
  }

  const where: Prisma.BankTransactionWhereInput = and.length ? { AND: and } : {};
  const [rows, total] = await Promise.all([
    prisma.bankTransaction.findMany({
      where,
      include: { account: { select: { name: true, nickname: true, mask: true, type: true } } },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
    }),
    prisma.bankTransaction.count({ where }),
  ]);
  return NextResponse.json({ transactions: rows.map(serializeTransaction), total, page, pageSize: PAGE_SIZE });
}
