import { NextResponse } from "next/server";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { disconnectGoogle } from "@/lib/meetings/google";

export async function POST() {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  await disconnectGoogle();
  return NextResponse.json({ ok: true });
}
