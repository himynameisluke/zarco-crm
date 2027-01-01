"use client";

import { useState } from "react";

import type { CustomField } from "@/lib/crm/custom-fields-values";
import type { ImportRow } from "@/lib/crm/import";
import type { ImportSettings } from "@/lib/crm/import-plan";

import type { Listed } from "./actions";
import { ImportFile, type Sheet } from "./import-file";
import { ImportReview } from "./import-review";
import { ImportRun } from "./import-run";

export type ImportContext = {
  entity: Listed;
  customFields: CustomField[];
  members: Array<{ id: string; name: string; email: string | null }>;
  tags: string[];
  /** The person importing, who owns what they bring in unless they choose otherwise. */
  me: string;
};

type Step =
  | { name: "file" }
  | { name: "review"; sheet: Sheet }
  | { name: "run"; sheet: Sheet; rows: ImportRow[]; settings: ImportSettings };

/** Choose a file, check what it says, import it. Nothing is saved before the last step. */
export function ImportWizard(context: ImportContext) {
  const [step, setStep] = useState<Step>({ name: "file" });
  if (step.name === "file") {
    return <ImportFile entity={context.entity} onRead={(sheet) => setStep({ name: "review", sheet })} />;
  }
  if (step.name === "review") {
    return (
      <ImportReview
        {...context}
        sheet={step.sheet}
        onBack={() => setStep({ name: "file" })}
        onStart={(rows, settings) => setStep({ name: "run", sheet: step.sheet, rows, settings })}
      />
    );
  }
  return (
    <ImportRun
      entity={context.entity}
      sheet={step.sheet}
      rows={step.rows}
      settings={step.settings}
      onAgain={() => setStep({ name: "file" })}
    />
  );
}
