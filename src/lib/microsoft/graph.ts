import "server-only";

import { graphUrl } from "./config";
import { getAccessToken, markNeedsReconnect, MailboxUnavailable, RECONNECT } from "./tokens";

/** Microsoft Graph said no. */
export class GraphError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** When it may be asked again, if it said so. */
    readonly retryAt: Date | null = null,
  ) {
    super(message);
    this.name = "GraphError";
  }

  /** Too many requests, or a fault on their side: the same request may work later. */
  get isTemporary() {
    return this.status === 429 || this.status >= 500 || this.status === 0;
  }

  /** The place we had got to is no longer known to them, so the folder must be read again from the start. */
  get isExpiredDelta() {
    return this.status === 410 || /syncState(NotFound|Invalid)|resyncRequired/i.test(this.code);
  }
}

type GraphRequest = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  query?: Record<string, string>;
  /** Extra Prefer values. Ids that survive a move between folders are always asked for. */
  prefer?: string[];
  body?: unknown;
};

const IMMUTABLE_IDS = 'IdType="ImmutableId"';
const MAX_WAIT = 20_000;

/**
 * Microsoft Graph as the owner of one mailbox. Waits and tries again when told
 * to slow down, as long as the wait fits before `deadline`.
 */
export class GraphClient {
  private token: string | null = null;

  constructor(
    private readonly mailboxId: string,
    private readonly deadline: number = Date.now() + 45_000,
  ) {}

  /** `target` is a path such as "/me", or a whole nextLink or deltaLink from an earlier answer. */
  async get<T>(target: string, options: Omit<GraphRequest, "method" | "body"> = {}): Promise<T> {
    return (await this.send(target, options)).json() as Promise<T>;
  }

  async post<T>(target: string, body?: unknown, options: Pick<GraphRequest, "prefer"> = {}): Promise<T | null> {
    const response = await this.send(target, { ...options, method: "POST", body });
    const text = await response.text();
    return text ? (JSON.parse(text) as T) : null;
  }

  async patch(target: string, body: unknown): Promise<void> {
    await this.send(target, { method: "PATCH", body });
  }

  async delete(target: string): Promise<void> {
    await this.send(target, { method: "DELETE" });
  }

  async send(target: string, { method = "GET", query, prefer = [], body }: GraphRequest = {}): Promise<Response> {
    const url = resolve(target, query);
    let token = (this.token ??= await getAccessToken(this.mailboxId));
    let refreshed = false;
    for (let attempt = 1; ; attempt++) {
      const response = await this.fetchOnce(url, method, token, prefer, body);
      if (response.ok) return response;
      const error = await toError(response);

      if (response.status === 401) {
        if (refreshed) {
          await markNeedsReconnect(this.mailboxId);
          throw new MailboxUnavailable(RECONNECT);
        }
        refreshed = true;
        token = this.token = await getAccessToken(this.mailboxId, token);
        continue;
      }
      // A 429 was refused before anything happened. After a 5xx only a read is safe to repeat.
      const repeatable = error.status === 429 || (error.status >= 500 && method === "GET");
      const wait = error.retryAt ? error.retryAt.getTime() - Date.now() : attempt * 1000;
      if (!repeatable || attempt >= 4 || wait > MAX_WAIT || Date.now() + wait >= this.deadline) throw error;
      await new Promise((done) => setTimeout(done, Math.max(wait, 0)));
    }
  }

  private async fetchOnce(url: string, method: string, token: string, prefer: string[], body: unknown) {
    try {
      return await fetch(url, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          prefer: [IMMUTABLE_IDS, ...prefer].join(", "),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
        cache: "no-store",
      });
    } catch {
      throw new GraphError(0, "noAnswer", "Microsoft did not answer.");
    }
  }
}

/** A full address for the request. Links that came from Microsoft must still point there, as our token goes with them. */
function resolve(target: string, query?: Record<string, string>): string {
  const base = graphUrl();
  if (/^https?:/i.test(target)) {
    if (new URL(target).origin !== new URL(base).origin) {
      throw new GraphError(400, "foreignLink", "Microsoft sent a link to somewhere else.");
    }
    return target;
  }
  return query ? `${base}${target}?${new URLSearchParams(query)}` : `${base}${target}`;
}

async function toError(response: Response): Promise<GraphError> {
  const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  const code = body?.error?.code ?? "";
  const after = response.headers.get("retry-after");
  const seconds = Number(after);
  const retryAt = !after
    ? null
    : Number.isFinite(seconds)
      ? new Date(Date.now() + seconds * 1000)
      : new Date(Date.parse(after) || Date.now() + 30_000);
  return new GraphError(response.status, code, explain(response.status, code, body?.error?.message), retryAt);
}

function explain(status: number, code: string, message?: string): string {
  if (status === 429) return "Microsoft asked us to slow down.";
  if (status >= 500) return "Microsoft 365 is having trouble.";
  if (code === "MailboxNotEnabledForRESTAPI") return "That Microsoft account has no Exchange Online mailbox.";
  if (status === 403) {
    return "Microsoft did not allow that. An admin should check the app's permissions in Entra, then reconnect the mailbox.";
  }
  return message?.slice(0, 300) || `Microsoft refused the request (${status}).`;
}
