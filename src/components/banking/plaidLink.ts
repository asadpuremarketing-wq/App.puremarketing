"use client";

/**
 * Loads Plaid Link (Plaid's own secure window for choosing a bank and
 * logging in; your bank password goes to the bank via Plaid, never to this
 * app) and completes the flow. State is kept in sessionStorage so banks that
 * use OAuth (redirecting to the bank's site and back to /banking/oauth) can
 * resume where they left off.
 */

type LinkMetadata = { institution?: { institution_id?: string; name?: string } | null };
type PlaidHandler = { open: () => void; exit: (opts?: { force?: boolean }) => void; destroy: () => void };
declare global {
  interface Window {
    Plaid?: {
      create: (config: {
        token: string;
        receivedRedirectUri?: string;
        onSuccess: (publicToken: string, metadata: LinkMetadata) => void;
        onExit: (error: { display_message?: string | null; error_message?: string } | null) => void;
        onEvent?: (eventName: string, metadata: { institution_id?: string | null; institution_name?: string | null }) => void;
      }) => PlaidHandler;
    };
  }
}

export type LinkState = {
  linkToken: string;
  environment: "production" | "sandbox";
  connectionId?: string;
  historyDays?: number;
  /** Institutions already connected in this environment: Link stops before login if one is picked. */
  blockedInstitutionIds?: string[];
};
export type LinkResult = { status: "connected" } | { status: "closed" } | { status: "duplicate"; institutionId: string; institutionName: string };
const STATE_KEY = "plaid_link_state";
const SCRIPT = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";

function loadScript(): Promise<void> {
  if (window.Plaid) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT}"]`);
    const el = existing ?? document.createElement("script");
    el.addEventListener("load", () => resolve());
    el.addEventListener("error", () => reject(new Error("Could not load Plaid Link.")));
    if (!existing) {
      el.src = SCRIPT;
      el.async = true;
      document.head.appendChild(el);
    }
  });
}

async function finish(state: LinkState, publicToken: string, metadata: LinkMetadata) {
  const res = state.connectionId
    ? await fetch(`/api/banking/connections/${state.connectionId}/reconnected`, { method: "POST" })
    : await fetch("/api/banking/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          publicToken,
          historyDays: state.historyDays,
          environment: state.environment,
          institution: metadata.institution ?? null,
        }),
      });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Could not save the connection.");
}

/**
 * Opens Link. If a bank that is already connected is picked, Link is closed
 * before the login step (so no new connection is used up) and "duplicate"
 * is returned.
 */
export async function runPlaidLink(state: LinkState, receivedRedirectUri?: string): Promise<LinkResult> {
  await loadScript();
  sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
  return new Promise((resolve, reject) => {
    let duplicate: { institutionId: string; institutionName: string } | null = null;
    const blocked = new Set(state.blockedInstitutionIds ?? []);
    const handler = window.Plaid!.create({
      token: state.linkToken,
      receivedRedirectUri,
      onEvent: (eventName, metadata) => {
        if (eventName === "SELECT_INSTITUTION" && metadata.institution_id && blocked.has(metadata.institution_id)) {
          duplicate = { institutionId: metadata.institution_id, institutionName: metadata.institution_name || "This bank" };
          handler.exit({ force: true });
        }
      },
      onSuccess: (publicToken, metadata) => {
        sessionStorage.removeItem(STATE_KEY);
        finish(state, publicToken, metadata).then(() => resolve({ status: "connected" }), reject);
      },
      onExit: (error) => {
        sessionStorage.removeItem(STATE_KEY);
        handler.destroy();
        if (duplicate) resolve({ status: "duplicate", ...duplicate });
        else if (error) reject(new Error(error.display_message || error.error_message || "Plaid Link closed with an error."));
        else resolve({ status: "closed" });
      },
    });
    handler.open();
  });
}

export function savedLinkState(): LinkState | null {
  try {
    const raw = sessionStorage.getItem(STATE_KEY);
    return raw ? (JSON.parse(raw) as LinkState) : null;
  } catch {
    return null;
  }
}

export async function createLinkToken(body: {
  connectionId?: string;
  historyDays?: number;
  environment?: string;
}): Promise<{ linkToken: string; environment: "production" | "sandbox" }> {
  const res = await fetch("/api/banking/link-token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Could not start Plaid Link.");
  return { linkToken: data.linkToken as string, environment: data.environment };
}

export function money(value: number | null | undefined, currency = "CAD") {
  if (value === null || value === undefined) return "-";
  return value.toLocaleString("en-CA", { style: "currency", currency });
}
