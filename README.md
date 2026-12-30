# Pure Marketing App

Private internal app for running **Pure Marketing** and **Northshot Media** from one login. Lives at `app.puremarketing.ca`.

It covers clients, leads, projects, a quote estimator, a calendar, invoices (with PDFs), expenses (with receipt photos), marketing spend, reports, and settings. A tab bar switches between the two businesses or shows both together. Each business keeps its own clients, expenses, settings and pricing, so revenue never mixes.

## Stack

Next.js 16, Prisma with Postgres, NextAuth (email and password), and Vercel Blob for receipt photos.

## Run it locally

1. `npm install`
2. Copy `.env.example` to `.env` and fill in the values.
3. `npm run db:push`, then `npm run db:seed` to create the owner login and both businesses.
4. `npm run dev`, then open http://localhost:3000

## Environment variables

| Name | What it is |
| --- | --- |
| `DATABASE_URL` | Postgres connection string |
| `AUTH_SECRET` | Random secret for signing sessions |
| `ADMIN_EMAIL` | Owner login email, used by the seed |
| `ADMIN_INITIAL_PASSWORD` | Owner's first password, used by the seed only when the account doesn't exist yet. Change it in Settings after first login. |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob token for receipt uploads (set automatically when a Blob store is connected) |

## Adding a service

Edit the lists in `src/lib/businesses.ts` (per business) and `src/lib/leads.ts` (the combined list used in filters). Prices are entered in the app under Settings, never in code.
