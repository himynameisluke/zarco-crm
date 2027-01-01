import {
  yearlyPence,
  type ContractBillingPeriod,
  type ContractStatus,
} from "@/app/(app)/renewals/schema";
import { businessDateString } from "@/lib/dates/business";
import { addUp, type Totals } from "@/lib/deals/totals";
import type { LicenceSubscription } from "@/lib/db/schema";
import { addDays } from "@/lib/renewals/dates";
import { isLiveSubscription, yearlyPence as licenceYearlyPence } from "@/lib/licensing/rules";

// The sums behind recurring revenue, with no database in them.
//
// A customer can have a contract here and a licence in the portal for the same
// thing. Each licence is set against at most one of the company's contracts,
// and the pair is counted once, at the licence's price, because that is what
// the portal bills.

/** One term of a contract: its dates, and what was paid in it. */
export type ContractTerm = {
  startDate: string;
  endDate: string;
  valuePence: number | null;
  currency: string;
  billingPeriod: ContractBillingPeriod;
};
export type RecurringContract = ContractTerm & {
  id: string;
  name: string;
  organizationId: string | null;
  autoRenew: boolean;
  /**
   * The term in force today, for a contract that has been renewed before it
   * ran out and so holds the term after this one. See withRunningTerms().
   */
  running?: ContractTerm | null;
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
  /** The term in force, when that is not yet the one on the contract. */
  running: ContractTerm | null;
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

/**
 * Gives contracts that were renewed early the term they are still in, so that
 * the customer goes on counting, at today's price, until the new one starts.
 *
 * That term is in the history that renewing writes. Or, where somebody marked
 * the old contract as replaced and added a new one, it is the old contract's:
 * the same company's, ending as the new one starts, and used only once.
 */
export function withRunningTerms<C extends RecurringContract>(
  contracts: C[],
  {
    history,
    replaced,
    today,
  }: {
    /** Terms that contracts have been renewed out of, the latest first. */
    history: { contractId: string | null; term: ContractTerm }[];
    /** Contracts marked as replaced by a new one. */
    replaced: RecurringContract[];
    today: string;
  },
): C[] {
  const isRunning = (t: ContractTerm) => t.billingPeriod !== "one_off" && t.startDate <= today && t.endDate >= today;
  const spare = replaced.filter(isRunning);
  return contracts.map((contract) => {
    if (contract.startDate <= today || contract.billingPeriod === "one_off") return contract;
    const before = history.find((h) => h.contractId === contract.id && isRunning(h.term));
    if (before) return { ...contract, running: before.term };
    const at = spare.findIndex(
      (old) =>
        contract.organizationId !== null &&
        old.organizationId === contract.organizationId &&
        (contract.startDate === old.endDate || contract.startDate === addDays(old.endDate, 1)),
    );
    return at < 0 ? contract : { ...contract, running: spare.splice(at, 1)[0] };
  });
}

/** How unlike a contract and a licence are: 0 is the same money, null is no reason to think so. */
function difference(contract: RecurringContract, licence: RecurringLicence): number | null {
  const theirs = licenceYearlyPence(licence);
  // Renewed early, the licence can be at either price: the portal may not have moved on yet.
  const gaps = [contract, contract.running].flatMap((term) => {
    if (!term) return [];
    const ours = contractYearlyPence(term);
    return [{ gap: Math.abs(ours - theirs) / Math.max(ours, theirs, 1), currency: term.currency }];
  });
  // 1% allows for a yearly price that was rounded into months.
  const same = gaps.filter((g) => g.currency === "GBP" && g.gap <= 0.01).map((g) => g.gap);
  if (theirs > 0 && same.length > 0) return Math.min(...same);
  return contract.name.toLowerCase().includes(licence.plan.toLowerCase()) ? 1 + Math.min(...gaps.map((g) => g.gap)) : null;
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
          const gap = Math.abs(contractYearlyPence(contract.running ?? contract) - licenceYearlyPence(licence));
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
    const running = (contract.startDate > today && contract.running) || null;
    const standing: Standing =
      contract.billingPeriod === "one_off"
        ? "one-off"
        : licence
          ? licence.suspended
            ? "suspended"
            : "in-licence"
          : contract.startDate > today && !running
            ? "not-started"
            : contract.endDate < today && !contract.autoRenew
              ? "ended"
              : "counted";
    return {
      kind: "contract",
      contract,
      running,
      licence,
      pairedByHand: overlap[contract.id] === "same",
      yearlyPence: contractYearlyPence(running ?? contract),
      currency: (running ?? contract).currency,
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

/** Whether it starts its next term by itself, as monthly licences do. Its date is then when that happens, not an end. */
export const renewsItself = (agreement: Agreement): boolean =>
  agreement.kind === "licence"
    ? agreement.licence.interval === "monthly"
    : agreement.contract.autoRenew && agreement.contract.billingPeriod !== "one_off";

/**
 * Whether it ends within the notice period unless somebody renews it. The
 * figure at the top of Renewals counts these, and its table lists the same
 * ones by date: what renews itself and one-off work have groups of their own.
 */
export const endsSoon = (agreement: Agreement, today: string, noticeDays: number): boolean =>
  agreement.standing !== "one-off" &&
  !renewsItself(agreement) &&
  agreement.endsOn >= today &&
  agreement.endsOn <= addDays(today, noticeDays);

export const quarterStart = (today: string) => {
  const month = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1;
  return `${today.slice(0, 4)}-${String(month).padStart(2, "0")}-01`;
};

export type RecurringRevenue = {
  /** Pounds only. `mrr` and `arr` hold every currency. */
  mrrPence: number;
  arrPence: number;
  mrr: Totals;
  arr: Totals;
  /** Agreements in force that recur, each counted once. */
  activeCount: number;
  /** How many agreements end within the workspace's notice period unless somebody renews them. */
  endingSoon: number;
  /** What those add to the yearly total. */
  endingSoonArr: Totals;
  renewedThisQuarter: number;
  lapsedThisQuarter: number;
  /** Yearly value of customers who are suspended, which is left out of the total. */
  suspendedArrPence: number;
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
  // What the portal bills is in pounds, whatever the contract beside it says.
  const yearly = (list: Agreement[]) =>
    addUp(list.map((a) => ({ currency: a.standing === "in-licence" ? "GBP" : a.currency, pence: countedPence(a) })));
  const inForce = agreements.filter((a) => a.standing === "counted" || a.standing === "in-licence");
  const soon = agreements.filter((a) => endsSoon(a, today, noticeDays));
  const arr = yearly(inForce);
  const arrPence = arr.find((t) => t.currency === "GBP")?.pence ?? 0;

  const recurring = changed.filter((c) => c.billingPeriod !== "one_off");
  return {
    mrrPence: Math.round(arrPence / 12),
    arrPence,
    mrr: arr.map((t) => ({ ...t, pence: Math.round(t.pence / 12) })),
    arr,
    activeCount: inForce.length,
    endingSoon: soon.length,
    endingSoonArr: yearly(soon),
    renewedThisQuarter: new Set([
      ...renewedInPlace,
      ...recurring.filter((c) => c.status === "renewed").map((c) => c.id),
    ]).size,
    lapsedThisQuarter: recurring.filter((c) => c.status === "lapsed").length,
    suspendedArrPence: sum(
      agreements.filter((a) => a.standing === "suspended"),
      (a) => (a.licence ? licenceYearlyPence(a.licence) : 0),
    ),
  };
}
