import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { liveAllowance } from "@/lib/banking/allowance";
import { serializeConnection } from "@/lib/banking/serialize";

export async function GET() {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const [connections, needsReview, allowance] = await Promise.all([
    prisma.bankConnection.findMany({ include: { accounts: { orderBy: { name: "asc" } } }, orderBy: { createdAt: "asc" } }),
    prisma.bankTransaction.count({ where: { reviewStatus: "NEEDS_REVIEW", pending: false } }),
    liveAllowance(),
  ]);
  return NextResponse.json({ connections: connections.map(serializeConnection), needsReview, allowance });
}
