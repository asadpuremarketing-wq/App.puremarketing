"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { runPlaidLink, savedLinkState } from "./plaidLink";

export default function OAuthResume() {
  const router = useRouter();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const state = savedLinkState();
    if (!state) {
      queueMicrotask(() => setError("This connection attempt has expired. Start again from the Banking page."));
      return;
    }
    runPlaidLink(state, window.location.href)
      .then(() => router.replace("/banking"))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not finish connecting."));
  }, [router]);

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-ink-900/10 bg-white p-8 text-center shadow-sm">
      {error ? (
        <>
          <p className="text-sm font-bold text-red-700">{error}</p>
          <Link href="/banking" className="mt-4 inline-block text-sm font-semibold text-brand-electric">
            Back to Banking
          </Link>
        </>
      ) : (
        <p className="text-sm text-ink-900/60">Finishing the connection with your bank…</p>
      )}
    </div>
  );
}
