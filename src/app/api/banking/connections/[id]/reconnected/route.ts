import { NextResponse, after } from "next/server";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { syncConnection } from "@/lib/banking/sync";

type Params = Promise<{ id: string }>;

// Called after Plaid Link update mode succeeds.
export async function POST(_request: Request, { params }: { params: Params }) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const { id } = await params;
  await prisma.bankConnection.update({ where: { id }, data: { status: "ACTIVE", errorCode: null, errorMessage: null } });
  after(() => syncConnection(id).catch(() => {}));
  return NextResponse.json({ ok: true });
}
