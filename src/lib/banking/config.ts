/**
 * Plaid configuration, read only from environment variables.
 *
 *   PLAID_CLIENT_ID           required
 *   PLAID_ENV                 "production" or "sandbox": which environment PLAID_SECRET belongs to
 *   PLAID_SECRET              secret for PLAID_ENV
 *   PLAID_SANDBOX_SECRET      optional; enables Test mode alongside live data
 *   PLAID_REDIRECT_URI        optional; needed for banks that use OAuth. Must also be
 *                             listed under Allowed redirect URIs in the Plaid dashboard.
 *   PLAID_WEBHOOK_URL         optional; defaults to <APP_URL>/api/banking/webhook
 *   APP_URL                   public base URL of this app
 *   BANKING_ENCRYPTION_KEY    32-byte key, base64 (see crypto.ts)
 *   PLAID_TRIAL_LIMIT         optional; live connection allowance to display (default 10)
 *
 * Each connection remembers which environment it was created in, so test
 * (sandbox) and live (production) connections can exist side by side.
 * CSV-imported accounts use the pseudo-environment "manual".
 */
export type PlaidEnv = "sandbox" | "production";
export const MANUAL_ENV = "manual";

export function primaryEnv(): PlaidEnv {
  return process.env.PLAID_ENV === "production" ? "production" : "sandbox";
}

export function secretFor(env: PlaidEnv): string | undefined {
  if (env === primaryEnv()) return process.env.PLAID_SECRET || undefined;
  if (env === "sandbox") return process.env.PLAID_SANDBOX_SECRET || undefined;
  return undefined;
}

export function baseUrlFor(env: PlaidEnv): string {
  return env === "production" ? "https://production.plaid.com" : "https://sandbox.plaid.com";
}

/** Environments that have a secret configured, live first. */
export function availableEnvs(): PlaidEnv[] {
  return (["production", "sandbox"] as const).filter((e) => Boolean(secretFor(e)));
}

export function parseEnv(value: unknown): PlaidEnv | null {
  return value === "production" || value === "sandbox" ? value : null;
}

export function isPlaidConfigured(): boolean {
  return Boolean(process.env.PLAID_CLIENT_ID && process.env.BANKING_ENCRYPTION_KEY && availableEnvs().length > 0);
}

export function missingPlaidConfig(): string[] {
  const missing = ["PLAID_CLIENT_ID", "BANKING_ENCRYPTION_KEY"].filter((k) => !process.env[k]);
  if (availableEnvs().length === 0) missing.push("PLAID_SECRET");
  return missing;
}

export function trialLimit(): number {
  const n = Number(process.env.PLAID_TRIAL_LIMIT);
  return Number.isFinite(n) && n > 0 ? n : 10;
}

export function appUrl(): string | undefined {
  const explicit = process.env.APP_URL?.replace(/\/$/, "");
  if (explicit) return explicit;
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel}` : undefined;
}

export function webhookUrl(): string | undefined {
  if (process.env.PLAID_WEBHOOK_URL) return process.env.PLAID_WEBHOOK_URL;
  const base = appUrl();
  // Plaid can't reach localhost, so don't send a webhook URL in local dev.
  if (!base || base.includes("localhost")) return undefined;
  return `${base}/api/banking/webhook`;
}

export const HISTORY_OPTIONS = [
  { days: 90, label: "90 days" },
  { days: 180, label: "6 months" },
  { days: 365, label: "1 year" },
  { days: 730, label: "2 years" },
] as const;

export function normalizeHistoryDays(value: unknown): number {
  const n = Number(value);
  return HISTORY_OPTIONS.some((o) => o.days === n) ? n : 90;
}
