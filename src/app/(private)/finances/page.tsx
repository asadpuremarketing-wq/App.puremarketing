import Link from "next/link";
import { notFound } from "next/navigation";
import { isOwner } from "@/lib/banking/access";
import { getFinanceReport, hstPeriodFor, previousHstPeriod } from "@/lib/banking/finance";
import { getFinanceSettings, serializeFinanceSettings } from "@/lib/banking/settings";
import { getActiveBusiness } from "@/lib/businesses";
import { CATEGORY_LABELS } from "@/lib/expenses";
import { resolveDateRange, DATE_RANGE_PRESETS, type DateRangePreset } from "@/lib/reports";
import DateRangeSelector from "@/components/reports/DateRangeSelector";
import type { ExpenseCategory } from "@prisma/client";

export const metadata = { title: "Finances" };

type SearchParams = Promise<{ range?: string; start?: string; end?: string }>;

const money = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD" });
const key = (d: Date) => d.toISOString().slice(0, 10);

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "good" | "bad" }) {
  return (
    <div className="rounded-2xl border border-ink-900/10 bg-white p-5 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wider text-ink-900/45">{label}</p>
      <p className={`mt-2 text-2xl font-extrabold tabular-nums ${tone === "bad" ? "text-red-700" : tone === "good" ? "text-green-700" : "text-ink-900"}`}>{value}</p>
      {note && <p className="mt-1 text-xs text-ink-900/40">{note}</p>}
    </div>
  );
}

export default async function FinancesPage({ searchParams }: { searchParams: SearchParams }) {
  if (!(await isOwner())) notFound();
  const sp = await searchParams;
  const presetParam = (sp.range as DateRangePreset) ?? "this_month";
  const preset: DateRangePreset = DATE_RANGE_PRESETS.includes(presetParam) ? presetParam : "this_month";
  const range = resolveDateRange(preset, { start: sp.start, end: sp.end });

  const [business, settingsRow] = await Promise.all([getActiveBusiness(), getFinanceSettings()]);
  const settings = serializeFinanceSettings(settingsRow);
  const report = await getFinanceReport(range, business?.id ?? null, settings);
  const current = hstPeriodFor(new Date(), settings);
  const previous = previousHstPeriod(settings);
  const periodLink = (p: { start: Date; end: Date }) => `/finances?range=custom&start=${key(p.start)}&end=${key(new Date(p.end.getTime()))}`;

  return (
    <div>
      <div className="mb-6 flex flex-col gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">Finances</h1>
          <p className="mt-1 text-sm text-ink-900/60">
            {business ? business.name : "Both brands combined"} for {range.label}. Use the brand tabs above to switch. Built from your invoices, payments, expenses and
            reviewed bank transactions; test data is never included.
          </p>
        </div>
        <DateRangeSelector preset={preset} start={sp.start} end={sp.end} />
      </div>

      {report.needsReview > 0 && (
        <Link href="/banking/review" className="mb-6 block rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 hover:border-amber-400">
          <strong>{report.needsReview}</strong> bank transaction{report.needsReview === 1 ? "" : "s"} still need a quick review before these numbers are complete. Review now →
        </Link>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Revenue" value={money(report.revenue.total)} note={`${report.revenue.label} · ${money(report.revenue.fromPayments)} invoiced payments, ${money(report.revenue.fromBank)} other deposits`} />
        <Stat label="Expenses" value={money(report.expenses.total)} note={report.expenses.label} />
        <Stat label="Profit" value={money(report.profit)} tone={report.profit < 0 ? "bad" : "good"} note="Revenue minus expenses" />
        <Stat label="Net cash flow" value={money(report.cashFlow.net)} tone={report.cashFlow.net < 0 ? "bad" : undefined} note={`${money(report.cashFlow.moneyIn)} in, ${money(report.cashFlow.moneyOut)} out (business accounts)`} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-ink-900/10 bg-white p-5 shadow-sm">
          <h2 className="text-base font-bold text-ink-900">HST estimate</h2>
          {!settings.hstRegistered ? (
            <p className="mt-2 text-sm text-ink-900/60">
              HST tracking is off. If you&apos;re registered, turn it on under <Link href="/settings" className="font-semibold text-brand-electric">Settings → Finance &amp; HST</Link>.
            </p>
          ) : (
            <>
              <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-2 text-sm">
                <dt className="text-ink-900/60">HST collected on invoices</dt>
                <dd className="text-right tabular-nums">{money(report.hst.collectedOnInvoices)}</dd>
                <dt className="text-ink-900/60">HST in other deposits</dt>
                <dd className="text-right tabular-nums">{money(report.hst.collectedOnBankIncome)}</dd>
                {report.hst.method === "REGULAR" ? (
                  <>
                    <dt className="text-ink-900/60">Input tax credits (HST paid on expenses)</dt>
                    <dd className="text-right tabular-nums">−{money(report.hst.inputTaxCredits)}</dd>
                  </>
                ) : (
                  <>
                    <dt className="text-ink-900/60">Quick method: {settings.quickMethodRate}% of {money(report.hst.quickTaxableSalesInclHst)} sales incl. HST</dt>
                    <dd className="text-right tabular-nums">{money(report.hst.quickRemittance)}</dd>
                  </>
                )}
                <dt className="border-t border-ink-900/10 pt-2 font-bold text-ink-900">Estimated {report.hst.estimatedOwing >= 0 ? "owing" : "refund"}</dt>
                <dd className="border-t border-ink-900/10 pt-2 text-right font-bold tabular-nums">{money(Math.abs(report.hst.estimatedOwing))}</dd>
              </dl>
              <p className="mt-3 text-xs text-ink-900/45">An estimate to help prepare your return, not a filing. Confirm with your accountant.</p>
            </>
          )}
          <div className="mt-4 flex flex-wrap gap-2 text-xs">
            <Link href={periodLink(current)} className="rounded-lg border border-ink-900/15 px-3 py-1.5 font-semibold text-ink-900/70 hover:border-brand-electric hover:text-brand-electric">
              Current HST period ({current.label})
            </Link>
            <Link href={periodLink(previous)} className="rounded-lg border border-ink-900/15 px-3 py-1.5 font-semibold text-ink-900/70 hover:border-brand-electric hover:text-brand-electric">
              Previous period ({previous.label})
            </Link>
          </div>
        </section>

        <section className="rounded-2xl border border-ink-900/10 bg-white p-5 shadow-sm">
          <h2 className="text-base font-bold text-ink-900">Expenses by category</h2>
          {report.expenses.byCategory.length === 0 ? (
            <p className="mt-2 text-sm text-ink-900/50">No expenses in this period.</p>
          ) : (
            <ul className="mt-3 divide-y divide-ink-900/5 text-sm">
              {report.expenses.byCategory.map((c) => (
                <li key={c.category} className="flex justify-between py-2">
                  <span className="text-ink-900/75">{CATEGORY_LABELS[c.category as ExpenseCategory] ?? c.category}</span>
                  <span className="tabular-nums text-ink-900">{money(c.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {report.cashFlow.byMonth.length > 0 && (
          <section className="rounded-2xl border border-ink-900/10 bg-white p-5 shadow-sm lg:col-span-2">
            <h2 className="text-base font-bold text-ink-900">Cash flow by month</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wider text-ink-900/45">
                  <tr>
                    <th className="py-2">Month</th>
                    <th className="py-2 text-right">Money in</th>
                    <th className="py-2 text-right">Money out</th>
                    <th className="py-2 text-right">Net</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-900/5">
                  {report.cashFlow.byMonth.map((m) => (
                    <tr key={m.month}>
                      <td className="py-2 text-ink-900/75">{m.month}</td>
                      <td className="py-2 text-right tabular-nums text-green-700">{money(m.in)}</td>
                      <td className="py-2 text-right tabular-nums">{money(m.out)}</td>
                      <td className={`py-2 text-right font-semibold tabular-nums ${m.in - m.out < 0 ? "text-red-700" : ""}`}>{money(m.in - m.out)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
