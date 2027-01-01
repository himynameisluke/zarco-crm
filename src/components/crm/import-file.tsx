"use client";

import { useState } from "react";
import { FileUp } from "lucide-react";
import Papa from "papaparse";

import { Field, FormError } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { decodeFile, looksLikeHeadings, withoutSeparatorLine } from "@/lib/crm/import";
import { cn } from "@/lib/utils";

import type { Listed } from "./actions";

/** A spreadsheet as read. `rows[0]` is line `firstRow` of the file. */
export type Sheet = { headings: string[]; rows: string[][]; firstRow: number };

const MAX_ROWS = 20_000;
const MAX_BYTES = 20_000_000;

/** The first step: a CSV file, or rows pasted from a spreadsheet. */
export function ImportFile({ entity, onRead }: { entity: Listed; onRead: (sheet: Sheet) => void }) {
  const [error, setError] = useState<string>();
  const [pasted, setPasted] = useState("");
  const [over, setOver] = useState(false);

  function read(text: string) {
    const { text: rowsOnly, separator } = withoutSeparatorLine(text);
    const { data } = Papa.parse<string[]>(rowsOnly, { skipEmptyLines: "greedy", delimiter: separator });
    if (data.length === 0) return setError("There is nothing in it.");
    const named = looksLikeHeadings(data[0]);
    const rows = named ? data.slice(1) : data;
    if (rows.length === 0) return setError("There are headings but no rows under them.");
    if (rows.length > MAX_ROWS) {
      return setError(
        `That is ${rows.length.toLocaleString("en-GB")} rows. ${MAX_ROWS.toLocaleString("en-GB")} at a time is the most, so split the file.`,
      );
    }
    const width = rows.reduce((most, row) => Math.max(most, row.length), data[0].length);
    onRead({
      headings: Array.from({ length: width }, (_, i) => (named && data[0][i]?.trim()) || `Column ${i + 1}`),
      rows,
      firstRow: named ? 2 : 1,
    });
  }

  async function open(file: File | undefined) {
    setError(undefined);
    if (!file) return;
    if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) {
      return setError("That is a spreadsheet file. Open it, save it as CSV, and choose that instead.");
    }
    if (file.size > MAX_BYTES) return setError("That file is over 20 MB. Split it into smaller ones.");
    read(decodeFile(new Uint8Array(await file.arrayBuffer())));
  }

  return (
    <div className="grid gap-4">
      <FormError>{error}</FormError>
      <label
        className={cn(
          "card flex cursor-pointer flex-col items-center gap-2 border-dashed px-4 py-10 text-center has-focus-visible:outline-2 has-focus-visible:outline-link",
          over ? "bg-link-soft" : "hover:bg-canvas",
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void open(e.dataTransfer.files[0]);
        }}
      >
        <FileUp size={22} className="text-ink-3" aria-hidden />
        <span className="text-[14px] font-semibold">Choose a CSV file, or drop it here</span>
        <span className="text-[13px] text-ink-3">
          You check the columns and see every problem before anything is saved.
        </span>
        <input
          type="file"
          accept=".csv,.tsv,.txt,text/csv"
          className="sr-only"
          onChange={(e) => {
            void open(e.target.files?.[0]);
            // So that choosing the same file again, once corrected, is a change.
            e.target.value = "";
          }}
        />
      </label>
      <Section title="Or paste from a spreadsheet">
        <div className="grid gap-3">
          <Field label="Rows, with the headings" htmlFor="import-paste">
            <textarea
              id="import-paste"
              className="input font-mono text-[12.5px]"
              rows={6}
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder={entity === "contacts" ? "Name, Email, Company" : "Company, Domain, Town"}
            />
          </Field>
          <button
            type="button"
            className="btn justify-self-start"
            disabled={!pasted.trim()}
            onClick={() => {
              setError(undefined);
              read(pasted);
            }}
          >
            Use these rows
          </button>
        </div>
      </Section>
    </div>
  );
}
