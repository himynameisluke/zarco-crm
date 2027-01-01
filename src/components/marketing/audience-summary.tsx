import { Pill, type Tone } from "@/components/kit/pill";
import type { AudienceCounts, Reach } from "@/lib/marketing/audience";
import { people } from "@/lib/marketing/figures";

const REACH: Record<Reach, { label: string; tone: Tone }> = {
  ok: { label: "Can be emailed", tone: "ok" },
  no_address: { label: "No email address", tone: "neutral" },
  opted_out: { label: "Opted out", tone: "warn" },
  bounced: { label: "Address bounced", tone: "crit" },
};

/** Whether one person can be emailed, and if not why. */
export function ReachPill({ reach }: { reach: Reach }) {
  return <Pill tone={REACH[reach].tone}>{REACH[reach].label}</Pill>;
}

/** Why some of an audience get nothing: "2 have no address, 1 opted out". Empty when everyone does. */
export function leftOut(counts: AudienceCounts): string {
  const have = (n: number, one: string, many: string) => n > 0 && `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
  return [
    have(counts.noAddress, "has no email address", "have no email address"),
    have(counts.optedOut, "opted out", "opted out"),
    have(counts.bounced, "has an address that bounced", "have an address that bounced"),
    have(counts.sameAddress, "shares an address with someone here", "share an address with someone here"),
  ]
    .filter(Boolean)
    .join(", ");
}

/** How many people there are, how many of them email can reach, and what stops the rest. */
export function AudienceSummary({ counts }: { counts: AudienceCounts }) {
  const why = leftOut(counts);
  return (
    <div aria-live="polite">
      <p className="t-num text-[22px] leading-8 font-semibold">{people(counts.total)}</p>
      <p className="text-[13.5px] text-ink-3">
        {counts.total === 0
          ? "Nobody matches yet."
          : why === ""
            ? counts.total === 1
              ? "They can be emailed."
              : "All of them can be emailed."
            : `${counts.reachable.toLocaleString("en-GB")} can be emailed. Of the rest, ${why}.`}
      </p>
    </div>
  );
}
