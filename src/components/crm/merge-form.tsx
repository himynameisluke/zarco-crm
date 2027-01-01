"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeftRight } from "lucide-react";

import { ConfirmButton } from "@/components/kit/confirm-button";
import { Section } from "@/components/kit/page";
import type { Choice } from "@/lib/crm/merge";
import type { MergeComparison, MergeQuestion } from "@/lib/crm/merge-pages";
import { cn } from "@/lib/utils";

import { mergeRecords, type Listed } from "./actions";

/** Two records side by side: which one stays, and which value to keep where they differ. */
export function MergeForm({ entity, comparison }: { entity: Listed; comparison: MergeComparison }) {
  const { keep, other, questions, gains } = comparison;
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(questions.map((q) => [q.key, q.start])),
  );
  const what = entity === "contacts" ? "contact" : "company";

  return (
    <div className="grid gap-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:p-5">
        <Side title="This one stays" side={keep} entity={entity} />
        <Link
          href={`/${entity}/merge?keep=${other.id}&other=${keep.id}`}
          replace
          className="btn justify-self-start sm:justify-self-center"
        >
          <ArrowLeftRight size={15} aria-hidden /> Swap
        </Link>
        <Side title="This one goes" side={other} entity={entity} />
      </div>

      {questions.length > 0 ? (
        <Section title="Where they differ" description="Choose what to keep.">
          <div className="grid gap-4">
            {questions.map((q) => (
              <Question key={q.key} question={q} value={choices[q.key]} onChange={(c) => setChoices({ ...choices, [q.key]: c })} />
            ))}
          </div>
        </Section>
      ) : null}

      <Section title="What happens">
        <ul className="list-disc space-y-1 pl-5 text-[13.5px] [overflow-wrap:anywhere]">
          {gains.map((gain) => (
            <li key={gain}>{keep.name} gains {gain[0].toLowerCase() + gain.slice(1)}</li>
          ))}
          <li>
            Everything linked to {other.name} moves across: timeline, tasks, deals, quotes, email
            {entity === "contacts" ? ", lists and sequences" : ", people, projects, contracts, licences and invoices"}.
          </li>
          <li>Old links to {other.name} open {keep.name} instead.</li>
          {entity === "contacts" ? <li>If either address opted out of marketing, the one kept stays opted out.</li> : null}
        </ul>
      </Section>

      <div className="flex justify-end gap-2">
        <Link href={`/${entity}/${keep.id}`} className="btn">
          Cancel
        </Link>
        <ConfirmButton
          tone="primary"
          className="btn btn-primary"
          title={`Merge ${other.name} into ${keep.name}?`}
          description={`${other.name} (added ${other.added}) will be gone, and ${keep.name} (added ${keep.added}) will have everything from both. This cannot be undone from here.`}
          confirmLabel={`Merge the two ${entity === "contacts" ? "contacts" : "companies"}`}
          successMessage={`Merged into one ${what}`}
          action={() =>
            mergeRecords(entity, {
              keepId: keep.id,
              goneId: other.id,
              choices,
              versions: { keep: keep.version, gone: other.version },
            })
          }
        >
          Merge
        </ConfirmButton>
      </div>
    </div>
  );
}

function Side({ title, side, entity }: { title: string; side: MergeComparison["keep"]; entity: Listed }) {
  return (
    <div className="min-w-0">
      <p className="text-[12.5px] text-ink-3">{title}</p>
      <Link href={`/${entity}/${side.id}`} target="_blank" className="link text-[15px] font-semibold [overflow-wrap:anywhere]">
        {side.name}
      </Link>
      <p className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">{side.detail}</p>
      <p className="text-[13px] text-ink-3">Added {side.added}</p>
    </div>
  );
}

function Question({
  question,
  value,
  onChange,
}: {
  question: MergeQuestion;
  value: Choice;
  onChange: (choice: Choice) => void;
}) {
  const options: Array<{ choice: Choice; text: string }> = [
    { choice: "a", text: question.a },
    { choice: "b", text: question.b },
    ...(question.canKeepBoth ? [{ choice: "both" as const, text: "Keep both, one after the other" }] : []),
  ];
  return (
    <fieldset>
      <legend className="mb-1.5 text-[13px] font-semibold text-ink-2">{question.label}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label
            key={o.choice}
            className={cn(
              "flex min-h-[40px] cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 text-[13.5px]",
              value === o.choice ? "border-link bg-link-soft" : "border-line hover:bg-canvas",
            )}
          >
            <input
              type="radio"
              name={question.key}
              checked={value === o.choice}
              onChange={() => onChange(o.choice)}
              className="mt-0.5 size-4 shrink-0 accent-link"
            />
            <span className="line-clamp-6 min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap">{o.text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
