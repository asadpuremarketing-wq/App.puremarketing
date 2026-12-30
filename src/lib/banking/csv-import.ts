import { createHash, randomUUID } from "node:crypto";
import type { AccountUsage } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MANUAL_ENV } from "./config";
import { categorize, merchantKey, type Learned } from "./categorize";
import { learnedFor } from "./sync";
import { detectTransfers } from "./transfers";
import { runMatching } from "./matching";
import type { CsvRow } from "./csv";

/**
 * CSV statement import: a free backup to Plaid. Imported accounts live under
 * a "manual" connection that is never sent to Plaid.
 *
 * Duplicate protection: each row gets a stable id from
 * account + date + amount + description + how many identical rows came
 * before it in the same file, so importing the same or an overlapping
 * statement again only adds rows that are new.
 */

export function csvRowId(accountId: string, row: CsvRow, occurrence: number) {
  const desc = row.description.toLowerCase().replace(/\s+/g, " ").trim();
  const hash = createHash("sha256").update(`${accountId}|${row.date}|${row.amount.toFixed(2)}|${desc}|${occurrence}`).digest("hex");
  return `csv:${hash.slice(0, 40)}`;
}

export async function createManualAccount(input: {
  institutionName: string;
  name: string;
  mask: string | null;
  type: "depository" | "credit";
  usage: AccountUsage;
  businessId: string | null;
}) {
  const id = randomUUID();
  const conn = await prisma.bankConnection.create({
    data: {
      plaidItemId: `manual-${id}`,
      accessTokenEnc: "",
      institutionName: input.institutionName,
      environment: MANUAL_ENV,
      status: "ACTIVE",
    },
  });
  return prisma.bankAccount.create({
    data: {
      connectionId: conn.id,
      plaidAccountId: `manual-${id}`,
      name: input.name,
      mask: input.mask,
      type: input.type,
      subtype: input.type === "credit" ? "credit card" : "chequing",
      usage: input.usage,
      businessId: input.businessId,
    },
  });
}

export async function importCsvRows(accountId: string, rows: CsvRow[]) {
  const account = await prisma.bankAccount.findUnique({ where: { id: accountId }, include: { connection: true } });
  if (!account || account.connection.environment !== MANUAL_ENV) throw new Error("Choose a CSV account to import into.");

  const seen = new Map<string, number>();
  const withIds = rows.map((r) => {
    const k = `${r.date}|${r.amount.toFixed(2)}|${r.description.toLowerCase()}`;
    const occ = seen.get(k) ?? 0;
    seen.set(k, occ + 1);
    return { row: r, id: csvRowId(accountId, r, occ) };
  });

  const existing = new Set<string>();
  for (let i = 0; i < withIds.length; i += 1000) {
    const found = await prisma.bankTransaction.findMany({
      where: { plaidTransactionId: { in: withIds.slice(i, i + 1000).map((w) => w.id) } },
      select: { plaidTransactionId: true },
    });
    found.forEach((f) => existing.add(f.plaidTransactionId));
  }
  const fresh = withIds.filter((w) => !existing.has(w.id));

  const learnedCache = new Map<string, Learned | null>();
  const data = [];
  for (const { row, id } of fresh) {
    const key = merchantKey(row.description, null);
    if (account.usage !== "PERSONAL" && !learnedCache.has(key)) learnedCache.set(key, await learnedFor(key));
    const suggestion = categorize(
      {
        amount: row.amount,
        name: row.description,
        merchantName: null,
        plaidCategory: null,
        plaidCategoryDetail: null,
        currency: account.currency,
        accountUsage: account.usage,
        accountBusinessId: account.businessId,
      },
      account.usage === "PERSONAL" ? null : learnedCache.get(key)
    );
    data.push({
      accountId,
      plaidTransactionId: id,
      date: new Date(`${row.date}T12:00:00.000Z`),
      name: row.description,
      merchantKey: key,
      amount: row.amount,
      currency: account.currency,
      pending: false,
      paymentChannel: "csv",
      ...suggestion,
    });
  }
  for (let i = 0; i < data.length; i += 500) {
    await prisma.bankTransaction.createMany({ data: data.slice(i, i + 500), skipDuplicates: true });
  }
  await prisma.bankConnection.update({ where: { id: account.connectionId }, data: { lastSyncedAt: new Date() } });

  const oldest = rows.reduce((min, r) => (r.date < min ? r.date : min), rows[0]?.date ?? new Date().toISOString().slice(0, 10));
  const days = Math.min(1500, Math.ceil((Date.now() - new Date(oldest).getTime()) / 86_400_000) + 10);
  const transfers = await detectTransfers(days);
  const matched = await runMatching();
  return { added: data.length, duplicates: rows.length - data.length, transfers, matched };
}
