import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Upsert-only throughout: re-running the seed never overwrites anything the
// owner has since edited in the app.

const BUSINESSES = [
  {
    slug: "pure-marketing",
    name: "Pure Marketing",
    settings: {
      businessName: "Pure Marketing",
      phone: "647-951-2786",
      email: "info@puremarketing.ca",
      website: "puremarketing.ca",
      city: "Hamilton",
    },
    // Unit structure only. Every rate starts at 0: these are not guessed
    // prices. Enter real rates in Settings > Pricing Rates.
    pricing: [
      { service: "Lead Generation", unitLabel: "month" },
      { service: "Google Ads", unitLabel: "month" },
      { service: "Meta Ads", unitLabel: "month" },
      { service: "Local SEO & Google Maps", unitLabel: "month" },
      { service: "Website / Landing Page", unitLabel: "page" },
      { service: "Social Media Management", unitLabel: "month" },
      { service: "AI Receptionist", unitLabel: "month" },
      { service: "AI Automation", unitLabel: "project" },
      { service: "Strategy Consultation", unitLabel: "hour" },
    ],
  },
  {
    slug: "northshot-media",
    name: "Northshot Media",
    settings: {
      businessName: "Northshot Media",
      phone: "647-951-2786",
      website: "northshotmedia.ca",
      city: "Hamilton",
    },
    pricing: [
      { service: "Restaurant Video Shoot", unitLabel: "shoot" },
      { service: "Instagram & Facebook Reels", unitLabel: "reel" },
      { service: "Food Photography", unitLabel: "photo" },
      { service: "Monthly Content Package", unitLabel: "month" },
      { service: "Promo / Ad Video", unitLabel: "video" },
      { service: "Video Editing", unitLabel: "hour" },
    ],
  },
];

async function main() {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_INITIAL_PASSWORD;

  if (!email || !password) {
    throw new Error(
      "ADMIN_EMAIL and ADMIN_INITIAL_PASSWORD must be set in your environment (.env) before seeding."
    );
  }
  if (password.length < 8) {
    throw new Error("ADMIN_INITIAL_PASSWORD must be at least 8 characters.");
  }

  const normalizedEmail = email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    // Never reset a password that may have been changed in Settings.
    console.log(`Owner account already exists: ${existing.email}`);
  } else {
    const user = await prisma.user.create({
      data: {
        name: "Owner",
        email: normalizedEmail,
        passwordHash: await bcrypt.hash(password, 12),
        role: "OWNER",
      },
    });
    console.log(`Owner account created: ${user.email}`);
  }

  for (const b of BUSINESSES) {
    const business = await prisma.business.upsert({
      where: { slug: b.slug },
      update: {},
      create: { slug: b.slug, name: b.name },
    });
    await prisma.businessSettings.upsert({
      where: { businessId: business.id },
      update: {},
      create: { businessId: business.id, ...b.settings },
    });
    for (const rate of b.pricing) {
      await prisma.pricingRate.upsert({
        where: { businessId_service: { businessId: business.id, service: rate.service } },
        update: {},
        create: { ...rate, businessId: business.id },
      });
    }
    console.log(`Business ready: ${b.name} (${b.pricing.length} services)`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
