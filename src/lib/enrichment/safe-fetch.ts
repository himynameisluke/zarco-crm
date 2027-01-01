import "server-only";
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

import { decodeText } from "./decode";
import { isPublicAddress } from "./public-address";

// Fetches an address that a person typed, or that a web page gave us. The
// server sits where it can reach things the internet cannot, so the name is
// resolved here, every address it gives must be public, and the connection
// goes to the address that was checked: a second DNS answer cannot change it.

export const USER_AGENT = "ZarcoCRM/1.0 (company details lookup)";

const TIMEOUT_MS = 8_000;
const MAX_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;

export type FetchProblemKind =
  | "address" // not a web address we will open
  | "dns"
  | "certificate"
  | "connection"
  | "timeout"
  | "redirects"
  | "status"
  | "type"
  | "busy"
  | "unreadable";

/** Why a lookup did not work, in words that can be shown to a person. */
export class FetchProblem extends Error {
  constructor(
    readonly kind: FetchProblemKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "FetchProblem";
  }
}

export type SafeResponse = {
  /** Where the answer came from, after any redirects. */
  url: URL;
  contentType: string;
  body: Buffer;
  /** The body was longer than 1 MB and this is the start of it. */
  truncated: boolean;
  text: () => string;
};

export type SafeFetchOptions = {
  /** Media types the caller can use, such as "text/html" or "image/". */
  accept: string[];
  signal?: AbortSignal;
};

type Dependencies = {
  resolve: (hostname: string) => Promise<string[]>;
  isAllowed: (address: string) => boolean;
  /** The port to connect to, given the URL's. */
  portFor: (url: URL) => number | null;
  timeoutMs: number;
  /** Extra certificate authority to trust. */
  ca?: string;
};

const production: Dependencies = {
  resolve: async (hostname) => (await dnsLookup(hostname, { all: true })).map((a) => a.address),
  isAllowed: isPublicAddress,
  portFor: (url) => {
    const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
    return port === 80 || port === 443 ? port : null;
  },
  timeoutMs: TIMEOUT_MS,
};

/** Tests pass their own dependencies, to reach a server on this machine. Nothing else should. */
export function createSafeFetch(overrides: Partial<Dependencies> = {}) {
  const deps = { ...production, ...overrides };

  return async function safeFetch(address: string | URL, options: SafeFetchOptions): Promise<SafeResponse> {
    const signal = AbortSignal.any([AbortSignal.timeout(deps.timeoutMs), ...(options.signal ? [options.signal] : [])]);
    let url = parse(address);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const ip = await publicAddressOf(url, deps, signal);
      const response = await request(url, ip, options, deps, signal);
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (status >= 300 && status < 400 && location) {
        response.destroy();
        url = parse(location, url);
        continue;
      }
      return await read(url, response, options, signal);
    }
    throw new FetchProblem("redirects", "The site sent us from page to page without ever answering");
  };
}

/**
 * Asks one address, checked in the same way, for a caller that reads the answer
 * itself. It takes any port, sends the headers it is given, and hands back a
 * redirect as the answer instead of following it.
 */
export async function askPublicAddress(
  address: string | URL,
  options: { accept: string[]; headers: Record<string, string>; signal: AbortSignal },
  overrides: Partial<Dependencies> = {},
): Promise<Response> {
  const anyPort = (url: URL) => Number(url.port) || (url.protocol === "https:" ? 443 : 80);
  const deps = { ...production, portFor: anyPort, ...overrides };
  const url = parse(address);
  const response = await request(url, await publicAddressOf(url, deps, options.signal), options, deps, options.signal);
  const status = response.statusCode ?? 502;
  const headers = new Headers();
  for (const name of ["location", "content-type"]) {
    const value = response.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  // These have no body, and Response refuses to be given one.
  const isEmpty = status === 204 || status === 205 || status === 304;
  if (isEmpty) response.destroy();
  return new Response(isEmpty ? null : (Readable.toWeb(decompress(response)) as ReadableStream), { status, headers });
}

export const safeFetch = createSafeFetch();
export type SafeFetch = typeof safeFetch;

function parse(address: string | URL, base?: URL): URL {
  let url: URL;
  try {
    // The URL parser turns 2130706433, 0x7f.1 and 127.1 into 127.0.0.1 for us.
    url = new URL(address, base);
  } catch {
    throw new FetchProblem("address", "That is not a web address");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new FetchProblem("address", "Only http and https addresses can be looked up");
  }
  if (url.username || url.password) {
    throw new FetchProblem("address", "That address has a user name or password in it");
  }
  return url;
}

async function publicAddressOf(url: URL, deps: Dependencies, signal: AbortSignal): Promise<string> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = await orAbort(deps.resolve(host), signal);
    } catch (error) {
      if (signal.aborted) throw timeout();
      const code = (error as NodeJS.ErrnoException).code;
      throw new FetchProblem(
        "dns",
        code === "ENOTFOUND" || code === "ENODATA"
          ? `There is no website at ${host}`
          : `The address ${host} could not be looked up`,
      );
    }
  }
  if (addresses.length === 0) throw new FetchProblem("dns", `There is no website at ${host}`);
  // One private answer among public ones is how this check gets dodged, so it spoils the lot.
  if (!addresses.every(deps.isAllowed)) {
    throw new FetchProblem("address", `${host} is not on the public internet`);
  }
  return addresses.find((a) => isIP(a) === 4) ?? addresses[0];
}

function request(
  url: URL,
  ip: string,
  options: SafeFetchOptions & { headers?: Record<string, string> },
  deps: Dependencies,
  signal: AbortSignal,
): Promise<http.IncomingMessage> {
  const port = deps.portFor(url);
  if (port === null) throw new FetchProblem("address", "Only the usual web ports can be looked up");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const secure = url.protocol === "https:";

  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request(
      {
        host: ip,
        port,
        path: url.pathname + url.search,
        method: "GET",
        signal,
        // No connection is kept for next time, because next time is checked afresh.
        agent: false,
        maxHeaderSize: 32 * 1024,
        headers: {
          host: url.host,
          "user-agent": USER_AGENT,
          accept: options.accept.map((t) => (t.endsWith("/") ? `${t}*` : t)).join(", "),
          "accept-language": "en-GB, en;q=0.8",
          "accept-encoding": "gzip, deflate, br",
          ...options.headers,
        },
        // The certificate is checked against the name that was asked for, not the address.
        ...(secure ? { servername: isIP(host) ? "" : host.replace(/\.$/, ""), ca: deps.ca } : {}),
      },
      resolve,
    );
    req.on("error", (error: NodeJS.ErrnoException) => {
      if (signal.aborted) return reject(timeout());
      reject(
        /CERT|SIGNATURE|ALTNAME/i.test(error.code ?? "")
          ? new FetchProblem("certificate", `The security certificate of ${host} is not valid`)
          : new FetchProblem("connection", `${host} did not accept the connection`),
      );
    });
    req.end();
  });
}

async function read(
  url: URL,
  response: http.IncomingMessage,
  options: SafeFetchOptions,
  signal: AbortSignal,
): Promise<SafeResponse> {
  const status = response.statusCode ?? 0;
  if (status < 200 || status >= 300) {
    response.destroy();
    throw new FetchProblem("status", statusMessage(url.hostname, status), status);
  }
  const contentType = (response.headers["content-type"] ?? "").toLowerCase();
  const mediaType = contentType.split(";")[0].trim();
  if (!options.accept.some((t) => (t.endsWith("/") ? mediaType.startsWith(t) : mediaType === t))) {
    response.destroy();
    throw new FetchProblem("type", `${url.hostname} answered with something other than a web page`);
  }

  const stream = decompress(response);
  const chunks: Buffer[] = [];
  let size = 0;
  let truncated = false;
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      // Counted after decompression, so a small file cannot unpack into a huge one.
      const room = MAX_BYTES - size;
      if (chunk.length > room) {
        chunks.push(chunk.subarray(0, room));
        truncated = true;
        break;
      }
      chunks.push(chunk);
      size += chunk.length;
    }
  } catch {
    if (signal.aborted) throw timeout();
    throw new FetchProblem("unreadable", `${url.hostname} stopped part way through its answer`);
  } finally {
    response.destroy();
  }
  const body = Buffer.concat(chunks);
  return { url, contentType, body, truncated, text: () => decodeText(body, contentType, truncated) };
}

function decompress(response: http.IncomingMessage): Readable {
  const encoding = (response.headers["content-encoding"] ?? "").trim().toLowerCase();
  const unpack =
    encoding === "gzip" || encoding === "x-gzip"
      ? createGunzip()
      : encoding === "br"
        ? createBrotliDecompress()
        : encoding === "deflate"
          ? createInflate()
          : null;
  if (!unpack) return response;
  response.on("error", (error) => unpack.destroy(error));
  return response.pipe(unpack);
}

function statusMessage(host: string, status: number): string {
  if (status === 404 || status === 410) return `${host} has no page at that address`;
  if (status === 401 || status === 403) return `${host} does not let us read its page`;
  if (status === 429) return `${host} asked us to come back later`;
  return `${host} answered with an error (${status})`;
}

const timeout = () => new FetchProblem("timeout", "The site did not answer in time");

/** DNS lookups cannot be cancelled, so stop waiting for one instead. */
function orAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}
