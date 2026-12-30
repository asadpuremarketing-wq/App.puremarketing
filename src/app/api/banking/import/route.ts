import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ownerOnlyResponse } from "@/lib/banking/access";
import { createManualAccount, importCsvRows } from "@/lib/banking/csv-import";

export const maxDuration = 120;

const rowSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().trim().min(1).max(300),
  amount: z.number().finite().refine((n) => n !== 0 && Math.abs(n) < 10_000_000, "Invalid amount."),
});

const schema = z
  .object({
    accountId: z.string().min(1).optional(),
    newAccount: z
      .object({
        institutionName: z.string().trim().min(1).max(60),
        name: z.string().trim().min(1).max(60),
        mask: z
          .string()
          .trim()
          .regex(/^\d{2,4}$/, "Last digits must be 2 to 4 numbers.")
          .nullable()
          .optional(),
        type: z.enum(["depository", "credit"]),
        usage: z.enum(["BUSINESS", "PERSONAL", "MIXED"]),
        businessId: z.string().min(1).nullable().optional(),
      })
      .optional(),
    rows: z.array(rowSchema).min(1, "No transactions found in the file.").max(10_000, "Import at most 10,000 rows at a time."),
  })
  .refine((v) => Boolean(v.accountId) !== Boolean(v.newAccount), "Choose an account or create a new one.");

// Imports bank statement rows (already parsed in the browser) into a CSV account.
export async function POST(request: Request) {
  const denied = await ownerOnlyResponse();
  if (denied) return denied;
  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input." }, { status: 400 });
  const { accountId, newAccount, rows } = parsed.data;

  let targetId = accountId;
  if (newAccount) {
    // An account already linked through Plaid imports automatically; a CSV copy would double count it.
    if (newAccount.mask) {
      const linked = await prisma.bankAccount.findFirst({
        where: {
          mask: newAccount.mask,
          type: newAccount.type,
          closedAt: null,
          connection: { environment: "production", status: { not: "DISCONNECTED" } },
        },
        select: { id: true },
      });
      if (linked) {
        return NextResponse.json(
          { error: `An account ending in ${newAccount.mask} is already connected through Plaid, so its transactions import automatically.` },
          { status: 409 }
        );
      }
    }
    if (newAccount.businessId && !(await prisma.business.findUnique({ where: { id: newAccount.businessId }, select: { id: true } }))) {
      return NextResponse.json({ error: "Unknown brand." }, { status: 400 });
    }
    const account = await createManualAccount({
      ...newAccount,
      mask: newAccount.mask || null,
      businessId: newAccount.usage === "PERSONAL" ? null : newAccount.businessId || null,
    });
    targetId = account.id;
  }

  try {
    const result = await importCsvRows(targetId!, rows);
    return NextResponse.json({ accountId: targetId, result });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Import failed." }, { status: 400 });
  }
}
