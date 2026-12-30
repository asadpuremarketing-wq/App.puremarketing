import type { AccountUsage, ExpenseCategory, ReviewStatus, TxnKind, TxnUsage } from "@prisma/client";

/**
 * Pure categorization rules (no database access), so they can be unit tested
 * and reused. Every result is a suggestion: the owner confirms it in the
 * review inbox, except where noted (personal accounts are auto-excluded).
 */

export type CategorizeInput = {
  amount: number; // app convention: positive = money in
  name: string;
  merchantName: string | null;
  plaidCategory: string | null; // personal_finance_category.primary
  plaidCategoryDetail: string | null; // personal_finance_category.detailed
  currency: string;
  accountUsage: AccountUsage;
  accountBusinessId: string | null;
};

export type Learned = {
  kind: TxnKind;
  usage: TxnUsage;
  businessId: string | null;
  expenseCategory: ExpenseCategory | null;
};

export type Suggestion = {
  kind: TxnKind;
  usage: TxnUsage;
  businessId: string | null;
  expenseCategory: ExpenseCategory | null;
  reviewStatus: ReviewStatus;
  autoReason: string | null;
};

const TRANSFER_DETAILS = new Set([
  "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT",
  "TRANSFER_IN_ACCOUNT_TRANSFER",
  "TRANSFER_OUT_ACCOUNT_TRANSFER",
  "TRANSFER_IN_SAVINGS",
  "TRANSFER_OUT_SAVINGS",
]);

// Bank statement wording for moves between your own accounts (used when there
// is no Plaid category, e.g. CSV imports). Only used together with an equal,
// opposite amount in another of your accounts, so client e-Transfers stay income.
const TRANSFER_WORDS = /\b(transfer|tfr|xfer|e-?transfer|payment\s*-?\s*thank\s*you|credit card payment|card payment|visa payment|mastercard payment|amex payment|pymt|bill payment)\b/i;

export function isTransferLike(primary: string | null, detail: string | null, name?: string | null): boolean {
  if (detail && TRANSFER_DETAILS.has(detail)) return true;
  if (primary === "TRANSFER_IN" || primary === "TRANSFER_OUT") return true;
  return !primary && !detail && Boolean(name && TRANSFER_WORDS.test(name));
}

// Merchant keywords checked before Plaid's category (lowercase, word-ish match).
const MERCHANT_RULES: { pattern: RegExp; category: ExpenseCategory }[] = [
  { pattern: /\b(facebk|facebook|meta ads|meta platforms|instagram)\b/, category: "META_ADS" },
  { pattern: /\bgoogle\s*\*?\s*ads|\bgoogle ads\b|\badwords\b/, category: "GOOGLE_ADS" },
  { pattern: /\blinkedin\b/, category: "LINKEDIN_ADS" },
  { pattern: /\btiktok\b/, category: "TIKTOK_ADS" },
  { pattern: /\b(openai|chatgpt|anthropic|claude\.ai|midjourney|elevenlabs|runway|heygen)\b/, category: "AI_TOOLS" },
  { pattern: /\b(hostinger|godaddy|namecheap|cloudflare|squarespace domains|bluehost|siteground)\b/, category: "HOSTING" },
  {
    pattern: /\b(adobe|canva|vercel|github|notion|figma|slack|zoom|google\s*\*?\s*(workspace|gsuite)|microsoft|dropbox|metricool|hubspot|mailchimp|capcut|frame\.io|calendly)\b/,
    category: "SOFTWARE",
  },
  { pattern: /\b(upwork|fiverr)\b/, category: "CONTRACTORS" },
  { pattern: /\b(artlist|epidemic sound|envato|shutterstock|storyblocks|musicbed)\b/, category: "STOCK_MEDIA" },
  { pattern: /\b(b&h photo|bhphoto|henrys|vistek|best buy)\b/, category: "CAMERA_GEAR" },
  { pattern: /\b(rogers|bell canada|telus|fido|koodo|virgin plus|freedom mobile)\b/, category: "PHONE" },
  { pattern: /\b(esso|petro[- ]?canada|shell|pioneer|ultramar|husky|costco gas)\b/, category: "GAS" },
];

const DETAIL_RULES: [string, ExpenseCategory][] = [
  ["TRANSPORTATION_GAS", "GAS"],
  ["GENERAL_SERVICES_INSURANCE", "INSURANCE"],
  ["GENERAL_SERVICES_ACCOUNTING_AND_FINANCIAL_PLANNING", "PROFESSIONAL_FEES"],
  ["GENERAL_SERVICES_CONSULTING_AND_LEGAL", "PROFESSIONAL_FEES"],
  ["GENERAL_SERVICES_EDUCATION", "EDUCATION"],
  ["GENERAL_SERVICES_POSTAGE_AND_SHIPPING", "OFFICE"],
  ["GENERAL_MERCHANDISE_OFFICE_SUPPLIES", "OFFICE"],
  ["GENERAL_MERCHANDISE_ELECTRONICS", "EQUIPMENT"],
  ["RENT_AND_UTILITIES_TELEPHONE", "PHONE"],
  ["RENT_AND_UTILITIES_INTERNET_AND_CABLE", "PHONE"],
  ["TRAVEL_FLIGHTS", "TRAVEL"],
  ["TRAVEL_LODGING", "TRAVEL"],
  ["TRAVEL_RENTAL_CARS", "TRAVEL"],
  ["TRANSPORTATION_TAXIS_AND_RIDE_SHARES", "TRAVEL"],
  ["TRANSPORTATION_PARKING", "VEHICLE"],
  ["TRANSPORTATION_TOLLS", "VEHICLE"],
];

const PRIMARY_RULES: Record<string, ExpenseCategory> = {
  BANK_FEES: "BANK_FEES",
  FOOD_AND_DRINK: "MEALS",
  TRAVEL: "TRAVEL",
  TRANSPORTATION: "VEHICLE",
  ENTERTAINMENT: "MEALS",
};

export function suggestExpenseCategory(input: Pick<CategorizeInput, "name" | "merchantName" | "plaidCategory" | "plaidCategoryDetail">): ExpenseCategory {
  const text = `${input.merchantName ?? ""} ${input.name}`.toLowerCase();
  for (const rule of MERCHANT_RULES) if (rule.pattern.test(text)) return rule.category;
  for (const [detail, category] of DETAIL_RULES) if (input.plaidCategoryDetail === detail) return category;
  if (input.plaidCategory && PRIMARY_RULES[input.plaidCategory]) return PRIMARY_RULES[input.plaidCategory];
  return "OTHER";
}

/** Normalized merchant key used to remember past decisions ("learned" rules). */
export function merchantKey(name: string, merchantName: string | null): string {
  return (merchantName || name)
    .toLowerCase()
    .replace(/[0-9#*]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

export function categorize(input: CategorizeInput, learned?: Learned | null): Suggestion {
  if (input.accountUsage === "PERSONAL") {
    return {
      kind: input.amount >= 0 ? "INCOME" : "EXPENSE",
      usage: "PERSONAL",
      businessId: null,
      expenseCategory: null,
      reviewStatus: "EXCLUDED",
      autoReason: "Personal account",
    };
  }

  const transferLike = isTransferLike(input.plaidCategory, input.plaidCategoryDetail);
  const defaultUsage: TxnUsage = input.accountUsage === "BUSINESS" ? "BUSINESS" : "UNASSIGNED";

  if (transferLike) {
    return {
      kind: "TRANSFER",
      usage: defaultUsage,
      businessId: input.accountBusinessId,
      expenseCategory: null,
      reviewStatus: "NEEDS_REVIEW",
      autoReason: "Looks like a transfer; waiting for the matching side",
    };
  }

  if (learned) {
    return {
      kind: learned.kind,
      usage: input.accountUsage === "MIXED" ? learned.usage : defaultUsage,
      businessId: learned.businessId ?? input.accountBusinessId,
      expenseCategory: learned.kind === "EXPENSE" ? learned.expenseCategory : null,
      reviewStatus: "NEEDS_REVIEW",
      autoReason: "Same as your last decision for this merchant",
    };
  }

  const kind: TxnKind = input.amount >= 0 ? "INCOME" : "EXPENSE";
  return {
    kind,
    usage: defaultUsage,
    businessId: input.accountBusinessId,
    expenseCategory: kind === "EXPENSE" ? suggestExpenseCategory(input) : null,
    reviewStatus: "NEEDS_REVIEW",
    autoReason: null,
  };
}

// Categories that normally carry no HST (wages, insurance premiums, bank fees),
// or ad platforms that often bill from outside Canada without HST. These
// default to $0 HST; the owner can still enter an amount from the receipt.
const NO_HST_CATEGORIES = new Set<ExpenseCategory>([
  "PAYROLL",
  "INSURANCE",
  "BANK_FEES",
  "META_ADS",
  "GOOGLE_ADS",
  "LINKEDIN_ADS",
  "TIKTOK_ADS",
]);

/**
 * Default HST portion for a transaction whose amount includes tax:
 * amount * rate / (100 + rate). Returns 0 when not registered, for
 * transfers/personal lines, foreign currency, or no-HST categories.
 * Always an estimate; receipts are the source of truth.
 */
export function defaultHst(params: {
  amount: number;
  kind: TxnKind;
  usage: TxnUsage;
  currency: string;
  expenseCategory: ExpenseCategory | null;
  hstRegistered: boolean;
  hstRate: number;
}): number {
  const { amount, kind, usage, currency, expenseCategory, hstRegistered, hstRate } = params;
  if (!hstRegistered || hstRate <= 0) return 0;
  if (usage !== "BUSINESS" || currency !== "CAD") return 0;
  if (kind !== "INCOME" && kind !== "EXPENSE") return 0;
  if (kind === "EXPENSE" && expenseCategory && NO_HST_CATEGORIES.has(expenseCategory)) return 0;
  const gross = Math.abs(amount);
  return Math.round(((gross * hstRate) / (100 + hstRate)) * 100) / 100;
}
