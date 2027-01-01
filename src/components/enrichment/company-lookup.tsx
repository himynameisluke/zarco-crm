"use client";

import { useId, useState, useTransition } from "react";
import Link from "next/link";
import { Loader2, Search } from "lucide-react";

import { CompanyLogo } from "@/components/kit/avatar";
import { fetchRegisteredValues, searchForCompany } from "@/lib/enrichment/actions";
import type { FoundCompanies } from "@/lib/enrichment/find";
import { mergeValues, type CompanyValues } from "@/lib/enrichment/values";

import { CandidateFacts } from "./candidate-facts";

export type { CompanyValues };

const FAILED = { error: "That did not work. Try again." };

/**
 * Finds a real company by name or web address and hands over what is known of
 * it, to fill in a new company form. Values that were not found are null. It
 * can go inside the form: pressing Enter in it searches and does not submit.
 */
export function CompanyLookup({ onPick }: { onPick: (values: CompanyValues) => void }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<FoundCompanies>();
  const [error, setError] = useState<string>();
  const [searching, startSearch] = useTransition();
  const [picking, startPick] = useTransition();
  const busy = searching || picking;

  function search() {
    if (!query.trim() || busy) return;
    setError(undefined);
    setFound(undefined);
    startSearch(async () => {
      const result = await searchForCompany(query).catch(() => FAILED);
      if ("error" in result) setError(result.error);
      else setFound(result);
    });
  }

  function pick(values: CompanyValues) {
    setFound(undefined);
    setQuery("");
    onPick(values);
  }

  function pickRegistered(number: string) {
    setError(undefined);
    startPick(async () => {
      const values = await fetchRegisteredValues(number).catch(() => FAILED);
      if ("error" in values) setError(values.error);
      else pick(mergeValues(found?.website?.values ?? null, values));
    });
  }

  const website = found?.website?.values;
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-[13px] font-semibold text-ink-2">
        Find a company
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          className="input"
          value={query}
          maxLength={200}
          placeholder="Name or website"
          autoComplete="off"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            search();
          }}
        />
        <button type="button" className="btn shrink-0" disabled={busy || !query.trim()} onClick={search}>
          {searching ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Search size={15} aria-hidden />}
          {searching ? "Looking…" : "Find"}
        </button>
      </div>

      <div aria-live="polite" className="grid gap-2">
        {error ? <p className="text-[13px] text-crit-text">{error}</p> : null}
        {website ? (
          <Choice existing={found.website?.existing ?? null} disabled={busy} label={`Use ${website.name}`} onPick={() => pick(website)}>
            <div className="flex min-w-0 items-center gap-3 text-[13.5px]">
              <CompanyLogo name={website.name} logoUrl={website.logoUrl} size={32} />
              <div className="min-w-0">
                <p className="truncate font-medium">{website.name}</p>
                <p className="line-clamp-2 text-[12.5px] text-ink-3">{[website.domain, website.description].filter(Boolean).join(" · ")}</p>
              </div>
            </div>
          </Choice>
        ) : null}
        {found && found.registered.length > 0 ? (
          <>
            <p className="text-[12.5px] text-ink-3">
              {website ? "At Companies House. Choosing one fills in its registration details too." : "At Companies House"}
            </p>
            {found.registered.map((candidate) => (
              <Choice
                key={candidate.number}
                existing={candidate.existing}
                disabled={busy}
                label={`Use ${candidate.name}, ${candidate.number}`}
                onPick={() => pickRegistered(candidate.number)}
              >
                <CandidateFacts candidate={candidate} />
              </Choice>
            ))}
          </>
        ) : null}
        {found?.notes.map((note) => (
          <p key={note} className="text-[13px] text-ink-3">
            {note}
          </p>
        ))}
      </div>
    </div>
  );
}

function Choice({
  existing,
  disabled,
  label,
  onPick,
  children,
}: {
  existing: { id: string; name: string } | null;
  disabled: boolean;
  label: string;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-sunken p-3">
      <div className="min-w-0">
        {children}
        {existing ? (
          <p className="mt-1 text-[12.5px] text-warn-text">
            You already have{" "}
            <Link href={`/organizations/${existing.id}`} className="link">
              {existing.name}
            </Link>
          </p>
        ) : null}
      </div>
      <button type="button" className="btn btn-sm shrink-0" disabled={disabled} aria-label={label} onClick={onPick}>
        Use this
      </button>
    </div>
  );
}
