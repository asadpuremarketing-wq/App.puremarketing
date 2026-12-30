import { auth } from "@/auth";
import ChangePasswordForm from "@/components/ChangePasswordForm";
import BusinessSettingsForm from "@/components/settings/BusinessSettingsForm";
import ServiceIntervalsForm from "@/components/settings/ServiceIntervalsForm";
import PricingRatesForm from "@/components/settings/PricingRatesForm";
import { getBusinessSettings, serializeBusinessSettings } from "@/lib/settings";
import { serializePricingRate } from "@/lib/pricing";
import { prisma } from "@/lib/prisma";
import { getActiveBusiness } from "@/lib/businesses";
import FinanceSettingsForm from "@/components/settings/FinanceSettingsForm";
import MeetingsSettings from "@/components/settings/MeetingsSettings";
import { googleStatus, isGoogleConfigured } from "@/lib/meetings/google";
import { isMailConfigured, mailFromAddress } from "@/lib/meetings/mailer";
import { listBusinesses } from "@/lib/businesses";
import { isOwner } from "@/lib/banking/access";
import { HISTORY_OPTIONS } from "@/lib/banking/config";
import { getFinanceSettings, serializeFinanceSettings } from "@/lib/banking/settings";

type SearchParams = Promise<{ google?: string }>;

export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  const { google: googleResult } = await searchParams;
  const session = await auth();
  const user = session?.user;
  const canEditBusiness = user?.role === "OWNER" || user?.role === "ADMIN";
  const activeBusiness = await getActiveBusiness();
  const owner = await isOwner();
  const financeSettings = owner ? serializeFinanceSettings(await getFinanceSettings()) : null;
  const [google, allBusinesses] = owner ? await Promise.all([googleStatus(), listBusinesses()]) : [null, []];

  return (
    <div>
      <h1 className="text-2xl font-extrabold tracking-tight text-ink-900">Settings</h1>
      <p className="mt-1 text-sm text-ink-900/60">Manage your account.</p>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm">
          <h2 className="mb-5 text-base font-bold text-ink-900">Profile</h2>
          <dl className="flex flex-col gap-4">
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-ink-900/40">
                Name
              </dt>
              <dd className="mt-0.5 text-sm text-ink-900">{user?.name}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-ink-900/40">
                Email
              </dt>
              <dd className="mt-0.5 text-sm text-ink-900">{user?.email}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-ink-900/40">
                Role
              </dt>
              <dd className="mt-0.5">
                <span className="inline-flex rounded-full bg-brand-electric/10 px-3 py-1 text-xs font-bold text-brand-electric">
                  {user?.role}
                </span>
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm">
          <h2 className="mb-5 text-base font-bold text-ink-900">Change Password</h2>
          <ChangePasswordForm />
        </div>

        {owner && (
          <div id="meetings" className="scroll-mt-24 rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm lg:col-span-2">
            <h2 className="mb-1 text-base font-bold text-ink-900">Meetings &amp; email</h2>
            <p className="mb-5 text-sm text-ink-900/60">How meetings get Google Meet links and how invitations are sent. Only you can see this.</p>
            <MeetingsSettings
              googleConfigured={isGoogleConfigured()}
              googleEmail={google?.email ?? null}
              mailConfigured={isMailConfigured()}
              fromAddress={mailFromAddress()}
              businesses={allBusinesses.map((b) => ({ id: b.id, name: b.name }))}
              googleResult={googleResult}
            />
          </div>
        )}

        {financeSettings && (
          <div className="rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm lg:col-span-2">
            <h2 className="mb-1 text-base font-bold text-ink-900">Finance &amp; HST</h2>
            <p className="mb-5 text-sm text-ink-900/60">
              Shared by both brands (one sole proprietorship). Used by Finances and the bank review inbox. Only you can see this.
            </p>
            <FinanceSettingsForm settings={financeSettings} historyOptions={HISTORY_OPTIONS.map((o) => ({ days: o.days, label: o.label }))} />
          </div>
        )}

        {!activeBusiness ? (
          <div className="rounded-2xl border border-dashed border-amber-300 bg-amber-50 p-6 text-center lg:col-span-2">
            <p className="text-sm font-bold text-amber-900">Pick a business to manage its settings</p>
            <p className="mt-1 text-sm text-amber-900/70">
              Business Settings, Service Reminder Intervals, and Pricing Rates are all specific to one brand —
              select Pure Marketing or Northshot Media from the tabs above.
            </p>
          </div>
        ) : (
          <BusinessScopedSettings activeBusinessId={activeBusiness.id} canEditBusiness={canEditBusiness} />
        )}
      </div>
    </div>
  );
}

async function BusinessScopedSettings({
  activeBusinessId,
  canEditBusiness,
}: {
  activeBusinessId: string;
  canEditBusiness: boolean;
}) {
  const businessSettingsRaw = await getBusinessSettings(activeBusinessId);
  const businessSettings = serializeBusinessSettings(businessSettingsRaw);
  const serviceIntervals = await prisma.serviceReminderInterval.findMany({
    where: { businessId: activeBusinessId },
    orderBy: { service: "asc" },
  });
  const pricingRatesRaw = await prisma.pricingRate.findMany({
    where: { businessId: activeBusinessId },
    orderBy: { service: "asc" },
    include: { tiers: { orderBy: { sortOrder: "asc" } } },
  });
  const pricingRates = pricingRatesRaw.map(serializePricingRate);

  return (
    <>
      <div className="rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm lg:col-span-2">
        <h2 className="mb-1 text-base font-bold text-ink-900">Business Settings</h2>
        <p className="mb-5 text-sm text-ink-900/60">
          {canEditBusiness
            ? "Used on invoices and other business documents for this brand."
            : "Used on invoices and other business documents. Only Owner/Admin can edit these."}
        </p>
        <BusinessSettingsForm settings={businessSettings} readOnly={!canEditBusiness} />
      </div>

      <div className="rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm lg:col-span-2">
        <h2 className="mb-1 text-base font-bold text-ink-900">Service Reminder Intervals</h2>
        <p className="mb-5 text-sm text-ink-900/60">
          How often (in months) each service should be repeated — drives the &quot;Clients Due for
          Service&quot; list on the Dashboard.
        </p>
        <ServiceIntervalsForm intervals={serviceIntervals} readOnly={!canEditBusiness} />
      </div>

      <div className="rounded-2xl border border-ink-900/10 bg-white p-6 shadow-sm lg:col-span-2">
        <h2 className="mb-1 text-base font-bold text-ink-900">Pricing Rates</h2>
        <p className="mb-5 text-sm text-ink-900/60">
          Your real rates per service — used by the Project Estimator to suggest a quote.
        </p>
        <PricingRatesForm rates={pricingRates} readOnly={!canEditBusiness} />
      </div>
    </>
  );
}
