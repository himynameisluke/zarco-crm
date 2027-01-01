# Putting the CRM live

It runs on Vercel, with a Supabase project for the database and for signing in. `crm.example.com` below stands for your own address.

## 1. Vercel

1. At <https://vercel.com/new>, import the GitHub repository. Leave the build settings as they are, and do not deploy yet.
2. Under Environment Variables, add everything in the "Needed to run" part of [`.env.example`](../.env.example), which says what each one is for.
3. Deploy. Pushing to `main` deploys again from then on, and other branches get a preview of their own.

## 2. The address

1. In Vercel, Settings, Domains, add the address and create the DNS record it shows you.
2. Set `APP_URL` to that address. Links in emails use it, and assistants are told to connect there, so anything connected at another address has to be connected again.

## 3. Supabase

1. **Authentication, URL Configuration:** set the Site URL to your address, and add `https://crm.example.com/auth/callback` to the redirect URLs. Password emails need it.
2. **Authentication, Sign In / Providers:** keep Email on, and switch **Allow new users to sign up** off. People join by invite, and the CRM makes their account.
3. **Project settings, API keys:** copy the service role key into Vercel as `SUPABASE_SERVICE_ROLE_KEY`. Without it, an invite works only for somebody who already has an account. Keep it secret: it can do anything to the project.

On a new project, add the first person in Authentication, Users. They sign in, name the workspace, and invite the others from Settings, Team.

## 4. Check it

- Your address sends you to the sign-in page, and your password lets you in.
- "Forgot your password?" sends an email, and the link in it opens the page for a new one. It works in the browser that asked for it.
- Settings, Team: invite somebody and open the link in a private window.
- Settings, History: the background jobs have run in the last few minutes. If not, check `CRON_SECRET`.
- Settings, AI access: the address shown is yours.

## 5. Connect the services

An owner or admin does this in Settings, Connections, where each card lists its own steps. The CRM works without any of them; each one adds a part.

| Service | What it adds | What you need |
| --- | --- | --- |
| Microsoft 365 | Your email and calendar in the CRM, open and click tracking, sequences, quotes sent by email | An administrator to register an app at entra.microsoft.com. Then each person connects their own mailbox |
| Licensing portal | Licences, usage, alerts and invoices beside each customer | A key from the portal. Ask for one that can only read: the CRM never changes anything there |
| Resend | Campaigns to mailing lists | A key with full access, and your domain verified in Resend. Then press "Set up reports" on the card |
| Companies House | Company numbers, addresses and status | A free live API key from developer.company-information.service.gov.uk |

Then, in Settings, Workspace, fill in the company's legal name and registered address. They go at the foot of campaigns and on quotes, and campaigns cannot be sent without them.

Sequences go from the mailbox of whoever starts them, and stop when somebody answers. For a person with no mailbox connected they go through Resend, and then the CRM cannot see the answers. So connect the mailboxes of the people who use sequences.

Everybody in the workspace can read the email the CRM keeps, whichever mailbox it came from. Once connected, each person can list addresses and domains to keep private on the same page. Mail with those is never kept, and adding one takes out what came in before.

Connect services in your own workspace. A demo workspace, which an owner or admin can make from the account menu, is for one person, has nothing connected to it and sends nothing.

Microsoft client secrets run out after two years at most. Put the date in somebody's tasks.

Before you rely on email, connect one mailbox and try it with an address of your own: send, open, click, reply, and send one to an address that does not exist.

## Background jobs

Syncing mail, sending sequences and campaigns, copying licences and sending reminders all happen when something calls `/api/cron`, which should be every five minutes. `vercel.json` asks Vercel to do it.

Vercel's free Hobby plan allows one run a day, and **refuses to deploy** with the schedule as it is. On that plan, take `crons` out of `vercel.json` and have another scheduler call the address every five minutes with the header `Authorization: Bearer <CRON_SECRET>`.

## Database changes

`pnpm db:migrate` applies what is pending to the database in `DATABASE_URL`. Run it **before** you merge code that needs it, because merging to `main` deploys.

Migrations only add to what is there, so the version that is live keeps working while you do it.

## When something is wrong

- **500 on every page:** a variable is missing or wrong. In Vercel, open the deployment and read its function logs.
- **`Tenant or user not found`:** the user name in `DATABASE_URL` has to be `postgres.YOUR-PROJECT-REF`, not `postgres`.
- **The link in a password email opens the wrong site:** step 3.1.
