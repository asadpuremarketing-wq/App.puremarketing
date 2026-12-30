import { prisma } from "@/lib/prisma";
import type { FinanceSettingsValues } from "./settings";

/**
 * Revenue, expenses, profit, cash flow and HST for a date range, for one
 * brand or both combined (businessId = null).
 *
 * No double counting, by construction:
 *  - Revenue = recorded payments + approved bank income NOT linked to a payment.
 *  - Expenses = expense records only. Approving a bank expense creates (or
 *    links) an expense record, so it is counted exactly once.
 *  - Transfers, personal lines, excluded and pending lines never count.
 *
 * When HST-registered, revenue/expenses/profit are shown before HST (HST is
 * money held for the CRA, not income); otherwise gross amounts are used.
 * Every HST figure is an estimate to help prepare a return, not a filing.
 */

export type Range = { start: Date; end: Date };

const round = (n: number) => Math.round(n * 100) / 100;

function addMonthsUTC(d: Date, months: number) {
  const r = new Date(d);
  r.setUTCMonth(r.getUTCMonth() + months);
  return r;
}

/** The HST reporting period containing `date`, aligned to the fiscal year start. */
export function hstPeriodFor(
  date: Date,
  settings: Pick<FinanceSettingsValues, "hstFilingFrequency" | "fiscalYearStartMonth" | "fiscalYearStartDay">
): Range & { label: string } {
  const months = settings.hstFilingFrequency === "MONTHLY" ? 1 : settings.hstFilingFrequency === "QUARTERLY" ? 3 : 12;
  const m = settings.fiscalYearStartMonth - 1;
  const d = settings.fiscalYearStartDay;
  let fyStart = new Date(Date.UTC(date.getUTCFullYear(), m, d));
  if (fyStart > date) fyStart = new Date(Date.UTC(date.getUTCFullYear() - 1, m, d));

  let start = fyStart;
  while (addMonthsUTC(start, months) <= date) start = addMonthsUTC(start, months);
  const end = new Date(addMonthsUTC(start, months).getTime() - 1);
  const fmt = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  return { start, end, label: `${fmt(start)} to ${fmt(end)}` };
}

export function previousHstPeriod(
  settings: Pick<FinanceSettingsValues, "hstFilingFrequency" | "fiscalYearStartMonth" | "fiscalYearStartDay">,
  now = new Date()
) {
  const current = hstPeriodFor(now, settings);
  return hstPeriodFor(new Date(current.start.getTime() - 1), settings);
}

export type HstSummary = {
  method: "REGULAR" | "QUICK";
  registered: boolean;
  collectedOnInvoices: number;
  collectedOnBankIncome: number;
  totalCollected: number;
  inputTaxCredits: number;
  regularNetTax: number; // collected - ITCs (positive = owing)
  quickTaxableSalesInclHst: number;
  quickRemittance: number; // sales incl. HST * quick rate
  estimatedOwing: number;
};

/** Pure HST arithmetic (unit tested). */
export function computeHst(input: {
  registered: boolean;
  method: "REGULAR" | "QUICK";
  quickMethodRate: number;
  collectedOnInvoices: number;
  collectedOnBankIncome: number;
  inputTaxCredits: number;
  salesInclHst: number;
}): HstSummary {
  const totalCollected = round(input.collectedOnInvoices + input.collectedOnBankIncome);
  const regularNetTax = round(totalCollected - input.inputTaxCredits);
  const quickRemittance = round((input.salesInclHst * input.quickMethodRate) / 100);
  return {
    method: input.method,
    registered: input.registered,
    collectedOnInvoices: round(input.collectedOnInvoices),
    collectedOnBankIncome: round(input.collectedOnBankIncome),
    totalCollected,
    inputTaxCredits: round(input.inputTaxCredits),
    regularNetTax,
    quickTaxableSalesInclHst: round(input.salesInclHst),
    quickRemittance,
    estimatedOwing: !input.registered ? 0 : input.method === "QUICK" ? quickRemittance : regularNetTax,
  };
}

export type FinanceReport = {
  revenue: { fromPayments: number; fromBank: number; total: number; label: string };
  expenses: { total: number; byCategory: { category: string; total: number }[]; label: string };
  profit: number;
  cashFlow: { moneyIn: number; moneyOut: number; net: number; byMonth: { month: string; in: number; out: number }[] };
  hst: HstSummary;
  needsReview: number;
};

export async function getFinanceReport(range: Range, businessId: string | null, settings: FinanceSettingsValues): Promise<FinanceReport> {
  const registered = settings.hstRegistered;
  const dateRange = { gte: range.start, lte: range.end };
  const customerBiz = businessId ? { customer: { businessId } } : {};
  const txnBiz = businessId ? { businessId } : {};

  const [payments, invoices, bankIncome, expenses, cashRows, needsReview] = await Promise.all([
    prisma.payment.findMany({
      where: { paymentDate: dateRange, ...customerBiz },
      select: { amount: true, invoice: { select: { total: true, taxAmount: true } } },
    }),
    prisma.invoice.findMany({
      where: { invoiceDate: dateRange, archivedAt: null, status: { notIn: ["CANCELLED", "DRAFT"] }, ...customerBiz },
      select: { total: true, taxAmount: true },
    }),
    prisma.bankTransaction.findMany({
      where: {
        date: dateRange,
        pending: false,
        kind: "INCOME",
        usage: "BUSINESS",
        reviewStatus: "APPROVED",
        matchedPaymentId: null,
        account: { connection: { environment: { not: "sandbox" } } },
        ...txnBiz,
      },
      select: { amount: true, hstAmount: true },
    }),
    prisma.expense.findMany({
      where: { date: dateRange, archivedAt: null, ...(businessId ? { businessId } : {}) },
      select: { total: true, amountBeforeTax: true, taxPaid: true, category: true },
    }),
    prisma.bankTransaction.findMany({
      where: {
        date: dateRange,
        pending: false,
        usage: "BUSINESS",
        kind: { in: ["INCOME", "EXPENSE"] },
        reviewStatus: { not: "EXCLUDED" },
        account: { connection: { environment: { not: "sandbox" } } },
        ...txnBiz,
      },
      select: { amount: true, date: true },
    }),
    prisma.bankTransaction.count({ where: { reviewStatus: "NEEDS_REVIEW", pending: false, account: { connection: { environment: { not: "sandbox" } } } } }),
  ]);

  // Revenue
  let paymentsTotal = 0;
  for (const p of payments) {
    const amount = Number(p.amount);
    const total = Number(p.invoice.total);
    const taxShare = registered && total > 0 ? Number(p.invoice.taxAmount) / total : 0;
    paymentsTotal += amount * (1 - taxShare);
  }
  let bankIncomeTotal = 0;
  let bankIncomeHst = 0;
  let bankIncomeGross = 0;
  for (const b of bankIncome) {
    const gross = Number(b.amount);
    const hst = Number(b.hstAmount);
    bankIncomeGross += gross;
    bankIncomeHst += hst;
    bankIncomeTotal += registered ? gross - hst : gross;
  }

  // Expenses
  const byCat = new Map<string, number>();
  let expensesTotal = 0;
  let itcs = 0;
  for (const e of expenses) {
    const value = registered ? Number(e.amountBeforeTax) : Number(e.total);
    expensesTotal += value;
    itcs += Number(e.taxPaid);
    byCat.set(e.category, (byCat.get(e.category) ?? 0) + value);
  }

  // Cash flow (business money actually moving through connected accounts)
  let moneyIn = 0;
  let moneyOut = 0;
  const months = new Map<string, { in: number; out: number }>();
  for (const r of cashRows) {
    const a = Number(r.amount);
    const key = r.date.toISOString().slice(0, 7);
    const m = months.get(key) ?? { in: 0, out: 0 };
    if (a >= 0) {
      moneyIn += a;
      m.in += a;
    } else {
      moneyOut += -a;
      m.out += -a;
    }
    months.set(key, m);
  }

  const invoiceHst = invoices.reduce((s, i) => s + Number(i.taxAmount), 0);
  const invoiceGross = invoices.reduce((s, i) => s + Number(i.total), 0);

  const revenueTotal = round(paymentsTotal + bankIncomeTotal);
  return {
    revenue: {
      fromPayments: round(paymentsTotal),
      fromBank: round(bankIncomeTotal),
      total: revenueTotal,
      label: registered ? "before HST" : "including any tax",
    },
    expenses: {
      total: round(expensesTotal),
      byCategory: [...byCat.entries()].map(([category, total]) => ({ category, total: round(total) })).sort((a, b) => b.total - a.total),
      label: registered ? "before HST" : "including tax paid",
    },
    profit: round(revenueTotal - expensesTotal),
    cashFlow: {
      moneyIn: round(moneyIn),
      moneyOut: round(moneyOut),
      net: round(moneyIn - moneyOut),
      byMonth: [...months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, in: round(v.in), out: round(v.out) })),
    },
    hst: computeHst({
      registered,
      method: settings.hstMethod,
      quickMethodRate: settings.quickMethodRate,
      collectedOnInvoices: registered ? invoiceHst : 0,
      collectedOnBankIncome: registered ? bankIncomeHst : 0,
      inputTaxCredits: registered && settings.hstMethod === "REGULAR" ? itcs : 0,
      salesInclHst: invoiceGross + bankIncomeGross,
    }),
    needsReview,
  };
}
