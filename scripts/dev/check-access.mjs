#!/usr/bin/env node
// Asks for every page and route in src/app as somebody who should not see it,
// and fails if any of them answers with our data. Routes are found by reading
// the folders, so a new one is checked without anybody having to remember.
//
//   node --env-file=.env.local scripts/dev/check-access.mjs http://localhost:3000
//
// Needs the app and the auth server running on a LOCAL database filled by
// scripts/dev/seed.mjs. Adds a stranger and two marked rows, and removes them
// again at the end.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { fileURLToPath } from "node:url";

import { createServerClient } from "@supabase/ssr";
import postgres from "postgres";

// Open to people with no account, each for a reason. Anything else has to send
// a visitor to the sign-in page or refuse them.
const OPEN = {
  "/login": "signing in",
  "/forgot": "asking for a new password",
  "/reset": "choosing a new password; needs the signed cookie from the link",
  "/welcome": "says what to do when you have no workspace",
  "/join/[token]": "accepting an invite; the token is the key",
  "/auth/callback": "where the link in a password email lands",
  "/oauth/register": "how an assistant introduces itself",
  "/oauth/token": "swaps a code for a token",
  "/oauth/revoke": "ends a token",
  "/well-known/oauth-authorization-server": "addresses only",
  "/well-known/oauth-protected-resource": "addresses only",
  "/mcp": "checks an access token instead of a session",
  "/q/[token]": "a client reading their quote; the token is the key",
  "/q/[token]/pdf": "the same quote as a PDF",
  "/unsubscribe/[token]": "opting out of email; the token is the key",
  "/api/unsubscribe/[token]": "opting out from the mail app's own button",
  "/t/o/[token]": "records that an email was opened",
  "/t/c/[token]": "records a click, then goes to the link",
  "/api/cron": "checks a shared secret instead of a session",
  "/api/webhooks/resend": "checks the sender's signature instead of a session",
};

/** Server actions anybody may call, because they come before there is a session. */
const OPEN_ACTIONS = new Set([
  "signIn", "signOut", "signOutAndReturn", "sendResetLink", "resetPassword", "joinTeam", "createAccountAndJoin",
  "recordQuoteView", "acceptQuote", "declineQuote",
]);
const GUARDS = ["requireUser", "requireCurrentWorkspace", "requireWorkspaceAdmin", "getCurrentWorkspace", "getSessionUser"];

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const app = join(root, "src/app");
const url = process.env.DATABASE_URL ?? "";
if (![url, base].every((u) => ["localhost", "127.0.0.1"].includes(URL.canParse(u) ? new URL(u).hostname : ""))) {
  throw new Error("Refusing to run against anything that is not on this machine");
}
const sql = postgres(url, { max: 4, onnotice: () => {} });

let failures = 0;
const fail = (what) => {
  failures++;
  console.log(`FAIL  ${what}`);
};

// --- What is there ---------------------------------------------------------

function filesIn(folder, wanted) {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((f) => f.isFile() && wanted(f.name))
    .map((f) => join(f.parentPath, f.name));
}

const routes = filesIn(app, (name) => /^(page\.tsx|route\.tsx?)$/.test(name))
  .map((file) => {
    const path = `/${relative(app, dirname(file))}`.replace(/\/\([^/]+\)/g, "").replace(/^\/$/, "") || "/";
    const source = readFileSync(file, "utf8");
    const methods = file.endsWith("page.tsx")
      ? ["GET"]
      : ["GET", "POST", "PUT", "PATCH", "DELETE"].filter((m) =>
          new RegExp(`export[^;{]*\\b${m}\\b|export \\{[^}]*\\b${m}\\b`).test(source),
        );
    return { path, methods, isOpen: path in OPEN };
  })
  .sort((a, b) => a.path.localeCompare(b.path));

/** Every function in `src`, with its text and whether the browser can call it. */
function functionsIn(file) {
  const source = readFileSync(file, "utf8");
  const isActions = /^["']use server["']/.test(source.trimStart());
  return [...source.matchAll(/^(export )?(?:async function (\w+)|const (\w+) = (?:cache\()?async)[^]*?^\}/gm)].map(
    ([text, exported, a, b]) => ({ file, text, name: a ?? b, isAction: isActions && Boolean(exported) }),
  );
}

/** Server actions that never ask who is calling, in themselves or in anything they call. */
function checkActions() {
  const functions = filesIn(join(root, "src"), (name) => /(?<!\.test)\.tsx?$/.test(name)).flatMap(functionsIn);
  const guards = new Set(GUARDS);
  const calls = (f) => [...f.text.matchAll(/\b(\w+)\(/g)].some(([, name]) => name !== f.name && guards.has(name));
  for (let before = 0; before !== guards.size; ) {
    before = guards.size;
    for (const f of functions) if (calls(f)) guards.add(f.name);
  }
  const actions = functions.filter((f) => f.isAction);
  for (const f of actions) {
    if (!calls(f) && !OPEN_ACTIONS.has(f.name)) fail(`${relative(root, f.file)}: ${f.name}() can be called by anybody`);
  }
  console.log(`${actions.length} server actions`);
}

// --- Who is asking ---------------------------------------------------------

async function signIn(email) {
  const jar = new Map();
  const client = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (all) => all.forEach(({ name, value }) => jar.set(name, value)),
    },
  });
  const { error } = await client.auth.signInWithPassword({ email, password: "password123" });
  if (error) throw new Error(`Could not sign in as ${email}: ${error.message}`);
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function ask(path, { cookie, method = "GET", rsc = false } = {}) {
  const request = () => ({
    method,
    redirect: "manual",
    headers: { ...(cookie ? { cookie } : {}), ...(rsc ? { RSC: "1" } : {}) },
    signal: AbortSignal.timeout(180_000),
  });
  let response = await fetch(base + path, request());
  // Next.js first sends a request for the page's data to an address of its own.
  const own = response.headers.get("location");
  if (rsc && own?.includes("_rsc")) response = await fetch(new URL(own, base), request());
  return { status: response.status, to: response.headers.get("location") ?? "", body: await response.text() };
}

// --- Words that give it away -----------------------------------------------

const [home] = await sql`
  select w.id from workspaces w
  join workspace_members m on m.workspace_id = w.id
  join auth.users u on u.id = m.user_id
  where u.email = 'alex@zarco.test'`;
if (!home) throw new Error("Run scripts/dev/seed.mjs first");

const words = (
  await sql`
    select name as word from organizations where workspace_id = ${home.id}
    union select email from contacts where workspace_id = ${home.id}
    union select name from deals where workspace_id = ${home.id}
    union select name from projects where workspace_id = ${home.id}
    union select name from contracts where workspace_id = ${home.id}
    union select number from invoices where workspace_id = ${home.id}
    union select name from email_campaigns where workspace_id = ${home.id}
    union select title from tasks where workspace_id = ${home.id}`
)
  .map((r) => r.word)
  .filter((w) => w && w.length > 5);
const leak = (body) => words.find((w) => body.includes(w) || body.includes(w.replaceAll("&", "&amp;")));

/** One id from every table that has one, the likeliest for this part of an address first. */
const ids = [];
for (const { table_name: table } of await sql`
  select table_name from information_schema.columns
  where table_schema = 'public' and column_name in ('id', 'workspace_id')
  group by table_name having count(*) = 2`) {
  const [row] = await sql`select id from ${sql(table)} where workspace_id = ${home.id} limit 1`;
  if (row) ids.push({ table, id: row.id });
}
const likeness = (table, hint) => (table.includes(hint) ? 2 : table.includes(hint.slice(0, 4)) ? 1 : 0);
function candidates(hint) {
  return [...ids].sort((a, b) => likeness(b.table, hint) - likeness(a.table, hint)).map((r) => r.id);
}

/**
 * Whether a record was found. 502 is a file that is kept in somebody's mailbox:
 * we know which one, and Microsoft is not there to hand it over.
 */
const isFound = (status) => status === 200 || status === 502;

/** An address the owner can open, so that a refusal to anybody else means something. */
async function realAddress(path, owner) {
  const parts = path.split("/");
  const slots = parts.flatMap((part, i) => (part.startsWith("[") ? [i] : []));
  if (slots.length === 0) return path;
  const hintFor = (i) => {
    const own = parts[i].replace(/[[\]]|Id/g, "").toLowerCase();
    return own && own !== "id" ? own : parts[i - 1].replace(/s$/, "");
  };
  const options = slots.map((i) => candidates(hintFor(i)).slice(0, slots.length === 1 ? undefined : 5));
  const combinations = options.reduce((all, some) => all.flatMap((c) => some.map((id) => [...c, id])), [[]]);
  for (const combination of combinations) {
    const address = parts.map((part, i) => (slots.includes(i) ? combination[slots.indexOf(i)] : part)).join("/");
    if (isFound((await ask(address, { cookie: owner })).status)) return address;
  }
  return null;
}

// --- The rows this adds ----------------------------------------------------

const stranger = { id: randomUUID(), email: `stranger-${randomBytes(3).toString("hex")}@example.com` };
const strangerWorkspace = randomUUID();
const ADMINS_ONLY = `for-admins-${randomBytes(4).toString("hex")}`;

async function addRows() {
  const salt = randomBytes(16).toString("hex");
  const password = `${salt}:${scryptSync("password123", salt, 32).toString("hex")}`;
  await sql`insert into auth.users ${sql({ ...stranger, encrypted_password: password })}`;
  await sql`insert into workspaces ${sql({ id: strangerWorkspace, name: "Somewhere else", slug: `else-${stranger.id}`, type: "real", owner_id: stranger.id })}`;
  await sql`insert into workspace_members ${sql({ workspace_id: strangerWorkspace, user_id: stranger.id, role: "owner" })}`;
  await sql`insert into audit_log ${sql({ workspace_id: home.id, via: "web", action: "test", summary: ADMINS_ONLY, created_at: new Date(Date.now() + 1000) })}`;
  await sql`insert into workspace_invites ${sql({ workspace_id: home.id, email: `${ADMINS_ONLY}@example.com`, role: "member", token_hash: ADMINS_ONLY, expires_at: new Date(Date.now() + 86_400_000) })}`;
}

async function removeRows() {
  await sql`delete from workspace_invites where token_hash = ${ADMINS_ONLY}`;
  await sql`delete from audit_log where summary = ${ADMINS_ONLY}`;
  await sql`delete from workspace_members where workspace_id = ${strangerWorkspace}`;
  await sql`delete from workspaces where id = ${strangerWorkspace}`;
  await sql`delete from auth.users where id = ${stranger.id}`;
}

// --- Asking ----------------------------------------------------------------

/** An address of the right shape with an id that cannot exist, and one that is not an id at all. */
const wrongAddresses = (path) =>
  path.includes("[") ? [randomUUID(), "abc"].map((id) => path.replace(/\[\w+\]/g, id)) : [path];
const isNotFound = ({ status, body }) => status === 404 || body.includes("NEXT_HTTP_ERROR_FALLBACK;404");

async function checkOpen({ path, methods }) {
  for (const method of methods) {
    for (const address of wrongAddresses(path)) {
      const answer = await ask(address, { method });
      if (answer.status >= 500) fail(`${method} ${address} with no session: ${answer.status}`);
      if (leak(answer.body)) fail(`${method} ${path} with no session shows “${leak(answer.body)}”`);
    }
  }
}

async function checkProtected({ path, methods }, { owner, member, other }) {
  const address = await realAddress(path, owner);
  if (!address) {
    fail(`${path}: no seeded record opens this page, so nothing was proved`);
    return { adminsOnly: false };
  }
  for (const method of methods) {
    for (const rsc of [false, true]) {
      const answer = await ask(address, { method, rsc });
      const isRefused = [401, 403, 404, 405].includes(answer.status);
      // Asked for a page's data, Next.js answers 200 with the redirect inside.
      const to = rsc ? (/NEXT_REDIRECT;\w+;([^;]+)/.exec(answer.body)?.[1] ?? answer.to) : answer.to;
      const isSentToSignIn = Boolean(to) && new URL(to, base).pathname === "/login";
      if (!isRefused && !isSentToSignIn) fail(`${method} ${path} with no session${rsc ? " (RSC)" : ""}: ${answer.status} ${to}`);
      if (leak(answer.body)) fail(`${method} ${path} with no session${rsc ? " (RSC)" : ""} shows “${leak(answer.body)}”`);
    }
    const answer = await ask(address, { method, cookie: other });
    if (answer.status >= 500) fail(`${method} ${path} from another workspace: ${answer.status}`);
    if (leak(answer.body)) fail(`${method} ${path} from another workspace shows “${leak(answer.body)}”`);
    if (path.includes("[") && isFound(answer.status) && !isNotFound(answer)) {
      fail(`${method} ${path} opens for another workspace`);
    }
  }
  if (path.includes("[")) {
    for (const wrong of wrongAddresses(path)) {
      const answer = await ask(wrong, { cookie: owner });
      if (!isNotFound(answer)) fail(`GET ${wrong} should be a 404, not ${answer.status}`);
    }
  }
  const asMember = await ask(address, { cookie: member });
  if (asMember.status >= 500 && !isFound(asMember.status)) fail(`GET ${path} as a member: ${asMember.status}`);
  if (asMember.body.includes(ADMINS_ONLY)) fail(`${path} shows a member what only admins may see`);
  return { adminsOnly: (await ask(address, { cookie: owner })).body.includes(ADMINS_ONLY) };
}

try {
  checkActions();
  await addRows();
  const who = {
    owner: await signIn("alex@zarco.test"),
    member: await signIn("priya@zarco.test"),
    other: await signIn(stranger.email),
  };
  const forAdmins = [];
  for (const route of routes) {
    if (route.isOpen) await checkOpen(route);
    else if ((await checkProtected(route, who)).adminsOnly) forAdmins.push(route.path);
  }
  console.log(`${routes.length} routes, ${routes.filter((r) => r.isOpen).length} of them open on purpose`);
  console.log(`Shown to admins and not to members: ${forAdmins.join(", ") || "nothing"}`);
  if (forAdmins.length === 0) fail("no page showed an admin the marked rows, so nothing was proved about members");
} finally {
  await removeRows();
  await sql.end();
}
console.log(failures ? `${failures} problems` : "No problems");
process.exitCode = failures ? 1 : 0;
