import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { financeSettingsSchema, getFinanceSettings, serializeFinanceSettings } from "@/lib/banking/settings";

export async function GET() {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  return NextResponse.json({ settings: serializeFinanceSettings(await getFinanceSettings()) });
}

export async function PUT(request: Request) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const parsed = financeSettingsSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const saved = await prisma.financeSettings.upsert({
    where: { id: "default" },
    update: parsed.data,
    create: { id: "default", ...parsed.data },
  });
  return NextResponse.json({ settings: serializeFinanceSettings(saved) });
}
