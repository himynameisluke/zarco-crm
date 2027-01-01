import type { EmailAddress } from "@/lib/db/schema";
import type { SendResult } from "@/lib/email/transport";

// What we use of Resend's HTTP API (https://resend.com/docs/api-reference).

const baseUrl = () => (process.env.RESEND_API_URL || "https://api.resend.com").replace(/\/+$/, "");
const TIMEOUT_MS = 10_000;

export type ResendReply = {
  status: number;
  headers: Headers;
  /** Parsed JSON, or {} if the answer was not JSON. */
  body: Record<string, unknown>;
};

/** One request. Throws if there was no answer at all. */
export async function resendRequest(
  apiKey: string,
  method: "GET" | "POST",
  path: string,
  { body, headers }: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<ResendReply> {
  const response = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${apiKey}`,
      "user-agent": "zarco-crm",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  const parsed: unknown = await response.json().catch(() => ({}));
  return {
    status: response.status,
    headers: response.headers,
    body: parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {},
  };
}

const errorName = (reply: ResendReply) => String(reply.body.name ?? "");
const errorMessage = (reply: ResendReply) => String(reply.body.message ?? `Resend answered with error ${reply.status}`);

/** What an answer to "send this" means for the email, and for the ones after it. */
export function readSendReply(reply: ResendReply, now: Date = new Date()): SendResult {
  if (reply.status >= 200 && reply.status < 300) {
    return { ok: true, providerMessageId: typeof reply.body.id === "string" ? reply.body.id : undefined };
  }
  const name = errorName(reply);
  const message = errorMessage(reply);

  // The key was used for an email that went, and something small has changed
  // since, such as our address in the footer. It has gone: do not send another.
  if (name === "invalid_idempotent_request") return { ok: true };
  if (name === "concurrent_idempotent_requests" || reply.status >= 500) {
    return { ok: false, error: `Resend is having trouble: ${message}`, retryable: true };
  }
  if (name === "daily_quota_exceeded") {
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return {
      ok: false,
      error: "Today's limit on your Resend plan is used up. Sending carries on after midnight.",
      retryable: true,
      blocked: "limit",
      retryAfterMs: midnight - now.getTime(),
    };
  }
  if (name === "monthly_quota_exceeded") {
    return {
      ok: false,
      error: "This month's limit on your Resend plan is used up. Upgrade the plan, or wait for next month.",
      retryable: true,
      blocked: "account",
    };
  }
  if (reply.status === 429) {
    const seconds = Number(reply.headers.get("retry-after"));
    return {
      ok: false,
      error: "Resend asked us to slow down",
      retryable: true,
      blocked: "limit",
      retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 1000,
    };
  }
  if (reply.status === 401 || reply.status === 403 || /api key/i.test(message)) {
    return { ok: false, error: `Resend refused to send: ${message}`, retryable: true, blocked: "account" };
  }
  return { ok: false, error: message, retryable: false };
}

/** An address as an email header writes it. A name cannot break out of its quotes or add a line. */
export function formatAddress({ email, name }: EmailAddress): string {
  const clean = name?.replace(/[\r\n\t]+/g, " ").trim();
  if (!clean) return email;
  return `"${clean.replace(/[\\"]/g, "\\$&")}" <${email}>`;
}

export type ResendDomain = { name: string; status: string };

/** Statuses a domain can send in. Resend itself has the last word on the partial ones. */
const CAN_SEND = ["verified", "partially_verified", "partially_failed", "temporary_failure"];
export const domainCanSend = (domain: ResendDomain) => CAN_SEND.includes(domain.status);

export type DomainLookup =
  | { ok: true; domains: ResendDomain[] }
  /** `sendOnly`: the key works, but may not look at domains. */
  | { ok: false; sendOnly: boolean; error: string };

export async function listDomains(apiKey: string): Promise<DomainLookup> {
  const domains: ResendDomain[] = [];
  let after = "";
  try {
    for (let page = 0; page < 20; page++) {
      const reply = await resendRequest(apiKey, "GET", `/domains?limit=100${after}`);
      if (reply.status === 401 && errorName(reply) === "restricted_api_key") {
        return { ok: false, sendOnly: true, error: "This key can send, but is not allowed to look up domains." };
      }
      if (reply.status >= 400) {
        const wrongKey = reply.status === 401 || reply.status === 403 || /api key/i.test(errorMessage(reply));
        return {
          ok: false,
          sendOnly: false,
          error: wrongKey ? `Resend did not accept the key: ${errorMessage(reply)}` : errorMessage(reply),
        };
      }
      const rows = (Array.isArray(reply.body.data) ? reply.body.data : []) as Array<Record<string, unknown>>;
      for (const row of rows) domains.push({ name: String(row.name).toLowerCase(), status: String(row.status) });
      if (reply.body.has_more !== true || rows.length === 0) break;
      after = `&after=${encodeURIComponent(String(rows.at(-1)?.id))}`;
    }
    return { ok: true, domains };
  } catch {
    return { ok: false, sendOnly: false, error: "Resend did not answer. Try again in a minute." };
  }
}

/** The events /api/webhooks/resend understands. */
export const WEBHOOK_EVENTS = [
  "email.sent",
  "email.delivered",
  "email.bounced",
  "email.complained",
  "email.failed",
  "email.suppressed",
];

/** Asks Resend to report back to us. Returns the secret it will sign its reports with. */
export async function createWebhook(
  apiKey: string,
  endpoint: string,
): Promise<{ ok: true; secret: string } | { ok: false; error: string }> {
  try {
    const reply = await resendRequest(apiKey, "POST", "/webhooks", { body: { endpoint, events: WEBHOOK_EVENTS } });
    const secret = reply.body.signing_secret;
    if (reply.status < 300 && typeof secret === "string") return { ok: true, secret };
    if (errorName(reply) === "restricted_api_key") {
      return { ok: false, error: "This key may only send email. Add the webhook in Resend by hand, as described below." };
    }
    return { ok: false, error: errorMessage(reply) };
  } catch {
    return { ok: false, error: "Resend did not answer. Try again in a minute." };
  }
}
