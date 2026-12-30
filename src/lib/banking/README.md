# Banking module (Plaid)

Self-contained so it can be copied into another app (e.g. Ironmark Exteriors).

| File | Role |
| --- | --- |
| `config.ts` | Reads Plaid settings from env vars. Nothing is hard-coded. |
| `plaid-client.ts` | Minimal typed `fetch` client for the Plaid endpoints used. |
| `crypto.ts` | AES-256-GCM encryption of access tokens at rest. |
| `access.ts` | Owner-only guard for pages and API routes. |
| `categorize.ts` | Pure rules: Plaid category to kind/usage/expense category/HST. |
| `transfers.ts` | Pairs opposite movements between your own accounts. |
| `matching.ts` | Links bank lines to manually recorded payments/expenses. |
| `sync.ts` | `/transactions/sync` loop, balances, pending-to-posted carry-over. |
| `webhook.ts` | Verifies the `Plaid-Verification` JWT on incoming webhooks. |
| `finance.ts` | Revenue, expenses, profit, cash flow and HST calculations. |
| `settings.ts` | HST / fiscal-year settings. |

App-specific pieces to adapt when porting: the `Business` relation, the
`Expense`/`Payment` models used by `matching.ts` and the approve route, and
the `ExpenseCategory` mapping in `categorize.ts`.

## Live, Test and CSV side by side

- Each `BankConnection.environment` is `production` (live), `sandbox` (test) or `manual` (CSV import).
- `PLAID_SECRET` belongs to `PLAID_ENV`; add `PLAID_SANDBOX_SECRET` to enable Test mode next to live.
- Test data never reaches real records: it is excluded from Finances and balances, never matched to payments or expenses, only paired with other test transfers, and approving a test expense creates no Expense.
- Live connections are counted in `FinanceSettings.liveConnectionsCreated` (every exchange, even if later removed) against `PLAID_TRIAL_LIMIT` (default 10). New live Link sessions are refused at the limit, Link closes before login when an already connected bank is picked, and "Edit accounts" (update mode) never uses a new connection.
- CSV import (`csv.ts` pure parser, `csv-import.ts` server) creates rows with ids `csv:<sha256(account|date|amount|description|occurrence)>`, so re-importing a statement adds only new lines.
- Tests: `npm test` (node:test via tsx) covers categorize, transfers, matching, HST and CSV parsing.
