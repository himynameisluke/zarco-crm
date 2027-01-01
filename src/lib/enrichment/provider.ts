import "server-only";

import { FetchProblem, USER_AGENT } from "./safe-fetch";

// The services we ask by name. Their addresses come from the server's own
// settings, never from a person, so unlike safe-fetch this may reach any host.

const base = (name: string, real: string) => (process.env[name] || real).replace(/\/+$/, "");

export const PROVIDERS = {
  companiesHouse: () => base("COMPANIES_HOUSE_API_URL", "https://api.company-information.service.gov.uk"),
  /** Redirects each question to the registry that runs that ending. */
  rdap: () => base("RDAP_URL", "https://rdap.org"),
  /**
   * {query} is replaced with the search. Google's and Bing's news feeds allow
   * personal use only. GDELT allows business use and asks to be credited.
   */
  news: () =>
    process.env.NEWS_SEARCH_URL ||
    "https://api.gdeltproject.org/api/v2/doc/doc?query={query}&mode=artlist&format=json&maxrecords=40&sort=datedesc",
};

const MAX_BYTES = 2 * 1024 * 1024;

/** A provider's answer as text, or null for "no such thing" (404). Throws a FetchProblem that names the provider. */
export async function askProvider(
  provider: string,
  url: string,
  { headers, signal, timeoutMs = 8_000 }: { headers?: Record<string, string>; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<string | null> {
  const limit = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
  try {
    const response = await fetch(url, { headers: { "user-agent": USER_AGENT, ...headers }, signal: limit, cache: "no-store" });
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new FetchProblem(
        response.status === 429 ? "busy" : "status",
        response.status === 429 ? `${provider} asked us to slow down. Try again in a few minutes` : `${provider} answered with an error (${response.status})`,
        response.status,
      );
    }
    const body = await response.arrayBuffer();
    if (body.byteLength > MAX_BYTES) throw new FetchProblem("unreadable", `${provider} sent more than we can read`);
    return new TextDecoder().decode(body);
  } catch (error) {
    if (error instanceof FetchProblem) throw error;
    if (limit.aborted) throw new FetchProblem("timeout", `${provider} did not answer in time`);
    throw new FetchProblem("connection", `${provider} could not be reached`);
  }
}

/** The same, as JSON. */
export async function askProviderJson<T>(...args: Parameters<typeof askProvider>): Promise<T | null> {
  const text = await askProvider(...args);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new FetchProblem("unreadable", `${args[0]} sent an answer we could not read`);
  }
}
