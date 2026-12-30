import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { serializeTransaction } from "@/lib/banking/serialize";
import {
  approveTransaction,
  editTransaction,
  excludeTransaction,
  reopenTransaction,
  ReviewError,
  txnEditSchema,
} from "@/lib/banking/review";

type Params = Promise<{ id: string }>;

async function load(id: string) {
  const t = await prisma.bankTransaction.findUnique({
    where: { id },
    include: { account: { select: { name: true, nickname: true, mask: true, type: true } } },
  });
  return t ? serializeTransaction(t) : null;
}

// Edit fields without changing review status.
export async function PATCH(request: Request, { params }: { params: Params }) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const { id } = await params;
  const parsed = txnEditSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  await editTransaction(id, parsed.data);
  return NextResponse.json({ transaction: await load(id) });
}

// Actions: { action: "approve" | "exclude" | "reopen", ...edits }
export async function POST(request: Request, { params }: { params: Params }) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { action, ...rest } = body;
  const parsed = txnEditSchema.safeParse(rest);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });

  try {
    if (action === "approve") await approveTransaction(id, parsed.data);
    else if (action === "exclude") await excludeTransaction(id);
    else if (action === "reopen") await reopenTransaction(id);
    else return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    if (err instanceof ReviewError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }
  return NextResponse.json({ transaction: await load(id) });
}
