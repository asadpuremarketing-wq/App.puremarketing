import type { BankAccount, BankConnection, BankTransaction } from "@prisma/client";

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export function serializeAccount(a: BankAccount) {
  return {
    id: a.id,
    name: a.name,
    officialName: a.officialName,
    nickname: a.nickname,
    displayName: a.nickname || a.name,
    mask: a.mask,
    type: a.type,
    subtype: a.subtype,
    usage: a.usage,
    businessId: a.businessId,
    currentBalance: num(a.currentBalance),
    availableBalance: num(a.availableBalance),
    creditLimit: num(a.creditLimit),
    currency: a.currency,
    balanceUpdatedAt: a.balanceUpdatedAt?.toISOString() ?? null,
    closedAt: a.closedAt?.toISOString() ?? null,
  };
}
export type AccountDTO = ReturnType<typeof serializeAccount>;

export function serializeConnection(c: BankConnection & { accounts: BankAccount[] }) {
  // Never include accessTokenEnc or the sync cursor.
  return {
    id: c.id,
    institutionId: c.institutionId,
    institutionName: c.institutionName,
    environment: c.environment,
    status: c.status,
    errorCode: c.errorCode,
    errorMessage: c.errorMessage,
    historyDays: c.historyDays,
    lastSyncedAt: c.lastSyncedAt?.toISOString() ?? null,
    lastWebhookAt: c.lastWebhookAt?.toISOString() ?? null,
    consentExpiresAt: c.consentExpiresAt?.toISOString() ?? null,
    disconnectedAt: c.disconnectedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    accounts: c.accounts.map(serializeAccount),
  };
}
export type ConnectionDTO = ReturnType<typeof serializeConnection>;

export function serializeTransaction(t: BankTransaction & { account: Pick<BankAccount, "name" | "nickname" | "mask" | "type"> }) {
  return {
    id: t.id,
    date: t.date.toISOString().slice(0, 10),
    name: t.name,
    merchantName: t.merchantName,
    amount: Number(t.amount),
    currency: t.currency,
    pending: t.pending,
    plaidCategory: t.plaidCategory,
    plaidCategoryDetail: t.plaidCategoryDetail,
    kind: t.kind,
    usage: t.usage,
    businessId: t.businessId,
    expenseCategory: t.expenseCategory,
    hstAmount: Number(t.hstAmount),
    reviewStatus: t.reviewStatus,
    autoReason: t.autoReason,
    notes: t.notes,
    matchedPaymentId: t.matchedPaymentId,
    matchedExpenseId: t.matchedExpenseId,
    transferPairId: t.transferPairId,
    accountId: t.accountId,
    accountName: t.account.nickname || t.account.name,
    accountMask: t.account.mask,
    accountType: t.account.type,
  };
}
export type TransactionDTO = ReturnType<typeof serializeTransaction>;
