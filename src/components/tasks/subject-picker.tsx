"use client";

import { useState } from "react";

import { EntityPicker } from "@/components/kit/entity-picker";
import type { EntityOption } from "@/lib/crm/search";
import type { SubjectType } from "@/lib/crm/subjects";

const KINDS: { value: SubjectType; label: string }[] = [
  { value: "organization", label: "Company" },
  { value: "contact", label: "Contact" },
  { value: "deal", label: "Deal" },
  { value: "project", label: "Project" },
];

/** What a task is about. Sends `subjectType` and `subjectId`, both empty for nothing. */
export function SubjectPicker({ defaultValue }: { defaultValue?: { type: SubjectType; option: EntityOption } | null }) {
  const [kind, setKind] = useState<SubjectType | "">(defaultValue?.type ?? "");
  return (
    <div className="flex gap-2">
      <select
        name="subjectType"
        aria-label="What it is about"
        className="input w-auto shrink-0"
        value={kind}
        onChange={(e) => setKind(e.target.value as SubjectType | "")}
      >
        <option value="">About nothing</option>
        {KINDS.map((k) => (
          <option key={k.value} value={k.value}>
            {k.label}
          </option>
        ))}
      </select>
      {kind ? (
        <div className="min-w-0 flex-1">
          <EntityPicker
            key={kind}
            kind={kind}
            name="subjectId"
            defaultValue={kind === defaultValue?.type ? defaultValue.option : null}
          />
        </div>
      ) : null}
    </div>
  );
}
