import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";

export const BUSINESS_SLUGS = ["pure-marketing", "northshot-media"] as const;
export type BusinessSlug = (typeof BUSINESS_SLUGS)[number];

export const BUSINESS_NAMES: Record<BusinessSlug, string> = {
  "pure-marketing": "Pure Marketing",
  "northshot-media": "Northshot Media",
};

// Each brand's own service catalog. Leads and projects pick from the list
// for their business. The combined list (for filters) lives in src/lib/leads.ts.
export const SERVICES_BY_BUSINESS: Record<BusinessSlug, string[]> = {
  "pure-marketing": [
    "Lead Generation",
    "Google Ads",
    "Meta Ads",
    "Local SEO & Google Maps",
    "Website / Landing Page",
    "Social Media Management",
    "AI Receptionist",
    "AI Automation",
    "Strategy Consultation",
    "Other",
  ],
  "northshot-media": [
    "Restaurant Video Shoot",
    "Instagram & Facebook Reels",
    "Food Photography",
    "Monthly Content Package",
    "Promo / Ad Video",
    "Video Editing",
    "Other",
  ],
};

export function isBusinessSlug(value: string): value is BusinessSlug {
  return (BUSINESS_SLUGS as readonly string[]).includes(value);
}

export type BusinessOption = { id: string; slug: BusinessSlug; name: string };

/** Every Business row, in a stable display order (matches BUSINESS_SLUGS). */
export async function listBusinesses(): Promise<BusinessOption[]> {
  const rows = await prisma.business.findMany();
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  return BUSINESS_SLUGS.filter((slug) => bySlug.has(slug)).map((slug) => {
    const row = bySlug.get(slug)!;
    return { id: row.id, slug: slug as BusinessSlug, name: row.name };
  });
}

const ACTIVE_BUSINESS_COOKIE = "active_business";

/**
 * The currently selected brand tab ("All Businesses" when null/absent).
 * Stored in a plain cookie (not the session) so switching brands doesn't
 * require a server round-trip beyond setting it, and every server
 * component/page can read it the same way.
 */
export async function getActiveBusinessSlug(): Promise<BusinessSlug | null> {
  const store = await cookies();
  const value = store.get(ACTIVE_BUSINESS_COOKIE)?.value;
  return value && isBusinessSlug(value) ? value : null;
}

/** Resolves the active business slug to its actual Business row, or null for "All Businesses". */
export async function getActiveBusiness(): Promise<BusinessOption | null> {
  const slug = await getActiveBusinessSlug();
  if (!slug) return null;
  const row = await prisma.business.findUnique({ where: { slug } });
  return row ? { id: row.id, slug, name: row.name } : null;
}

export { ACTIVE_BUSINESS_COOKIE };
