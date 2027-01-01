import {
  yearlyPence,
  type ContractBillingPeriod,
  type ContractStatus,
} from "@/app/(app)/renewals/schema";
import { businessDateString } from "@/lib/dates/business";
import type { LicenceSubscription } from "@/lib/db/schema";
import { addDays } from "@/lib/renewals/dates";
import { isLiveSubscription, yearlyPence as licenceYearlyPence } from "@/lib/licensing/rules";

// The sums behind recurring revenue, with no database in them.
//
// A customer can have a contract here and a licence in the portal for the same
// thing. Each licence is set against at most one of the company's contracts,
// and the pair is counted once, at the licence's price, because that is what
// the portal bills.

export type RecurringContract = {
  id: string;
  name: string;
  organizationId: string | null;
  valuePence: number | null;
  currency: string;
  billingPeriod: ContractBillingPeriod;
  startDate: string;
  endDate: string;
  autoRenew: boolean;
};

export type RecurringLicence = LicenceSubscription & {
  id: string;
  accountId: string;
  accountName: string;
  organizationId: string | null;
  suspended: boolean;
};

/** What a person has said about a contract and the licences beside it, by contract id. */
export type Overlap = Record<string, "same" | "separate">;

export type Standing =
  | "counted"
  | "in-licence" // the licence it is paired with is counted instead
  | "one-off"
  | "not-started"
  | "ended"
  | "suspended";

export type ContractAgreement<C extends RecurringContract> = {
  kind: "contract";
  contract: C;
  /** The licence for the same thing, if there is one. */
  licence: RecurringLicence | null;
  /** True when that came from a person rather than from matching the amounts. */
  pairedByHand: boolean;
  yearlyPence: number;
  currency: string;
  endsOn: string;
  standing: Standing;
};
export type LicenceAgreement = {
  kind: "licence";
  licence: RecurringLicence;
  yearlyPence: number;
  currency: string;
  endsOn: string;
  standing: Standing;
};
export type Agreement<C extends RecurringContract = RecurringContract> = ContractAgreement<C> | LicenceAgreement;

export const contractYearlyPence = (c: Pick<RecurringContract, "valuePence" | "billingPeriod">) =>
  yearlyPence(c.valuePence, c.billingPeriod);

/** How unlike a contract and a licence are: 0 is the same money, null is no reason to think so. */
function difference(contract: RecurringContract, licence: RecurringLicence): number | null {
  const ours = contractYearlyPence(contract);
  const theirs = licenceYearlyPence(licence);
  const gap = Math.abs(ours - theirs) / Math.max(ours, theirs, 1);
  // 1% allows for a yearly price that was rounded into months.
  if (contract.currency === "GBP" && theirs > 0 && gap <= 0.01) return gap;
  return contract.name.toLowerCase().includes(licence.plan.toLowerCase()) ? 1 + gap : null;
}

/** Each contract's licence for the same thing, by contract id. */
function pairUp(contracts: RecurringContract[], licences: RecurringLicence[], overlap: Overlap) {
  const pairs = new Map<string, RecurringLicence>();
  const taken = new Set<string>();
  const candidates = contracts
    .filter((c) => c.organizationId && c.billingPeriod !== "one_off" && overlap[c.id] !== "separate")
    .flatMap((contract) =>
      licences
        .filter((l) => l.organizationId === contract.organizationId)
        .map((licence) => {
          const gap = Math.abs(contractYearlyPence(contract) - licenceYearlyPence(licence));
          // What a person said comes first, then the closest match.
          const score = overlap[contract.id] === "same" ? -1 / (1 + gap) : difference(contract, licence);
          return { contract, licence, score };
        }),
    )
    .filter((p): p is typeof p & { score: number } => p.score !== null)
    .sort((a, b) => a.score - b.score || a.contract.id.localeCompare(b.contract.id));
  for (const { contract, licence } of candidates) {
    if (pairs.has(contract.id) || taken.has(licence.id)) continue;
    pairs.set(contract.id, licence);
    taken.add(licence.id);
  }
  return pairs;
}

/** Active contracts and live licences as one list, soonest to end first. */
export function agreementsOf<C extends RecurringContract>(input: {
  contracts: C[];
  licences: RecurringLicence[];
  overlap: Overlap;
  today: string;
}): Agreement<C>[] {
  const { contracts, overlap, today } = input;
  const licences = input.licences.filter((l) => isLiveSubscription(l) && licenceYearlyPence(l) > 0);
  const pairs = pairUp(contracts, licences, overlap);
  const paired = new Set([...pairs.values()].map((l) => l.id));

  const fromContracts = contracts.map((contract): ContractAgreement<C> => {
    const licence = pairs.get(contract.id) ?? null;
    const standing: Standing =
      contract.billingPeriod === "one_off"
        ? "one-off"
        : licence
          ? licence.suspended
            ? "suspended"
            : "in-licence"
          : contract.startDate > today
            ? "not-started"
            : contract.endDate < today && !contract.autoRenew
              ? "ended"
              : "counted";
    return {
      kind: "contract",
      contract,
      licence,
      pairedByHand: overlap[contract.id] === "same",
      yearlyPence: contractYearlyPence(contract),
      currency: contract.currency,
      endsOn: contract.endDate,
      standing,
    };
  });
  const fromLicences = licences
    .filter((l) => !paired.has(l.id))
    .map((licence): LicenceAgreement => ({
      kind: "licence",
      licence,
      yearlyPence: licenceYearlyPence(licence),
      currency: "GBP",
      endsOn: businessDateString(new Date(licence.periodEnd)),
      standing: licence.suspended ? "suspended" : "counted",
    }));
  return [...fromContracts, ...fromLicences].sort((a, b) => a.endsOn.localeCompare(b.endsOn));
}

/** What an agreement adds to the yearly total: nothing unless it is in force. */
export function countedPence(agreement: Agreement): number {
  if (agreement.standing === "counted") return agreement.yearlyPence;
  return agreement.standing === "in-licence" && agreement.kind === "contract" && agreement.licence
    ? licenceYearlyPence(agreement.licence)
    : 0;
}

/** Whether somebody has a renewal to think about soon. Monthly licences turn over by themselves. */
export function endsSoon(agreement: Agreement, today: string, noticeDays: number): boolean {
  if (agreement.standing !== "counted" && agreement.standing !== "in-licence") return false;
  if (agreement.kind === "licence" && agreement.licence.interval === "monthly") return false;
  return agreement.endsOn >= today && agreement.endsOn <= addDays(today, noticeDays);
}

export const quarterStart = (today: string) => {
  const month = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1;
  return `${today.slice(0, 4)}-${String(month).padStart(2, "0")}-01`;
};

export type RecurringRevenue = {
  mrrPence: number;
  arrPence: number;
  /** Agreements in force that recur, each counted once. */
  activeCount: number;
  /** How many of them end within the workspace's notice period. */
  endingSoon: number;
  endingSoonArrPence: number;
  renewedThisQuarter: number;
  lapsedThisQuarter: number;
  /** Yearly value of customers who are suspended, which is left out of the total. */
  suspendedArrPence: number;
  otherCurrencies: { currency: string; arrPence: number }[];
};

export function summarise(
  agreements: Agreement[],
  {
    today,
    noticeDays,
    changed,
    renewedInPlace,
  }: {
    today: string;
    noticeDays: number;
    /** Contracts whose status changed this quarter. */
    changed: { id: string; status: ContractStatus; billingPeriod: ContractBillingPeriod }[];
    /** Contracts that rolled into a new term this quarter. */
    renewedInPlace: string[];
  },
): RecurringRevenue {
  const sum = (list: Agreement[], pence: (a: Agreement) => number) => list.reduce((n, a) => n + pence(a), 0);
  const inForce = agreements.filter((a) => a.standing === "counted" || a.standing === "in-licence");
  const sterling = inForce.filter((a) => a.standing === "in-licence" || a.currency === "GBP");
  const soon = inForce.filter((a) => endsSoon(a, today, noticeDays));
  const arrPence = sum(sterling, countedPence);

  const others = new Map<string, number>();
  for (const a of inForce) {
    if (sterling.includes(a)) continue;
    others.set(a.currency, (others.get(a.currency) ?? 0) + countedPence(a));
  }
  const recurring = changed.filter((c) => c.billingPeriod !== "one_off");
  return {
    mrrPence: Math.round(arrPence / 12),
    arrPence,
    activeCount: inForce.length,
    endingSoon: soon.length,
    endingSoonArrPence: sum(soon.filter((a) => sterling.includes(a)), countedPence),
    renewedThisQuarter: new Set([
      ...renewedInPlace,
      ...recurring.filter((c) => c.status === "renewed").map((c) => c.id),
    ]).size,
    lapsedThisQuarter: recurring.filter((c) => c.status === "lapsed").length,
    suspendedArrPence: sum(
      agreements.filter((a) => a.standing === "suspended"),
      (a) => (a.licence ? licenceYearlyPence(a.licence) : 0),
    ),
    otherCurrencies: [...others].map(([currency, pence]) => ({ currency, arrPence: pence })).sort((a, b) => a.currency.localeCompare(b.currency)),
  };
}
