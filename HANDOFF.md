# Handoff

Where the project stands. How things work is in [README.md](README.md), [docs/CONVENTIONS.md](docs/CONVENTIONS.md) and [docs/SETUP.md](docs/SETUP.md). Earlier handoffs are in this file's history.

## January 2027: the rebuild

Every page was rebuilt in the Zarco theme, on the same database and the same assistant tools. New: email and calendar from Microsoft 365, open and click tracking, sequences, mailing lists and campaigns, licences and invoices from the licensing portal, company look-up, import, merge, custom fields, invites, roles, history, reports and search.

Before it goes live: apply migrations 0009 and 0010, add the new environment variables, then merge. [docs/SETUP.md](docs/SETUP.md) has the steps.

## Left out on purpose

- **Financing platforms.** Invoices come from the licensing portal for now. Another source would fill the same `invoices` table: see `src/lib/licensing/sync.ts` for the pattern.
- **Attachments** on emails written in the CRM, and files on records.
- **Automations** ("when this happens, do that") beyond sequences, reminders and renewals.
- **Gmail.** Zarco's mail is on Microsoft 365, and `src/lib/microsoft/` is the only mailbox provider.

## Not yet tried against the real thing

Microsoft 365, Resend, Companies House and the licensing portal were all tested with stand-ins that copy their documented behaviour. Check each one with a small test when it is first connected.
