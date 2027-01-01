import { candidatesToConfirm } from "./suggestions";
import { domainKind } from "./domain";
import type { Enrichment, Finding } from "./types";

// What the company page says about a lookup, in words. Pure.

export type LookupContext = { domain: string | null; hasCompaniesHouse: boolean; isAdmin: boolean };

/** One line for each thing that was looked for and not found, or could not be asked. */
export function gaps(facts: Enrichment, { domain, hasCompaniesHouse, isAdmin }: LookupContext): string[] {
  const lines: string[] = [];
  const kind = domain ? domainKind(domain) : null;
  const say = (finding: Finding<unknown> | undefined, label: string, nothing: string | null) => {
    if (!finding) return;
    if (finding.problem) lines.push(`${label}: ${finding.problem}.${finding.data ? " What is shown is from an earlier look." : ""}`);
    else if (!finding.data && nothing) lines.push(nothing);
  };

  if (facts.domain !== undefined && facts.domain !== domain && domain) {
    lines.push(`The web address has changed since this was looked up. Look up again to read ${domain}.`);
  } else if (!domain) lines.push("There is no website or email domain on this company, so only its name could be looked up.");
  else if (kind === "free-email") lines.push(`${domain} is a personal email service, so there is no company website to read.`);
  say(facts.website, "Website", null);
  const site = facts.website?.data;
  if (site?.state === "parked") lines.push(`Nobody is using ${domain} yet: the page there is offering the name for sale.`);
  if (site?.state === "placeholder") lines.push(`There is no finished website at ${domain} yet.`);
  say(facts.dns, "Email records", null);
  say(facts.registration, "Domain registration", `No registration date is published for ${domain}.`);
  if (hasCompaniesHouse) {
    say(facts.companiesHouse, "Companies House", "Companies House has nobody by this name.");
    if (facts.companiesHouse?.data?.match === "unsure" && candidatesToConfirm(facts).length === 0) {
      lines.push("None of the companies at Companies House was the right one. Add its company number to fetch the details.");
    }
  } else {
    lines.push(
      `Companies House is not connected, so registration details were not looked up.${isAdmin ? " Add a key in Settings, Connections." : " An admin can add a key in Settings."}`,
    );
  }
  say(facts.news, "News", "No recent news that is clearly about them.");
  return lines;
}

const SPF_WORDS = {
  strict: "SPF is strict",
  soft: "SPF is set",
  neutral: "SPF is undecided",
  open: "SPF is wide open",
  broken: "SPF is broken",
  missing: "No SPF",
} as const;
const DMARC_WORDS = {
  reject: "DMARC refuses fakes",
  quarantine: "DMARC sends fakes to junk",
  none: "DMARC is only watching",
  broken: "DMARC is broken",
  missing: "No DMARC",
} as const;

type Status = { label: string; tone: "ok" | "warn" | "crit" };

/** The two email policies as status words. */
export function emailStatuses({ spf, dmarc }: { spf: keyof typeof SPF_WORDS; dmarc: keyof typeof DMARC_WORDS }): Status[] {
  return [
    {
      label: DMARC_WORDS[dmarc] ?? "DMARC unknown",
      tone: dmarc === "reject" || dmarc === "quarantine" ? "ok" : dmarc === "none" ? "warn" : "crit",
    },
    { label: SPF_WORDS[spf] ?? "SPF unknown", tone: spf === "strict" || spf === "soft" ? "ok" : spf === "neutral" ? "warn" : "crit" },
  ];
}

/** "phone", "phone and address", "phone, address and logo". */
export function inWords(items: string[]): string {
  return new Intl.ListFormat("en-GB", { type: "conjunction" }).format(items);
}

/** Whole years since a date, or null for less than one. */
export function yearsSince(date: string, now = new Date()): number | null {
  const then = new Date(date);
  const years = now.getUTCFullYear() - then.getUTCFullYear() - (now.toISOString().slice(5, 10) < then.toISOString().slice(5, 10) ? 1 : 0);
  return years > 0 ? years : null;
}
