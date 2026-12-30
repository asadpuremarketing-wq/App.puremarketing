import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { isOwner } from "@/lib/banking/access";
import { getFinanceSettings } from "@/lib/banking/settings";
import { listBusinesses } from "@/lib/businesses";
import TransactionsView from "@/components/banking/TransactionsView";

export const metadata = { title: "Review transactions" };

export default async function ReviewPage() {
  if (!(await isOwner())) notFound();
  const [businesses, settings, accounts] = await Promise.all([
    listBusinesses(),
    getFinanceSettings(),
    prisma.bankAccount.findMany({
      include: { connection: { select: { institutionName: true, environment: true } } },
      orderBy: [{ connection: { institutionName: "asc" } }, { name: "asc" }],
    }),
  ]);
  return (
    <div>
      <div className="mb-6">
        <Link href="/banking" className="text-sm font-semibold text-ink-900/50 hover:text-brand-electric">
          ← Banking
        </Link>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-900">Review transactions</h1>
        <p className="mt-1 text-sm text-ink-900/60">
          Most lines are sorted automatically: transfers, payments matched to invoices, and expenses you already entered. Confirm the rest here; the app remembers
          your choices for the same merchant next time.
        </p>
      </div>
      <TransactionsView
        businesses={businesses.map((b) => ({ id: b.id, name: b.name }))}
        accounts={accounts.map((a) => ({
          id: a.id,
          label: `${a.connection.environment === "sandbox" ? "Test: " : ""}${a.connection.institutionName}: ${a.nickname || a.name}${a.mask ? ` ••${a.mask}` : ""}`,
        }))}
        hstRegistered={settings.hstRegistered}
        hstRate={Number(settings.hstRate)}
      />
    </div>
  );
}
