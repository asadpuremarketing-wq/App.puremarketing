import { baseUrlFor, parseEnv, secretFor, type PlaidEnv } from "./config";

/**
 * Minimal typed client for the Plaid endpoints this app uses. Read-only
 * products only: we request "transactions" (which includes account
 * balances via /accounts/get). Nothing here can move money.
 */

export class PlaidError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly type: string,
    public readonly status: number,
    public readonly displayMessage?: string | null
  ) {
    super(message);
    this.name = "PlaidError";
  }
}

async function callEnv<T>(env: PlaidEnv, path: string, body: Record<string, unknown>): Promise<T> {
  const clientId = process.env.PLAID_CLIENT_ID;
  const secret = secretFor(env);
  if (!clientId || !secret) throw new PlaidError(`Plaid (${env}) is not configured.`, "NOT_CONFIGURED", "CONFIG", 500);

  const res = await fetch(`${baseUrlFor(env)}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Plaid-Version": "2020-09-14" },
    body: JSON.stringify({ client_id: clientId, secret, ...body }),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    // Only Plaid's error fields are kept; the request (with the secret) is never logged.
    throw new PlaidError(
      String(data.error_message ?? `Plaid request failed (${res.status}).`),
      String(data.error_code ?? "UNKNOWN"),
      String(data.error_type ?? "UNKNOWN"),
      res.status,
      (data.display_message as string | null | undefined) ?? null
    );
  }
  return data as T;
}

export type PlaidAccount = {
  account_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  balances: {
    available: number | null;
    current: number | null;
    limit: number | null;
    iso_currency_code: string | null;
  };
};

export type PlaidTransaction = {
  transaction_id: string;
  account_id: string;
  amount: number; // Plaid: positive = money out
  iso_currency_code: string | null;
  unofficial_currency_code: string | null;
  date: string;
  authorized_date: string | null;
  name: string;
  merchant_name: string | null;
  pending: boolean;
  pending_transaction_id: string | null;
  payment_channel: string | null;
  personal_finance_category?: { primary: string; detailed: string; confidence_level?: string } | null;
};

export type PlaidItem = {
  item_id: string;
  institution_id: string | null;
  consent_expiration_time: string | null;
  error: { error_code: string; error_message: string } | null;
};

/** Client bound to one Plaid environment. Use the connection's stored environment. */
export function plaidFor(env: PlaidEnv) {
  const call = <T,>(path: string, body: Record<string, unknown>) => callEnv<T>(env, path, body);
  return {
  linkTokenCreate(params: {
    userId: string;
    clientName: string;
    historyDays?: number;
    accessToken?: string; // update (reconnect) mode
    webhook?: string;
    redirectUri?: string;
  }) {
    const updateMode = Boolean(params.accessToken);
    return call<{ link_token: string; expiration: string }>("/link/token/create", {
      client_name: params.clientName,
      language: "en",
      country_codes: ["CA"],
      user: { client_user_id: params.userId },
      ...(updateMode
        ? { access_token: params.accessToken, update: { account_selection_enabled: true } }
        : { products: ["transactions"], transactions: { days_requested: params.historyDays ?? 90 } }),
      ...(params.webhook ? { webhook: params.webhook } : {}),
      ...(params.redirectUri ? { redirect_uri: params.redirectUri } : {}),
    });
  },

  exchangePublicToken(publicToken: string) {
    return call<{ access_token: string; item_id: string }>("/item/public_token/exchange", {
      public_token: publicToken,
    });
  },

  accountsGet(accessToken: string) {
    return call<{ accounts: PlaidAccount[]; item: PlaidItem }>("/accounts/get", { access_token: accessToken });
  },

  transactionsSync(accessToken: string, cursor?: string | null) {
    return call<{
      added: PlaidTransaction[];
      modified: PlaidTransaction[];
      removed: { transaction_id: string; account_id?: string }[];
      accounts?: PlaidAccount[];
      next_cursor: string;
      has_more: boolean;
    }>("/transactions/sync", {
      access_token: accessToken,
      count: 500,
      ...(cursor ? { cursor } : {}),
    });
  },

  itemRemove(accessToken: string) {
    return call<{ request_id: string }>("/item/remove", { access_token: accessToken });
  },

  itemWebhookUpdate(accessToken: string, webhook: string) {
    return call<{ item: PlaidItem }>("/item/webhook/update", { access_token: accessToken, webhook });
  },

  institutionName(institutionId: string) {
    return call<{ institution: { name: string } }>("/institutions/get_by_id", {
      institution_id: institutionId,
      country_codes: ["CA"],
    }).then((r) => r.institution.name);
  },

  webhookVerificationKey(keyId: string) {
    return call<{ key: { alg: string; crv: string; kid: string; kty: string; use: string; x: string; y: string; expired_at: number | null } }>(
      "/webhook_verification_key/get",
      { key_id: keyId }
    );
  },

  // ---- Sandbox-only helpers (used by the test tools on the Banking page) ----
  sandboxFireWebhook(accessToken: string, code: "SYNC_UPDATES_AVAILABLE" | "DEFAULT_UPDATE") {
    return call<{ webhook_fired: boolean }>("/sandbox/item/fire_webhook", {
      access_token: accessToken,
      webhook_type: "TRANSACTIONS",
      webhook_code: code,
    });
  },

  sandboxResetLogin(accessToken: string) {
    return call<{ reset_login: boolean }>("/sandbox/item/reset_login", { access_token: accessToken });
  },
  };
}

/** Client for a stored connection. Throws for CSV ("manual") connections. */
export function plaidForConnection(conn: { environment: string }) {
  const env = parseEnv(conn.environment);
  if (!env) throw new PlaidError("This account is imported from CSV and is not linked to Plaid.", "MANUAL_CONNECTION", "CONFIG", 400);
  return plaidFor(env);
}
