import { test } from "node:test";
import assert from "node:assert/strict";
import { categorize, defaultHst, isTransferLike, merchantKey } from "./categorize";
import { pairTransfers } from "./transfers";
import { pickMatch } from "./matching";
import { computeHst, hstPeriodFor } from "./finance";
import { applyMapping, detectMapping, parseAmount, parseCsv, parseDate } from "./csv";

const d = (s: string) => new Date(`${s}T12:00:00.000Z`);
const base = { name: "X", merchantName: null, plaidCategory: null, plaidCategoryDetail: null, currency: "CAD", accountBusinessId: "b1" };

test("personal accounts are excluded automatically", () => {
  const s = categorize({ ...base, amount: -20, accountUsage: "PERSONAL" });
  assert.equal(s.reviewStatus, "EXCLUDED");
  assert.equal(s.usage, "PERSONAL");
});

test("business account: sign decides income vs expense, merchant rules pick category", () => {
  assert.equal(categorize({ ...base, amount: 500, accountUsage: "BUSINESS" }).kind, "INCOME");
  const s = categorize({ ...base, name: "FACEBK ADS 1234", amount: -50, accountUsage: "BUSINESS" });
  assert.equal(s.kind, "EXPENSE");
  assert.equal(s.expenseCategory, "META_ADS");
  assert.equal(s.usage, "BUSINESS");
});

test("mixed account leaves usage unassigned unless learned", () => {
  assert.equal(categorize({ ...base, amount: -10, accountUsage: "MIXED" }).usage, "UNASSIGNED");
  const learned = categorize({ ...base, amount: -10, accountUsage: "MIXED" }, { kind: "EXPENSE", usage: "BUSINESS", businessId: "b2", expenseCategory: "SOFTWARE" });
  assert.equal(learned.usage, "BUSINESS");
  assert.equal(learned.businessId, "b2");
  assert.equal(learned.expenseCategory, "SOFTWARE");
});

test("transfer detection by Plaid category and by statement wording", () => {
  assert.ok(isTransferLike("TRANSFER_OUT", null));
  assert.ok(isTransferLike(null, "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"));
  assert.ok(isTransferLike(null, null, "PAYMENT - THANK YOU"));
  assert.ok(isTransferLike(null, null, "Online Banking transfer - 1234"));
  assert.ok(!isTransferLike(null, null, "STARBUCKS"));
  assert.equal(merchantKey("SQ *COFFEE #123", null), "sq coffee");
});

test("HST defaults: back-calculated, zero for exempt categories or when not registered", () => {
  const p = { amount: -113, kind: "EXPENSE" as const, usage: "BUSINESS" as const, currency: "CAD", expenseCategory: "SOFTWARE" as const, hstRegistered: true, hstRate: 13 };
  assert.equal(defaultHst(p), 13);
  assert.equal(defaultHst({ ...p, hstRegistered: false }), 0);
  assert.equal(defaultHst({ ...p, expenseCategory: "BANK_FEES" }), 0);
  assert.equal(defaultHst({ ...p, currency: "USD" }), 0);
});

test("pairTransfers pairs opposite amounts across accounts, closest first, each once", () => {
  const pairs = pairTransfers([
    { id: "o1", accountId: "chq", amount: -500, date: d("2026-03-01"), transferLike: true },
    { id: "i1", accountId: "card", amount: 500, date: d("2026-03-02"), transferLike: false },
    { id: "i2", accountId: "sav", amount: 500, date: d("2026-03-04"), transferLike: false },
    { id: "x", accountId: "chq", amount: 500, date: d("2026-03-01"), transferLike: true }, // same account
  ]);
  assert.deepEqual(pairs, [["o1", "i1"]]);
  // Neither side looks like a transfer: never paired.
  assert.deepEqual(
    pairTransfers([
      { id: "a", accountId: "1", amount: -50, date: d("2026-03-01"), transferLike: false },
      { id: "b", accountId: "2", amount: 50, date: d("2026-03-01"), transferLike: false },
    ]),
    []
  );
  // Too far apart.
  assert.deepEqual(
    pairTransfers([
      { id: "a", accountId: "1", amount: -50, date: d("2026-03-01"), transferLike: true },
      { id: "b", accountId: "2", amount: 50, date: d("2026-03-10"), transferLike: true },
    ]),
    []
  );
});

test("pickMatch: exact amount within a week, ambiguity returns null", () => {
  const txn = { amount: 1130, date: d("2026-04-10"), name: "E-TRANSFER ACME CORP" };
  assert.equal(pickMatch(txn, [{ id: "p1", amount: 1130, date: d("2026-04-08"), label: "Acme Corp" }, { id: "p2", amount: 1000, date: d("2026-04-10") }]), "p1");
  assert.equal(pickMatch(txn, [{ id: "p1", amount: 1130, date: d("2026-03-01") }]), null);
  assert.equal(pickMatch(txn, [{ id: "a", amount: 1130, date: d("2026-04-09") }, { id: "b", amount: 1130, date: d("2026-04-11") }]), null);
  assert.equal(pickMatch(txn, [{ id: "a", amount: 1130, date: d("2026-04-09"), label: "Acme" }, { id: "b", amount: 1130, date: d("2026-04-11"), label: "Other" }]), "a");
});

test("computeHst regular and quick method", () => {
  const regular = computeHst({ registered: true, method: "REGULAR", quickMethodRate: 8.8, collectedOnInvoices: 1300, collectedOnBankIncome: 0, inputTaxCredits: 200, salesInclHst: 11300 });
  assert.equal(regular.estimatedOwing, 1100);
  const quick = computeHst({ registered: true, method: "QUICK", quickMethodRate: 8.8, collectedOnInvoices: 1300, collectedOnBankIncome: 0, inputTaxCredits: 200, salesInclHst: 11300 });
  assert.equal(quick.estimatedOwing, 994.4);
  assert.equal(computeHst({ registered: false, method: "REGULAR", quickMethodRate: 8.8, collectedOnInvoices: 0, collectedOnBankIncome: 0, inputTaxCredits: 0, salesInclHst: 0 }).estimatedOwing, 0);
});

test("hstPeriodFor aligns to fiscal year start", () => {
  const q = hstPeriodFor(d("2026-05-15"), { hstFilingFrequency: "QUARTERLY", fiscalYearStartMonth: 1, fiscalYearStartDay: 1 });
  assert.equal(q.start.toISOString().slice(0, 10), "2026-04-01");
  assert.equal(q.end.toISOString().slice(0, 10), "2026-06-30");
  const shifted = hstPeriodFor(d("2026-02-10"), { hstFilingFrequency: "ANNUAL", fiscalYearStartMonth: 4, fiscalYearStartDay: 1 });
  assert.equal(shifted.start.toISOString().slice(0, 10), "2025-04-01");
});

test("CSV basics: quotes, dates, amounts", () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\n'), [["a", "b, c", 'say "hi"'], ["1", "2", "3"]]);
  assert.equal(parseDate("3/7/2026", "MDY"), "2026-03-07");
  assert.equal(parseDate("3/7/2026", "DMY"), "2026-07-03");
  assert.equal(parseDate("2026-03-07", "MDY"), "2026-03-07");
  assert.equal(parseDate("07 Mar 2026", "MDY"), "2026-03-07");
  assert.equal(parseDate("2/30/2026", "MDY"), null);
  assert.equal(parseAmount("$1,234.50"), 1234.5);
  assert.equal(parseAmount("(12.00)"), -12);
  assert.equal(parseAmount("-45.10"), -45.1);
  assert.equal(parseAmount(""), null);
  assert.equal(parseAmount("abc"), null);
});

test("CSV: RBC export is detected and signed correctly", () => {
  const csv = `"Account Type","Account Number","Transaction Date","Cheque Number","Description 1","Description 2","CAD$","USD$"
Chequing,01234-5678901,3/2/2026,,"Payroll Deposit","ACME CORP",2500.00,
Chequing,01234-5678901,3/3/2026,,"Misc Payment","ADOBE",-29.99,
`;
  const rows = parseCsv(csv);
  const m = detectMapping(rows);
  assert.equal(m.preset, "RBC");
  const out = applyMapping(rows, m);
  assert.deepEqual(out.rows, [
    { date: "2026-03-02", description: "Payroll Deposit ACME CORP", amount: 2500 },
    { date: "2026-03-03", description: "Misc Payment ADOBE", amount: -29.99 },
  ]);
});

test("CSV: headerless debit/credit export (TD/CIBC style)", () => {
  const csv = `2026-03-02,COFFEE SHOP,4.50,,1000.00
2026-03-03,CLIENT DEPOSIT,,800.00,1795.50
`;
  const rows = parseCsv(csv);
  const m = detectMapping(rows);
  assert.equal(m.amountMode, "split");
  const out = applyMapping(rows, m);
  assert.deepEqual(out.rows.map((r) => r.amount), [-4.5, 800]);
  assert.equal(out.rows[0].description, "COFFEE SHOP");
});

test("CSV: Scotiabank-style type column sets the sign", () => {
  const csv = `Filter,Date,Description,Sub-description,Status,Type of Transaction,Amount
,2026-03-05,POS PURCHASE,GROCERY,posted,Debit,45.00
,2026-03-06,DEPOSIT,CLIENT,posted,Credit,900.00
`;
  const rows = parseCsv(csv);
  const m = detectMapping(rows);
  assert.equal(m.preset, "Scotiabank");
  assert.deepEqual(applyMapping(rows, m).rows.map((r) => r.amount), [-45, 900]);
});
