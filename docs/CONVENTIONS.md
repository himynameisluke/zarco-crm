# How this code is written

Read this before changing anything. It is short because the details are in the files it names.

## Who uses it

Three people at Zarco, all day, on a laptop and sometimes a phone. They are busy and did not read a manual. A page should answer "what needs me?" before "what is there?".

## Rules that protect data

1. **Filter by workspace, always.** The app connects to Postgres as its owner, so row-level security does not help. Every query has `eq(table.workspaceId, workspace.id)`. Every id that arrives from a form, a URL or an MCP call is checked with `entityInWorkspace` (`lib/mcp/scope.ts`) or a workspace-scoped query before it is saved.
2. **Every page, action and route checks who is asking.** Pages and server actions call `requireCurrentWorkspace()` (and `requireUser()` if they need the person). Do not rely on the layout: it renders in parallel. Route handlers use `getCurrentWorkspace()` and return 401. Admin-only things use `requireWorkspaceAdmin()`.
3. **Ids from a URL** go through `idParam()` (`lib/ids.ts`), which gives a 404 and not a 500.
4. **Edits must not undo a colleague's.** Edit forms send `formVersion(updatedAt)`, and the update uses `unchangedSince()` (`lib/forms.ts`). Changes of status put the expected old status in the `WHERE` and stop when no row comes back. Never read, decide, then write blindly.
5. **Related writes share one transaction**: a record and its timeline entry, a delete and its clean-up. `deleteSubjectRows()` removes the timeline and tasks of a deleted record, since no foreign key does. The confirm dialog says what will go.
6. **Record deletes, sends and access changes** with `audit()` (`lib/audit.ts`), with the old row in `before`.
7. **Secrets** are encrypted (`lib/crypto/secrets.ts`, `lib/integrations/store.ts`), never logged, and never passed to a client component.
8. **HTML from outside** goes through `sanitizeIncoming` and a sandboxed iframe. Addresses typed by a person go through `urlField`.

## Rules that keep figures right

- Money is integer pence. Show it with `formatMoney` (pence when there are any), or `formatMoneyExact` in a column that adds up. Read it from forms with `moneyField`.
- Dates are UK dates: use `lib/dates/business.ts`. `new Date("2027-07-15T09:00")` is an hour out in summer.
- Change a deal's stage only through `lib/deals/stage.ts`. Weights are in `lib/deals/weights.ts`.
- Quote numbers come from `nextQuoteNumber`, and totals from `lib/quotes/totals.ts`.
- One figure, one function. If two pages show "pipeline", they call the same code.
- Never join two one-to-many tables and `sum()`. Use a subquery for each figure.
- If a list is cut short, say so, or page it with `<Pagination>`.

## Structure

- `app/(app)/<area>/page.tsx` loads data and lays out the page. Server components by default.
- `app/(app)/<area>/actions.ts` holds server actions. They return `FormState` (`lib/forms.ts`) or redirect.
- `lib/<area>/` holds queries and logic. Work out figures in pure functions with tests beside them, and keep database calls in a thin layer round them.
- `components/<area>/` holds the components for one area, and `components/kit/` the shared ones. Look in the kit first.
- Background work is a `Job` in `lib/jobs/registry.ts`, run by `/api/cron`. A job can die between any two lines and must be safe to run again.
- MCP tools in `lib/mcp/` are used by other assistants. Add to them, but do not rename or change what exists.

Migrations: edit the schema, run `pnpm db:generate`, read the SQL. A new table needs `ENABLE ROW LEVEL SECURITY` added by hand; a test checks for it.

## Forms

Use `useActionForm` (keeps what was typed when there is an error), `Field`, `FormError` and `SubmitButton`. Parse with `schema.safeParse(formValues(formData))` and the field types in `lib/forms.ts`: a control that is not on the page then comes through as missing, not null. Use `EntityPicker` to choose a record and `Select` for a fixed list.

- `<form {...form.props}>` also asks before somebody leaves with something typed and not saved. A hidden control that only steers the form gets `data-unsaved="ignore"`. A menu that is on every page calls `mayLeave()` (`components/kit/unsaved.ts`) before `router.push`.
- `Field` ties the hint or the error to its box, and a save that is refused goes to the first box with one. Give it `optional` when the box can be left empty.
- Cancel, then the button that saves, on the right. Boxes most people leave empty go under `MoreDetails`.

## Look

The Zarco sunflower theme. Tokens and recipes are in `app/globals.css`.

- Sky behind, white panels, brown words, blue links.
- **Petal yellow marks the one next action on a page** (`btn btn-primary`), plus the current item and keyboard focus. Two yellow buttons on a page is a mistake.
- Use Tailwind classes with the token names (`text-ink-3`, `bg-sunken`, `border-line`), not inline styles or hex values.
- `t-display` (Corben) is for page titles and nothing else. `t-num` for figures in columns. Monospace for code and keys only.
- Status is a `Pill` with a word in it, never yellow. Colour never carries the meaning alone. One kind of status has one list of words and colours, used everywhere.
- Every page: `<Topbar crumbs actions>` then `<Page>`. Every list: filters in the URL, an empty state that says what to do next, and a phone layout without sideways page scroll.
- Anything that deletes, sends or cannot be undone uses `ConfirmButton`. When the action is itself a kind of cancelling, say what the other button does with `cancelLabel`: "Keep sending".
- Windows and side panels are the kit's (`components/ui/dialog.tsx`, `sheet.tsx`), never a native `<dialog>`: the browser puts that above every menu, picker and message, out of reach.
- Targets are at least 40px on touch: `pointer-coarse:h-10` and the other `-10` sizes are exactly that. Everything works by keyboard. Icon-only buttons have `aria-label`.
- No control that does nothing. If it is not built, it is not there.

## Words

UK English, plain and short. Sentence case. Say what happened and what to do: "That is not an email address", not "Invalid input". Call an organisation a **company** on screen. Buttons say what they do: "Delete company", not "Confirm". No exclamation marks.

Code comments say why, not what, in the same plain English.

## Running it locally

`scripts/dev/setup.sh` makes a database, `scripts/dev/seed.mjs` fills it, and `scripts/dev/auth-server.mjs` stands in for Supabase Auth. Sign in as `alex@zarco.test`, `sam@zarco.test` or `priya@zarco.test` with `password123`.

Before you commit: `pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm test`, and use the page in a browser at 1440px and 390px.

After adding a page, a route or a server action, run `node --env-file=.env.local scripts/dev/check-access.mjs http://localhost:3000`. It asks for everything in `src/app` with no session, from another workspace and as a member, and says what answered that should not have.
