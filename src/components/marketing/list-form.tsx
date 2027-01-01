"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, SlidersHorizontal, Users } from "lucide-react";

import { createList, previewFilters, updateList, type FilterPreview } from "@/app/(app)/lists/actions";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { contactName } from "@/lib/crm/names";
import type { FilterOptions } from "@/lib/marketing/lists";
import { useActionForm } from "@/lib/use-action-form";
import { cn } from "@/lib/utils";

import { AudienceSummary, ReachPill } from "./audience-summary";
import { FilterBuilder, type DraftFilters } from "./filter-builder";

type Kind = "static" | "dynamic";
type ListFormProps = {
  options: FilterOptions;
  /** When editing. The kind of a list cannot change. */
  list?: { id: string; name: string; description: string | null; kind: Kind; filters: DraftFilters; version: string };
};

const KINDS = [
  {
    kind: "dynamic" as const,
    icon: SlidersHorizontal,
    title: "Live list",
    text: "You set filters. People join and leave by themselves as their details change.",
  },
  {
    kind: "static" as const,
    icon: Users,
    title: "Fixed list",
    text: "You choose the people. Nobody joins or leaves unless you say so.",
  },
];

export function ListForm({ options, list }: ListFormProps) {
  const form = useActionForm(list ? updateList.bind(null, list.id) : createList);
  const [kind, setKind] = useState<Kind>(list?.kind ?? "dynamic");
  const [filters, setFilters] = useState<DraftFilters>(list?.filters ?? {});

  return (
    <form {...form.props} className={cn("grid gap-4", kind === "dynamic" && "lg:grid-cols-[minmax(0,1fr)_340px]")}>
      <div className="grid content-start gap-4">
        {list ? null : (
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="sr-only">Kind of list</legend>
            {KINDS.map(({ kind: k, icon: Icon, title, text }) => (
              <label
                key={k}
                className={cn(
                  "card flex cursor-pointer items-start gap-3 p-4 has-focus-visible:outline-2 has-focus-visible:outline-link",
                  k === kind && "border-link bg-link-soft",
                )}
              >
                <input type="radio" name="kind" value={k} checked={k === kind} onChange={() => setKind(k)} className="sr-only" />
                <Icon size={18} className="mt-0.5 shrink-0 text-link" aria-hidden />
                <span>
                  <span className="block font-semibold">{title}</span>
                  <span className="block text-[13px] text-ink-3">{text}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <Section title="Name">
          <div className="grid gap-4">
            <Field label="Name" htmlFor="name" error={form.state?.fieldErrors?.name}>
              <input id="name" name="name" className="input" maxLength={120} required defaultValue={list?.name} autoComplete="off" placeholder="Prospects in Yorkshire" />
            </Field>
            <Field label="What it is for" htmlFor="description" optional error={form.state?.fieldErrors?.description}>
              <input id="description" name="description" className="input" maxLength={300} defaultValue={list?.description ?? ""} autoComplete="off" />
            </Field>
          </div>
        </Section>
        {kind === "dynamic" ? (
          <Section title="Who is on it" description="People who match every one of these. With no filters, it is everyone in your contacts.">
            <FilterBuilder value={filters} onChange={setFilters} options={options} />
            <input type="hidden" name="filters" value={JSON.stringify(filters)} />
          </Section>
        ) : null}
        <FormError>{form.state?.error}</FormError>
        {list ? <input type="hidden" name="version" value={list.version} /> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Link href={list ? `/lists/${list.id}` : "/lists"} className="btn">
            Cancel
          </Link>
          <SubmitButton pending={form.pending}>
            {list ? "Save list" : kind === "dynamic" ? "Create list" : "Create list and add people"}
          </SubmitButton>
        </div>
      </div>
      {kind === "dynamic" ? <Matches filters={filters} /> : null}
    </form>
  );
}

/** Who the filters find, kept up to date as they change. */
function Matches({ filters }: { filters: DraftFilters }) {
  const json = JSON.stringify(filters);
  const [shown, setShown] = useState<{ json: string; preview: FilterPreview; failed?: boolean }>();

  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      const result = await previewFilters(json).then(
        (preview) => ({ json, preview }),
        () => ({ json, preview: null, failed: true }),
      );
      if (current) setShown(result);
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [json]);

  const loading = shown?.json !== json;
  const preview = shown?.preview;
  return (
    <Section
      title="Who matches now"
      className="self-start lg:sticky lg:top-0"
      action={loading ? <Loader2 size={15} className="animate-spin text-ink-4" aria-label="Counting" /> : null}
    >
      {preview ? (
        <div className={cn("grid gap-3", loading && "opacity-60")}>
          <AudienceSummary counts={preview.counts} />
          {preview.people.length > 0 ? (
            <ul className="grid gap-2 border-t border-line-soft pt-3 text-[13.5px]">
              {preview.people.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block truncate">{contactName(p)}</span>
                    {p.company ? <span className="block truncate text-[12.5px] text-ink-3">{p.company}</span> : null}
                  </span>
                  {p.reach === "ok" ? null : <ReachPill reach={p.reach} />}
                </li>
              ))}
              {preview.counts.total > preview.people.length ? (
                <li className="text-[13px] text-ink-3">
                  and {(preview.counts.total - preview.people.length).toLocaleString("en-GB")} more
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
      ) : loading ? (
        <p className="text-[13.5px] text-ink-3">Counting…</p>
      ) : (
        <p className="text-[13.5px] text-ink-3">
          {shown?.failed ? "Could not count them. Change a filter to try again." : "Finish the filter you are adding to see who matches."}
        </p>
      )}
    </Section>
  );
}
