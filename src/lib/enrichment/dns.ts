import "server-only";
import { Resolver } from "node:dns/promises";

import { readDns, spfRedirectOf } from "./dns-read";
import { parentDomain } from "./domain";
import { FetchProblem } from "./safe-fetch";
import type { DnsFacts } from "./types";

// Reads public DNS records. Nothing here connects to the company's systems.

type Lookups = {
  mx: (name: string) => Promise<{ exchange: string; priority: number }[]>;
  txt: (name: string) => Promise<string[][]>;
};

function systemLookups(): Lookups {
  const resolver = new Resolver({ timeout: 2_500, tries: 2 });
  // "127.0.0.1:5353", for a machine whose own DNS does not answer these.
  if (process.env.DNS_SERVERS) resolver.setServers(process.env.DNS_SERVERS.split(",").map((s) => s.trim()));
  return { mx: (name) => resolver.resolveMx(name), txt: (name) => resolver.resolveTxt(name) };
}

/** No record of this kind, and no such name at all, are both answers. Anything else is no answer. */
async function orNone<T>(work: Promise<T[]>, missingName?: string): Promise<T[]> {
  try {
    return await work;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOTFOUND" && missingName) throw new FetchProblem("dns", missingName);
    if (code === "ENODATA" || code === "ENOTFOUND") return [];
    throw new FetchProblem("timeout", "Their DNS did not answer");
  }
}

export async function lookUpDns(domain: string, lookups: Lookups = systemLookups()): Promise<DnsFacts> {
  const txt = async (name: string) => (await orNone(lookups.txt(name))).map((parts) => parts.join(""));
  const [mx, records, ownDmarc] = await Promise.all([orNone(lookups.mx(domain), `There is no domain called ${domain}`), txt(domain), txt(`_dmarc.${domain}`)]);

  // A subdomain with no DMARC record of its own follows the one above it.
  let dmarc = ownDmarc;
  for (let up = parentDomain(domain); up && dmarc.length === 0; up = parentDomain(up)) dmarc = await txt(`_dmarc.${up}`);

  const redirect = spfRedirectOf(records);
  return readDns({ domain, mx, txt: records, dmarc, spfRedirect: redirect ? await txt(redirect) : undefined });
}
