import "server-only";

import { askPublicAddress, FetchProblem } from "@/lib/enrichment/safe-fetch";

// The only code that talks to the licensing portal. The CRM reads from it and
// never writes, so this file can do exactly one thing: GET one address and hand
// back what it says. Keep it that way. There is no method, path or body to pass
// in, and there must not be.

const OVERVIEW_PATH = "/api/admin/overview";
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 25 * 1024 * 1024;

export type PortalProblem =
  | "address" // nothing there, or not the portal
  | "key" // refused the key
  | "down" // no answer, too slow or broken
  | "answer"; // an answer that makes no sense

/** Its message is for the person looking at the settings page. */
export class PortalError extends Error {
  constructor(
    readonly problem: PortalProblem,
    message: string,
  ) {
    super(message);
  }
}

/** A portal on this computer, which is for working on the CRM and for nothing else. */
const isLocal = (host: string) =>
  process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(host);

/**
 * The portal's address as typed, cut down to its origin. The key must not
 * travel in the clear, so plain http is only for a portal on this computer.
 */
export function portalOrigin(input: string): string {
  const text = input.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new PortalError("address", "That is not a web address. It should look like https://control.example.co.uk");
  }
  if (url.username || url.password) {
    throw new PortalError("address", "Leave the user name and password out of the address.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal(url.hostname))) {
    throw new PortalError("address", "The address must start with https://, so that the key cannot be read on the way.");
  }
  if (!url.hostname.includes(".") && !isLocal(url.hostname)) {
    throw new PortalError("address", "That is not a web address. It should look like https://control.example.co.uk");
  }
  return url.origin;
}

/** Everything the portal holds, as it sent it. Check it with readOverview() before using any of it. */
export async function fetchOverview({ url, key }: { url: string; key: string }): Promise<unknown> {
  const origin = portalOrigin(url);
  const host = new URL(origin).host;
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new PortalError("key", "That key has a space or an unusual character in it. Copy it again.");
  }

  let response: Response;
  let body: string;
  try {
    response = await ask(new URL(OVERVIEW_PATH, origin), key);
    refuseBadStatus(response, host);
    body = await readLimited(response);
  } catch (error) {
    if (error instanceof PortalError) throw error;
    if (error instanceof FetchProblem && error.kind === "address") throw new PortalError("address", `${error.message}.`);
    const slow =
      (error instanceof FetchProblem && error.kind === "timeout") ||
      (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"));
    throw new PortalError(
      "down",
      slow
        ? `The portal at ${host} took more than ${TIMEOUT_MS / 1000} seconds to answer.`
        : `Could not reach the portal at ${host}. Check the address, and that it is running.`,
    );
  }

  try {
    return JSON.parse(body);
  } catch {
    throw new PortalError("answer", `What came back from ${host} was cut short or is not from the licensing portal.`);
  }
}

/** One GET. A redirect comes back as the answer: following it could hand the key to somebody else's server. */
function ask(url: URL, key: string): Promise<Response> {
  const headers = { authorization: `Bearer ${key}`, accept: "application/json" };
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  // Anywhere else has to be on the public internet.
  if (!isLocal(url.hostname)) return askPublicAddress(url, { accept: ["application/json"], headers, signal });
  return fetch(url, { method: "GET", headers, redirect: "manual", cache: "no-store", signal });
}

function refuseBadStatus(response: Response, host: string) {
  const { status } = response;
  if (status >= 300 && status < 400) {
    const target = response.headers.get("location");
    const where = target && URL.canParse(target, `https://${host}`) ? new URL(target, `https://${host}`).origin : "another address";
    throw new PortalError("address", `${host} sends visitors on to ${where}. If that is the portal, enter that address instead.`);
  }
  if (status === 401) throw new PortalError("key", "The portal did not accept the key. Check it was copied in full and is still in use.");
  if (status === 403) throw new PortalError("key", "The portal knows the key but does not let it read accounts.");
  if (status === 404) throw new PortalError("address", `There is no licensing portal at ${host}.`);
  if (!response.ok) throw new PortalError("down", `The portal at ${host} had a problem of its own (error ${status}).`);
}

/** The body as text, giving up as soon as it is too big rather than after. */
async function readLimited(response: Response): Promise<string> {
  const tooBig = new PortalError("answer", "The portal sent far more than expected, so nothing was read.");
  if (Number(response.headers.get("content-length")) > MAX_BYTES) throw tooBig;
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw tooBig;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
