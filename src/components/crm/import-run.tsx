"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";

import { FormError } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { StatStrip } from "@/components/kit/stat-strip";
import { chunkRows, type ImportOutcome, type ImportRow } from "@/lib/crm/import";
import type { ImportSettings } from "@/lib/crm/import-plan";
import { counted } from "@/lib/crm/views";
import { toCsv } from "@/lib/csv";

import type { Listed } from "./actions";
import { importRows } from "./import-actions";
import type { Sheet } from "./import-file";

type ImportRunProps = {
  entity: Listed;
  sheet: Sheet;
  rows: ImportRow[];
  settings: ImportSettings;
  onAgain: () => void;
};

const TRIES = 3;
const LOST = "The connection was lost. What was imported so far is saved, and nothing is added twice if you carry on.";

/** The last step: sends the rows a piece at a time, and says how it went. */
export function ImportRun({ entity, sheet, rows, settings, onAgain }: ImportRunProps) {
  const chunks = useMemo(() => chunkRows(rows), [rows]);
  const [outcomes, setOutcomes] = useState<ImportOutcome[]>([]);
  const [error, setError] = useState<string>();
  const next = useRef(0);
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setError(undefined);
    while (next.current < chunks.length) {
      const result = await send(entity, chunks[next.current], settings);
      if ("error" in result) {
        setError(result.error);
        break;
      }
      next.current++;
      setOutcomes((before) => [...before, ...result.outcomes]);
    }
    running.current = false;
  }, [chunks, entity, settings]);

  useEffect(() => {
    void run();
  }, [run]);

  const done = outcomes.length === rows.length;
  useEffect(() => {
    if (done) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [done]);

  const count = (result: ImportOutcome["result"]) => outcomes.filter((o) => o.result === result).length;
  const noted = outcomes.filter((o) => o.result === "failed" || (o.message && o.result !== "skipped"));
  const failed = count("failed");
  const back = `/${entity}${settings.tags[0] ? `?tag=${encodeURIComponent(settings.tags[0])}` : ""}`;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Section
        title={done ? "Import finished" : error ? "Import stopped" : "Importing"}
        description={`${outcomes.length.toLocaleString("en-GB")} of ${counted(rows.length, "row")}`}
      >
        <progress
          className="block h-2 w-full appearance-none overflow-hidden rounded-full [&::-moz-progress-bar]:bg-link [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-link"
          max={rows.length}
          value={outcomes.length}
          aria-label="Rows imported"
        />
        {error ? (
          <div className="mt-3 grid justify-items-start gap-3">
            <FormError>{error}</FormError>
            <button type="button" className="btn btn-primary" onClick={() => void run()}>
              Carry on
            </button>
          </div>
        ) : done ? null : (
          <p className="mt-2 text-[13px] text-ink-3">Keep this page open until it has finished.</p>
        )}
      </Section>

      <StatStrip
        stats={[
          { label: "Added", value: count("added").toLocaleString("en-GB") },
          { label: "Updated", value: count("updated").toLocaleString("en-GB") },
          { label: "Left as they were", value: (count("unchanged") + count("skipped")).toLocaleString("en-GB") },
          { label: "Not imported", value: failed.toLocaleString("en-GB"), tone: failed ? "crit" : undefined },
        ]}
      />

      {done && noted.length > 0 ? (
        <Section
          title="Rows to look at"
          flush
          action={
            <button type="button" className="btn btn-sm" onClick={() => download(sheet, noted)}>
              <Download size={14} aria-hidden /> Download as CSV
            </button>
          }
        >
          <ul className="divide-y divide-line-soft">
            {noted.slice(0, 50).map((o) => (
              <li key={o.n} className="px-4 py-2 text-[13.5px] [overflow-wrap:anywhere]">
                <span className="font-semibold">Row {o.n}</span>{" "}
                <span className={o.result === "failed" ? "text-crit-text" : "text-ink-2"}>
                  {o.result === "failed" ? "not imported. " : ""}
                  {o.message}
                </span>
              </li>
            ))}
          </ul>
          <p className="border-t border-line-soft px-4 py-3 text-[12.5px] text-ink-3">
            {noted.length > 50 ? `The first 50 of ${noted.length.toLocaleString("en-GB")}. ` : ""}
            The file has each row as it was, with the reason. Correct it there and import that file.
          </p>
        </Section>
      ) : null}

      {done ? (
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" onClick={onAgain}>
            Import another file
          </button>
          <Link href={back} className="btn btn-primary">
            See {entity === "contacts" ? "the contacts" : "the companies"}
          </Link>
        </div>
      ) : null}
    </div>
  );
}

/** Sends one chunk, trying again after a pause if the connection drops. */
async function send(entity: Listed, rows: ImportRow[], settings: ImportSettings) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await importRows(entity, rows, settings);
    } catch {
      if (attempt === TRIES) return { error: LOST };
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
}

function download(sheet: Sheet, outcomes: ImportOutcome[]) {
  const text = toCsv(
    [...sheet.headings, "Problem"],
    outcomes.map((o) => [...sheet.headings.map((_, i) => sheet.rows[o.n - sheet.firstRow][i]), o.message]),
  );
  const url = URL.createObjectURL(new Blob([`\uFEFF${text}`], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "rows-to-look-at.csv";
  link.click();
  URL.revokeObjectURL(url);
}
