import { createHash, timingSafeEqual } from "node:crypto";
import { decodeProtectedHeader, importJWK, jwtVerify, type JWK } from "jose";
import type { PlaidEnv } from "./config";
import { plaidFor } from "./plaid-client";

/**
 * Verifies Plaid's `Plaid-Verification` header (an ES256 JWT):
 *  1. the signing key (by kid) is fetched from Plaid and cached,
 *  2. the signature is checked and the token must be under 5 minutes old,
 *  3. the token's request_body_sha256 must equal the SHA-256 of the raw body.
 * Anything else is rejected.
 */

const keyCache = new Map<string, { key: CryptoKey | Uint8Array; expiredAt: number | null }>();

async function getKey(env: PlaidEnv, kid: string) {
  const cacheKey = `${env}:${kid}`;
  const cached = keyCache.get(cacheKey);
  if (cached && (!cached.expiredAt || cached.expiredAt * 1000 > Date.now())) return cached.key;
  const { key } = await plaidFor(env).webhookVerificationKey(kid);
  if (key.expired_at && key.expired_at * 1000 < Date.now()) throw new Error("Webhook key expired.");
  const imported = await importJWK(key as unknown as JWK, "ES256");
  keyCache.set(cacheKey, { key: imported, expiredAt: key.expired_at });
  return imported;
}

export async function verifyPlaidWebhook(env: PlaidEnv, rawBody: string, token: string | null): Promise<boolean> {
  if (!token) return false;
  try {
    const header = decodeProtectedHeader(token);
    if (header.alg !== "ES256" || !header.kid) return false;
    const key = await getKey(env, header.kid);
    const { payload } = await jwtVerify(token, key, { algorithms: ["ES256"], maxTokenAge: "5 min" });

    const expected = String(payload.request_body_sha256 ?? "");
    const actual = createHash("sha256").update(rawBody, "utf8").digest("hex");
    if (expected.length !== actual.length) return false;
    return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
  } catch {
    return false;
  }
}
