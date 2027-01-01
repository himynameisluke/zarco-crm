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
  repeatedEmails,
  toImportRow,
  type ImportPolicy,
  type ImportRow,
} from "@/lib/crm/import";
import type { ImportSettings } from "@/lib/crm/import-run";
import { counted } from "@/lib/crm/views";
import { cn } from "@/lib/utils";

import { checkImportRows } from "./import-actions";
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
const CHECK_ROWS = 1000;
/** All that telling whether a row is here already needs. */
const IDENTIFYING = ["email", "name", "domain", "website"];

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
  const existing = useExisting(entity, rows);
  const checked = useMemo(() => {
    const repeats = repeatedEmails(rows);
    return rows.map((row) => {
      const read = isContacts ? readContactRow(row, customFields) : readCompanyRow(row, customFields);
      const first = repeats.get(row.n);
      return { row, errors: read.errors, warnings: first ? [...read.warnings, `Same email address as row ${first}`] : read.warnings };
    });
  }, [rows, isContacts, customFields]);

  const bad = checked.filter((c) => c.errors.length > 0).length;
  const warned = checked.filter((c) => c.errors.length === 0 && c.warnings.length > 0).length;
  const good = checked.length - bad;
  const listed = (onlyProblems ? checked.filter((c) => c.errors.length + c.warnings.length > 0) : checked).slice(0, PREVIEW);
  const used = columns.flatMap((key) => fields.find((f) => f.key === key) ?? []);
  const noun = (n: number) => (isContacts ? counted(n, "contact") : counted(n, "company", "companies"));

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
              {existing === null ? "" : ` (${existing.size.toLocaleString("en-GB")} in this file)`}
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
                ? "People are matched by email address, or by name and company if the row has no address."
                : "Companies are matched by domain, and then by name."}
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
        description={[
          `${noun(good)} ready`,
          bad ? `${counted(bad, "row")} cannot be imported` : null,
          warned ? `${counted(warned, "row")} to look at` : null,
        ]
          .filter(Boolean)
          .join(", ")}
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
              {listed.map(({ row, errors, warnings }) => (
                <tr key={row.n}>
                  <td className="text-ink-3">{row.n}</td>
                  <td className="min-w-52 whitespace-normal">
                    {errors.length > 0 ? (
                      <Pill tone="crit">Left out</Pill>
                    ) : existing?.has(row.n) ? (
                      <Pill>{policy === "skip" ? "Here already, left as is" : "Here already, updated"}</Pill>
                    ) : (
                      <Pill tone="ok">New</Pill>
                    )}
                    {[...errors, ...warnings].map((text) => (
                      <p key={text} className={cn("mt-1 text-[12.5px]", errors.length ? "text-crit-text" : "text-warn-text")}>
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

/** The row numbers that are in the CRM already, or null until that is known. */
function useExisting(entity: ImportContext["entity"], rows: ImportRow[]): Set<number> | null {
  const [found, setFound] = useState<{ rows: ImportRow[]; numbers: Set<number> } | null>(null);
  useEffect(() => {
    let current = true;
    const slim = rows.map(({ n, cells }) => ({
      n,
      cells: Object.fromEntries(Object.entries(cells).filter(([key]) => IDENTIFYING.includes(key)).map(([k, v]) => [k, v.slice(0, 300)])),
    }));
    void (async () => {
      const numbers = new Set<number>();
      for (let i = 0; i < slim.length && current; i += CHECK_ROWS) {
        for (const n of await checkImportRows(entity, slim.slice(i, i + CHECK_ROWS))) numbers.add(n);
      }
      if (current) setFound({ rows, numbers });
      // The preview does without the count if this fails. The import matches for itself.
    })().catch(() => undefined);
    return () => {
      current = false;
    };
  }, [entity, rows]);
  return found?.rows === rows ? found.numbers : null;
}
