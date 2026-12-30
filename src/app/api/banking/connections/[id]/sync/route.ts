import { NextResponse } from "next/server";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { syncConnection } from "@/lib/banking/sync";
import { PlaidError } from "@/lib/banking/plaid-client";

type Params = Promise<{ id: string }>;
export const maxDuration = 60;

export async function POST(_request: Request, { params }: { params: Params }) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const { id } = await params;
  try {
    const result = await syncConnection(id);
    return NextResponse.json({ result });
  } catch (err) {
    const message = err instanceof PlaidError ? err.displayMessage || err.message : err instanceof Error ? err.message : "Sync failed.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
