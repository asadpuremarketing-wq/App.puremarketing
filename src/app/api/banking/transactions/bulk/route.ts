import { NextResponse } from "next/server";
import { z } from "zod";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { approveTransaction, excludeTransaction, ReviewError, txnEditSchema } from "@/lib/banking/review";

const schema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
  action: z.enum(["approve", "exclude"]),
  edit: txnEditSchema.optional(),
});

// Approve or exclude many at once. Returns which ones failed and why.
export async function POST(request: Request) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });

  const failed: { id: string; error: string }[] = [];
  let done = 0;
  for (const id of parsed.data.ids) {
    try {
      if (parsed.data.action === "approve") await approveTransaction(id, parsed.data.edit ?? {});
      else await excludeTransaction(id);
      done++;
    } catch (err) {
      failed.push({ id, error: err instanceof ReviewError ? err.message : "Failed." });
    }
  }
  return NextResponse.json({ done, failed });
}
