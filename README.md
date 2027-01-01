# Zarco CRM

The CRM Zarco runs on: companies, contacts, deals, quotes, projects, renewals, email with open and click tracking, mailing lists, and licences and invoices from the licensing portal. For internal use by the team.

- **Setting it up, or moving it**: [docs/SETUP.md](docs/SETUP.md)
- **Changing the code**: [docs/CONVENTIONS.md](docs/CONVENTIONS.md)
- **Connecting Claude or another assistant**: [docs/MCP.md](docs/MCP.md)

Built with Next.js 16, React 19, Tailwind 4, Drizzle and Postgres. Supabase provides the database and sign-in, and Vercel hosts it. Pushing to `main` deploys.

## Running it on your computer

You need Node 22, pnpm and Postgres 16. Nothing else: a small stand-in replaces Supabase sign-in, and the data is made up.

```bash
pnpm install
```

```bash
DATABASE_URL=postgresql://localhost:5432/crm_dev scripts/dev/setup.sh
```

Put this in `.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=local
DATABASE_URL=postgresql://localhost:5432/crm_dev
APP_URL=http://localhost:3000
APP_ENCRYPTION_KEY=   # openssl rand -base64 32
CRON_SECRET=local
```

Fill the database, then start the sign-in server and the app in two terminals:

```bash
node --env-file=.env.local scripts/dev/seed.mjs
```

```bash
node --env-file=.env.local scripts/dev/auth-server.mjs
```

```bash
pnpm dev
```

Sign in at <http://localhost:3000> as `alex@zarco.test` (owner), `sam@zarco.test` (admin) or `priya@zarco.test` (member), with the password `password123`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Runs the app |
| `pnpm test` | Runs the unit tests |
| `pnpm lint` | Checks the code style |
| `pnpm exec tsc --noEmit` | Checks the types |
| `pnpm build` | Makes the production build |
| `pnpm db:generate` | Writes a migration from changes to the schema |
| `pnpm db:migrate` | Applies migrations to the database in `.env.local` |

## Where things are

```
src/app/(app)/     the pages, one folder per area
src/app/q/         the quote page clients see
src/app/t/         open and click tracking
src/app/api/       scheduled jobs and webhooks
src/app/mcp/       the endpoint assistants connect to
src/components/    one folder per area, and kit/ for what they share
src/lib/           the logic, one folder per area
src/lib/db/        the schema
drizzle/           migrations
scripts/dev/       the local database, sign-in server and sample data
```
