"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { chooseRegisteredCompany, noRegisteredCompany } from "@/lib/enrichment/actions";
import type { CompanyCandidate } from "@/lib/enrichment/types";

import { CandidateFacts } from "./candidate-facts";

/** Register entries that could be this company. A name on its own matches too many to choose one for them. */
export function ConfirmCompany({
  organizationId,
  companyName,
  candidates,
}: {
  organizationId: string;
  companyName: string;
  candidates: CompanyCandidate[];
}) {
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string>();

  function send(number: string | null) {
    setBusy(number ?? "none");
    startTransition(async () => {
      const { error } = await (number ? chooseRegisteredCompany(organizationId, number) : noRegisteredCompany(organizationId)).catch(
        () => ({ error: "That did not work. Try again." }),
      );
      if (error) toast.error(error);
    });
  }

  return (
    <div className="grid gap-2">
      <h3 className="text-[13px] font-semibold text-ink-2">
        {candidates.length === 1 ? `Is this ${companyName} at Companies House?` : `Which of these at Companies House is ${companyName}?`}
      </h3>
      <ul className="grid gap-2">
        {candidates.map((candidate) => (
          <li key={candidate.number} className="flex items-center justify-between gap-3 rounded-lg bg-sunken p-3">
            <CandidateFacts candidate={candidate} />
            <button
              type="button"
              className="btn btn-sm shrink-0"
              disabled={pending}
              aria-label={`This is them: ${candidate.name}, ${candidate.number}`}
              onClick={() => send(candidate.number)}
            >
              {pending && busy === candidate.number ? "Saving…" : "This is them"}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-sm btn-ghost justify-self-start" disabled={pending} onClick={() => send(null)}>
        {candidates.length === 1 ? "No, somebody else" : "None of these"}
      </button>
    </div>
  );
}
