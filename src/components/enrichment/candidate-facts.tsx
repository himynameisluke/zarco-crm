import { Pill } from "@/components/kit/pill";
import type { CompanyCandidate } from "@/lib/enrichment/types";

/** Enough about a register entry to tell it from others with the same name. */
export function CandidateFacts({ candidate }: { candidate: CompanyCandidate }) {
  return (
    <div className="min-w-0 text-[13.5px]">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
        {candidate.name}
        {candidate.status === "Active" ? null : <Pill tone="warn">{candidate.status}</Pill>}
      </p>
      <p className="text-[12.5px] text-ink-3 [overflow-wrap:anywhere]">
        {[candidate.number, candidate.incorporatedOn && `formed ${candidate.incorporatedOn.slice(0, 4)}`, candidate.address]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </div>
  );
}
