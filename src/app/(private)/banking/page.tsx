import { notFound } from "next/navigation";
import { isOwner } from "@/lib/banking/access";
import { availableEnvs, HISTORY_OPTIONS, isPlaidConfigured, missingPlaidConfig } from "@/lib/banking/config";
import { getFinanceSettings } from "@/lib/banking/settings";
import { listBusinesses } from "@/lib/businesses";
import BankingView from "@/components/banking/BankingView";

export const metadata = { title: "Banking" };

export default async function BankingPage() {
  // Owner only: employees and anyone else get a plain 404.
  if (!(await isOwner())) notFound();
  const [businesses, settings] = await Promise.all([listBusinesses(), getFinanceSettings()]);
  return (
    <BankingView
      businesses={businesses.map((b) => ({ id: b.id, name: b.name }))}
      historyOptions={HISTORY_OPTIONS.map((o) => ({ days: o.days, label: o.label }))}
      defaultHistoryDays={settings.defaultHistoryDays}
      configured={isPlaidConfigured()}
      missing={missingPlaidConfig()}
      environments={availableEnvs()}
    />
  );
}
