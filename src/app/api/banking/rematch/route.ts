import { NextResponse } from "next/server";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { detectTransfers } from "@/lib/banking/transfers";
import { runMatching } from "@/lib/banking/matching";

// Re-run transfer detection and payment/expense matching (e.g. after
// recording payments or expenses by hand).
export async function POST() {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const transfers = await detectTransfers(730);
  const matched = await runMatching();
  return NextResponse.json({ transfers, matched });
}
