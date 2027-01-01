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

## Database changes

`pnpm db:migrate` applies what is pending to the database in `DATABASE_URL`. Run it before deploying code that needs it.

## When something is wrong

- **500 on every page:** a variable is missing or wrong. In Vercel, open the deployment and read its function logs.
- **`Tenant or user not found`:** the user name in `DATABASE_URL` has to be `postgres.YOUR-PROJECT-REF`, not `postgres`.
- **The link in a password email opens the wrong site:** step 3.1.
