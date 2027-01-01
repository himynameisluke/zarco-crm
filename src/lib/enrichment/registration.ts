import "server-only";

import { topDomain } from "./domain";
import { politely } from "./polite";
import { askProviderJson, PROVIDERS } from "./provider";
import type { RegistrationFacts } from "./types";
import { cleanText } from "./website-read";

type Rdap = {
  events?: { eventAction?: string; eventDate?: string }[];
  entities?: { roles?: string[]; vcardArray?: [string, unknown[][]] }[];
};

/**
 * When a domain was first registered, and through whom. An old name is a sign
 * of an established company. Null when the registry has no record or does not
 * run this service, as some country endings do not.
 */
export async function lookUpRegistration(domain: string, signal?: AbortSignal): Promise<RegistrationFacts | null> {
  const top = topDomain(domain);
  const record = await politely(
    "the domain registry",
    () => askProviderJson<Rdap>("The domain registry", `${PROVIDERS.rdap()}/domain/${encodeURIComponent(top)}`, {
      headers: { accept: "application/rdap+json, application/json" },
      signal,
    }),
    // rdap.org allows 10 requests in 10 seconds.
    { limit: 8, windowSeconds: 10, patienceMs: 12_000 },
  );
  return record ? readRegistration(top, record) : null;
}

export function readRegistration(domain: string, record: Rdap): RegistrationFacts | null {
  const when = (action: string) => {
    const date = new Date(record.events?.find((e) => e.eventAction === action)?.eventDate ?? "");
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  };
  const registrar = record.entities?.find((e) => e.roles?.includes("registrar"))?.vcardArray?.[1];
  const facts = {
    domain,
    registeredOn: when("registration"),
    expiresOn: when("expiration"),
    registrar: cleanText(Array.isArray(registrar) ? registrar.find((field) => field[0] === "fn")?.[3] : null, 100),
  };
  return facts.registeredOn || facts.registrar ? facts : null;
}
