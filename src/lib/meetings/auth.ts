import { NextResponse } from "next/server";
import { auth } from "@/auth";

/** Any signed-in team member can manage meetings. Returns the user id, or a 401 response. */
export async function requireUser(): Promise<{ userId: string } | { denied: NextResponse }> {
  const session = await auth();
  if (!session?.user?.id) return { denied: NextResponse.json({ error: "Unauthorized." }, { status: 401 }) };
  return { userId: session.user.id };
}
