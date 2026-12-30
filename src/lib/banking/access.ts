import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

/**
 * Banking and finance data is visible to the OWNER only. The role is
 * re-read from the database (not just the session token), so demoting a
 * user takes effect immediately.
 */
export async function isOwner(): Promise<boolean> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return false;
  const user = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  return user?.role === "OWNER";
}

/** For API routes: returns a 401/403 response, or null when the caller is the owner. */
export async function ownerOnlyResponse(): Promise<NextResponse | null> {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (!(await isOwner())) return NextResponse.json({ error: "Only the owner can access banking." }, { status: 403 });
  return null;
}
