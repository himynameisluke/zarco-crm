#!/usr/bin/env node
// Local stand-in for Supabase Auth (GoTrue), for development and browser tests
// only. It speaks the handful of endpoints the app calls through
// @supabase/ssr and keeps users in auth.users of the local database, so the
// whole CRM runs without a Supabase project.
//
//   DATABASE_URL=postgresql://... node scripts/dev/auth-server.mjs [port]
//
// It refuses to start against anything but a database on this machine.
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const host = new URL(url).hostname;
if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
  throw new Error(`Refusing to run the development auth server against ${host}`);
}

const port = Number(process.argv[2] ?? process.env.AUTH_PORT ?? 54321);
const secret = process.env.DEV_JWT_SECRET ?? "local-development-only";
const sql = postgres(url, { max: 4, onnotice: () => {} });
const refreshTokens = new Map(); // token -> user id; lost on restart by design

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const sign = (body) => createHmac("sha256", secret).update(body).digest("base64url");

function mintJwt(user) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({
    sub: user.id,
    email: user.email,
    role: "authenticated",
    aud: "authenticated",
    iat: now,
    exp: now + 3600,
    session_id: randomUUID(),
  })}`;
  return `${body}.${sign(body)}`;
}

function readJwt(header) {
  const token = header?.replace(/^Bearer\s+/i, "") ?? "";
  const [head, payload, signature] = token.split(".");
  if (!signature || sign(`${head}.${payload}`) !== signature) return null;
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  return claims.exp > Date.now() / 1000 ? claims : null;
}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

function checkPassword(password, stored) {
  const [salt, hash] = (stored ?? "").split(":");
  if (!hash) return false;
  return timingSafeEqual(Buffer.from(hash, "hex"), scryptSync(password, salt, 32));
}

const publicUser = (user) => ({
  id: user.id,
  aud: "authenticated",
  role: "authenticated",
  email: user.email,
  email_confirmed_at: user.created_at,
  confirmed_at: user.created_at,
  created_at: user.created_at,
  updated_at: user.created_at,
  app_metadata: { provider: "email", providers: ["email"] },
  user_metadata: {},
  identities: [],
});

function session(user) {
  const refresh = randomBytes(24).toString("base64url");
  refreshTokens.set(refresh, user.id);
  return {
    access_token: mintJwt(user),
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: refresh,
    user: publicUser(user),
  };
}

const byId = (id) => sql`select * from auth.users where id = ${id}`.then((r) => r[0]);
const byEmail = (email) =>
  sql`select * from auth.users where lower(email) = ${String(email).toLowerCase()}`.then((r) => r[0]);

async function handle(req, body) {
  const { pathname, searchParams } = new URL(req.url, "http://local");
  const path = pathname.replace(/^\/auth\/v1/, "");

  if (path === "/health") return [200, { ok: true }];

  if (path === "/signup" && req.method === "POST") {
    if (await byEmail(body.email)) {
      return [422, { code: "user_already_exists", msg: "User already registered" }];
    }
    const [user] = await sql`
      insert into auth.users (id, email, encrypted_password)
      values (${randomUUID()}, ${String(body.email).toLowerCase()}, ${hashPassword(body.password)})
      returning *`;
    return [200, session(user)];
  }

  if (path === "/token" && req.method === "POST") {
    const grant = searchParams.get("grant_type");
    if (grant === "password") {
      const user = await byEmail(body.email);
      if (!user || !checkPassword(body.password, user.encrypted_password)) {
        return [400, { code: "invalid_credentials", msg: "Invalid login credentials" }];
      }
      return [200, session(user)];
    }
    if (grant === "refresh_token") {
      const id = refreshTokens.get(body.refresh_token);
      const user = id && (await byId(id));
      if (!user) return [400, { code: "refresh_token_not_found", msg: "Invalid Refresh Token" }];
      return [200, session(user)];
    }
    return [400, { msg: `Unsupported grant ${grant}` }];
  }

  const claims = readJwt(req.headers.authorization);
  if (!claims) return [401, { code: "no_authorization", msg: "Invalid or expired token" }];
  const user = await byId(claims.sub);
  if (!user) return [403, { code: "user_not_found", msg: "User not found" }];

  if (path === "/user" && req.method === "GET") return [200, publicUser(user)];
  if (path === "/user" && req.method === "PUT") {
    if (body.password) {
      await sql`update auth.users set encrypted_password = ${hashPassword(body.password)} where id = ${user.id}`;
    }
    return [200, publicUser(await byId(user.id))];
  }
  if (path === "/logout") return [204, null];
  return [404, { msg: `No such endpoint: ${req.method} ${path}` }];
}

createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", async () => {
    try {
      const [status, payload] = await handle(req, raw ? JSON.parse(raw) : {});
      res.writeHead(status, { "content-type": "application/json" });
      res.end(payload === null ? undefined : JSON.stringify(payload));
    } catch (error) {
      console.error(error);
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ msg: "Development auth server error" }));
    }
  });
}).listen(port, "127.0.0.1", () => console.log(`Development auth server on http://127.0.0.1:${port}`));
