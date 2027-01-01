"use client";

import { useEffect, useMemo, useState } from "react";

import { Field } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import {
  guessColumns,
  IMPORT_POLICIES,
  importFields,
  readCompanyRow,
  readContactRow,
  toImportRow,
  type ImportPolicy,
  type ImportRow,
} from "@/lib/crm/import";
import {
  companyLookup,
  companyPlanner,
  contactLookup,
  contactPlanner,
  type ImportLookup,
  type ImportSettings,
  type KnownRecords,
  type RowPlan,
} from "@/lib/crm/import-plan";
import { counted } from "@/lib/crm/views";
import { cn } from "@/lib/utils";

import { lookUpForImport } from "./import-actions";
import type { Sheet } from "./import-file";
import type { ImportContext } from "./import-wizard";
import { TagInput } from "./tag-input";

type ImportReviewProps = ImportContext & {
  sheet: Sheet;
  onBack: () => void;
  onStart: (rows: ImportRow[], settings: ImportSettings) => void;
};

/** How many rows the preview lists, problems first. */
const PREVIEW = 50;
const LOOK_UP_ROWS = 1000;

/** The second step: what each column is, what to do with people who are here already, and what is wrong. */
export function ImportReview({ entity, customFields, members, tags, me, sheet, onBack, onStart }: ImportReviewProps) {
  const isContacts = entity === "contacts";
  const fields = useMemo(() => importFields(entity, customFields), [entity, customFields]);
  const [columns, setColumns] = useState(() => guessColumns(sheet.headings, fields));
  const [policy, setPolicy] = useState<ImportPolicy>("fill");
  const [ownerId, setOwnerId] = useState(me);
  const [batchTags, setBatchTags] = useState<string[]>([]);
  const [createCompanies, setCreateCompanies] = useState(true);
  const [onlyProblems, setOnlyProblems] = useState(false);

  const rows = useMemo(
    () => sheet.rows.map((row, i) => toImportRow(i + sheet.firstRow, row, columns)),
    [sheet, columns],
  );
  const read = useMemo(
    () => (isContacts ? { contacts: rows.map((r) => ({ n: r.n, ...readContactRow(r, customFields) })) } : { companies: rows.map((r) => ({ n: r.n, ...readCompanyRow(r, customFields) })) }),
    [rows, isContacts, customFields],
  );
  const { known, failed } = useKnown(entity, read, columns);
  // The import plans each row with the same functions, so this is what it will do.
  const plans = useMemo(() => {
    if (!known) return null;
    const rules = { policy, ownerId: ownerId || null, tags: batchTags, createCompanies };
    const newId = (kind: string) => `new ${kind}`;
    return read.contacts
      ? read.contacts.map(contactPlanner(known, rules, members, newId))
      : read.companies.map(companyPlanner(known, rules, members, newId));
  }, [known, read, policy, ownerId, batchTags, createCompanies, members]);

  const checked = rows.map((row, i) => {
    const { errors, warnings } = (read.contacts ?? read.companies)[i];
    const plan: RowPlan<unknown> | undefined = plans?.[i];
    return { row, plan, bad: errors.length > 0, notes: plan?.notes ?? (errors.length > 0 ? errors : warnings) };
  });
  const bad = checked.filter((c) => c.bad).length;
  const warned = checked.filter((c) => !c.bad && c.notes.length > 0).length;
  const good = checked.length - bad;
  const listed = (onlyProblems ? checked.filter((c) => c.notes.length > 0) : checked).slice(0, PREVIEW);
  const used = columns.flatMap((key) => fields.find((f) => f.key === key) ?? []);
  const noun = (n: number) => (isContacts ? counted(n, "contact") : counted(n, "company", "companies"));
  const count = (...results: RowPlan<unknown>["result"][]) => plans?.filter((p) => results.includes(p.result)).length ?? 0;
  const counts: Array<[number, string]> = [
    [count("added"), "new"],
    [count("updated"), "updated"],
    [count("unchanged", "skipped"), "left as they are"],
    [bad, "cannot be imported"],
  ];
  const companiesAdded = plans?.filter((p) => p.newCompany).length ?? 0;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Section
        title="What each column is"
        description={`${counted(sheet.rows.length, "row")} and ${counted(sheet.headings.length, "column")}. Change any that are wrong.`}
      >
        <ul className="grid gap-2.5">
          {sheet.headings.map((heading, i) => {
            const example = sheet.rows.find((row) => row[i]?.trim())?.[i];
            return (
              <li key={i} className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-2">
                <label htmlFor={`column-${i}`} className="min-w-0 text-[13.5px]">
                  <span className="block truncate font-semibold">{heading}</span>
                  <span className="block truncate text-[12.5px] text-ink-3">{example ? `For example ${example}` : "Empty"}</span>
                </label>
                <select
                  id={`column-${i}`}
                  className={cn("input", !columns[i] && "text-ink-3")}
                  value={columns[i]}
                  onChange={(e) =>
                    // A field takes one column. Choosing it here takes it off the other.
                    setColumns(columns.map((c, at) => (at === i ? e.target.value : c === e.target.value ? "" : c)))
                  }
                >
                  <option value="">Leave out</option>
                  {fields.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="How to bring them in">
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-[13px] font-semibold text-ink-2">
              {isContacts ? "People who are here already" : "Companies that are here already"}
              {plans ? ` (${plans.filter((p) => p.match && !p.match.row).length.toLocaleString("en-GB")} in this file)` : ""}
            </legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {IMPORT_POLICIES.map((p) => (
                <label
                  key={p.value}
                  className={cn(
                    "flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 text-[13.5px]",
                    policy === p.value ? "border-link bg-link-soft" : "border-line hover:bg-canvas",
                  )}
                >
                  <input
                    type="radio" name="policy" className="mt-0.5 size-4 shrink-0 accent-link"
                    checked={policy === p.value} onChange={() => setPolicy(p.value)}
                  />
                  <span>
                    {p.label}
                    <span className="block text-[12.5px] text-ink-3">{p.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-1.5 text-[12.5px] text-ink-3">
              {isContacts
                ? "People are matched by email address, or by name and company if the row has no address. Two different names at one address are two people."
                : "Companies are matched by domain if the names agree, and then by name."}
            </p>
          </fieldset>
          <Field label="Owner of new ones" htmlFor="import-owner" hint="Used where the file does not name one.">
            <select id="import-owner" className="input" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
              <option value="">Nobody</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Tag them all" htmlFor="import-tags" optional hint="Makes this import easy to find again.">
            <TagInput id="import-tags" suggestions={tags} onChange={setBatchTags} />
          </Field>
          {isContacts ? (
            <label className="flex min-h-[40px] items-center gap-2.5 text-[13.5px] sm:col-span-2">
              <input
                type="checkbox" className="size-4 accent-link"
                checked={createCompanies} onChange={(e) => setCreateCompanies(e.target.checked)}
              />
              Add companies that are not here yet
            </label>
          ) : null}
        </div>
      </Section>

      <Section
        title="Preview"
        flush
        description={
          plans
            ? [
                ...counts.filter(([n]) => n > 0).map(([n, what]) => `${n.toLocaleString("en-GB")} ${what}`),
                companiesAdded > 0 ? `${counted(companiesAdded, "new company", "new companies")}` : null,
                warned > 0 ? `${counted(warned, "row")} to look at` : null,
              ]
                .filter(Boolean)
                .join(", ")
            : failed
              ? "Could not check what is here already. The import checks again for itself."
              : "Checking what is here already…"
        }
        action={
          bad + warned > 0 ? (
            <label className="flex min-h-[40px] items-center gap-2 text-[13px]">
              <input
                type="checkbox" className="size-4 accent-link"
                checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)}
              />
              Only problems
            </label>
          ) : undefined
        }
      >
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Row</th>
                <th>What happens</th>
                {used.map((f) => (
                  <th key={f.key}>{f.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {listed.map(({ row, plan, bad: leftOut, notes }) => (
                <tr key={row.n}>
                  <td className="text-ink-3">{row.n}</td>
                  <td className="min-w-52 whitespace-normal">
                    {leftOut ? <Pill tone="crit">Left out</Pill> : plan ? <WhatHappens plan={plan} /> : <Pill>{failed ? "Ready" : "Checking"}</Pill>}
                    {notes.map((text) => (
                      <p key={text} className={cn("mt-1 text-[12.5px]", leftOut ? "text-crit-text" : "text-warn-text")}>
                        {text}
                      </p>
                    ))}
                  </td>
                  {used.map((f) => (
                    <td key={f.key} className="max-w-56 truncate">
                      {row.cells[f.key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {checked.length > listed.length && !onlyProblems ? (
          <p className="px-4 py-3 text-[12.5px] text-ink-3">The first {PREVIEW} rows.</p>
        ) : null}
      </Section>

      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn" onClick={onBack}>
          Choose another file
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={good === 0}
          onClick={() =>
            onStart(rows, {
              batchId: crypto.randomUUID(),
              policy,
              ownerId: ownerId || null,
              tags: batchTags,
              createCompanies,
            })
          }
        >
          Import {noun(good)}
        </button>
      </div>
    </div>
  );
}

const DONE_TO_IT: Partial<Record<RowPlan<unknown>["result"], string>> = {
  updated: "updated",
  unchanged: "nothing to add",
  skipped: "left as is",
};

/** What the import does with one row, and what it joins it to. */
function WhatHappens({ plan }: { plan: RowPlan<unknown> }) {
  const { result, match, under } = plan;
  return (
    <>
      {result === "added" ? (
        <Pill tone="ok">New</Pill>
      ) : (
        <Pill>
          {match?.row ? `Same as row ${match.row}` : "Here already"}, {DONE_TO_IT[result]}
        </Pill>
      )}
      {match && !match.row ? <p className="mt-1 text-[12.5px] text-ink-3">{match.name}</p> : null}
      {under ? <p className="mt-1 text-[12.5px] text-ink-3">Goes under {under}</p> : null}
    </>
  );
}

type ReadRows = {
  contacts?: Array<ReturnType<typeof readContactRow>>;
  companies?: Array<ReturnType<typeof readCompanyRow>>;
};

/** The records the rows could be. Nothing until that is known, or if it cannot be. */
function useKnown(entity: ImportContext["entity"], read: ReadRows, columns: string[]): { known: KnownRecords | null; failed: boolean } {
  const [answer, setAnswer] = useState<{ read: ReadRows; known: KnownRecords | null } | null>(null);
  useEffect(() => {
    let current = true;
    void (async () => {
      const found: KnownRecords = { companies: [], contacts: [] };
      const asked = new Set<string>();
      const fresh = (kind: keyof ImportLookup, keys: string[]) =>
        keys.filter((key) => !asked.has(`${kind} ${key}`) && asked.add(`${kind} ${key}`));
      const seen = new Set<string>();
      const firstTime = ({ id }: { id: string }) => !seen.has(id) && seen.add(id);
      for (let i = 0; i < (read.contacts ?? read.companies ?? []).length && current; i += LOOK_UP_ROWS) {
        const all = read.contacts
          ? contactLookup(read.contacts.slice(i, i + LOOK_UP_ROWS))
          : companyLookup((read.companies ?? []).slice(i, i + LOOK_UP_ROWS));
        const answer = await lookUpForImport(
          entity,
          {
            emails: fresh("emails", all.emails),
            people: fresh("people", all.people),
            companies: fresh("companies", all.companies),
            domains: fresh("domains", all.domains),
          },
          columns.filter(Boolean),
        );
        found.companies.push(...answer.companies.filter(firstTime));
        found.contacts.push(...answer.contacts.filter(firstTime));
      }
      return found;
    })().then(
      (known) => current && setAnswer({ read, known }),
      () => current && setAnswer({ read, known: null }),
    );
    return () => {
      current = false;
    };
    // The columns are in `read`, which is made afresh when one changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, read]);
  const settled = answer?.read === read;
  return { known: settled ? answer.known : null, failed: settled && !answer.known };
}
